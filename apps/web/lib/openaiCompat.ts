import { z } from "zod";
import { type AiConfig, AiSetupError } from "./aiConfig";
import type { ClaudeProgress, StructuredResult } from "./claude";

/**
 * Structured answers from any provider that speaks the OpenAI-compatible chat completions API (OpenAI, Gemini,
 * OpenRouter, Groq, Mistral, DeepSeek, xAI, Together, Ollama, LM Studio…). Providers differ in how they force JSON, so
 * this asks with a JSON schema first and falls back to plain JSON mode, then to instructions only; whatever comes back
 * is checked against the same schema, with one retry that tells the model what was wrong.
 */

type Mode = "json_schema" | "json_object" | "none";
const MODES: Mode[] = ["json_schema", "json_object", "none"];
/** The mode that worked last for each provider and model, so later calls skip the ones it refused. */
const working = new Map<string, Mode>();

const IDLE_LIMIT_MS = 5 * 60 * 1000;
const TOTAL_LIMIT_MS = 15 * 60 * 1000;

type Msg = { role: "system" | "user" | "assistant"; content: string };

class RefusedMode extends Error {}

function jsonSchemaOf(schema: z.ZodType): Record<string, unknown> {
  const s = z.toJSONSchema(schema) as Record<string, unknown>;
  delete s.$schema;
  return s;
}

/** The JSON object in a reply that may wrap it in prose or a ``` fence. */
export function extractJson(text: string): unknown {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(text)?.[1];
  const s = (fenced ?? text).trim();
  try {
    return JSON.parse(s);
  } catch {
    const a = s.indexOf("{");
    const b = s.lastIndexOf("}");
    if (a >= 0 && b > a) return JSON.parse(s.slice(a, b + 1));
    throw new Error("no JSON object in the reply");
  }
}

async function errorText(res: Response): Promise<string> {
  const t = await res.text().catch(() => "");
  try {
    const j = JSON.parse(t) as { error?: { message?: string } | string; message?: string };
    return (typeof j.error === "string" ? j.error : j.error?.message) ?? j.message ?? t.slice(0, 300);
  } catch {
    return t.slice(0, 300);
  }
}

/** One streamed request. Returns the reply text, or throws RefusedMode when the provider rejects the JSON setting. */
async function once(cfg: AiConfig, modelId: string, messages: Msg[], mode: Mode, schema: Record<string, unknown>, onProgress?: (p: ClaudeProgress) => void) {
  const started = Date.now();
  let phase: ClaudeProgress["phase"] = "waiting";
  let chars = 0;
  let lastEvent = Date.now();
  let stopped: string | undefined;
  const ctl = new AbortController();
  const report = () => onProgress?.({ phase, seconds: Math.round((Date.now() - started) / 1000), chars });
  const watchdog = setInterval(() => {
    const now = Date.now();
    if (now - lastEvent > IDLE_LIMIT_MS) stopped = `${cfg.label} stopped responding (nothing for ${Math.round(IDLE_LIMIT_MS / 60000)} minutes).`;
    else if (now - started > TOTAL_LIMIT_MS) stopped = `${cfg.label} took longer than ${Math.round(TOTAL_LIMIT_MS / 60000)} minutes.`;
    if (stopped) ctl.abort();
    else report();
  }, 5000);

  const body: Record<string, unknown> = { model: modelId, messages, stream: true };
  if (mode === "json_schema") {
    body.response_format = { type: "json_schema", json_schema: { name: "answer", schema, strict: true } };
    body.stream_options = { include_usage: true };
  } else if (mode === "json_object") body.response_format = { type: "json_object" };

  try {
    let res: Response;
    try {
      res = await fetch(`${cfg.baseUrl}/chat/completions`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(cfg.apiKey ? { Authorization: `Bearer ${cfg.apiKey}` } : {}) },
        body: JSON.stringify(body),
        signal: ctl.signal,
      });
    } catch (e) {
      if (stopped) throw new Error(stopped);
      throw new AiSetupError(`Couldn't reach ${cfg.label} at ${cfg.baseUrl}${cfg.local ? ": is it running?" : "."} (${(e as Error).message})`);
    }
    if (!res.ok) {
      const msg = await errorText(res);
      if (res.status === 401 || res.status === 403) throw new AiSetupError(`${cfg.label} rejected the API key (${msg}). Check AI_API_KEY in apps/web/.env.local.`);
      if (res.status === 404) throw new AiSetupError(`${cfg.label} doesn't know the model "${modelId}" (${msg}). Check AI_MODELS in apps/web/.env.local.`);
      if (res.status === 429) throw new Error(`${cfg.label} rate limit reached (${msg}). Wait a minute and try again.`);
      // A 400/422 with a JSON setting on is most often "this model doesn't support that": try the next mode.
      // Some local servers (llama.cpp's Python server) answer a setting they don't know with a 500 that names it.
      if ((res.status === 400 || res.status === 422 || (res.status >= 500 && /response_format|json_schema|json_object/i.test(msg))) && mode !== "none")
        throw new RefusedMode(msg);
      throw new Error(`${cfg.label} API error ${res.status}: ${msg}`);
    }
    let text = "";
    let model = modelId;
    let finish: string | undefined;
    let usage = { inputTokens: 0, outputTokens: 0 };
    const reader = res.body!.getReader();
    const dec = new TextDecoder();
    let buf = "";
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      lastEvent = Date.now();
      buf += dec.decode(value, { stream: true });
      let nl;
      while ((nl = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (!line.startsWith("data:")) continue;
        const data = line.slice(5).trim();
        if (data === "[DONE]") continue;
        let j: {
          model?: string;
          choices?: Array<{ delta?: { content?: string | null; reasoning_content?: string | null; reasoning?: string | null }; finish_reason?: string | null }>;
          usage?: { prompt_tokens?: number; completion_tokens?: number };
          error?: { message?: string };
        };
        try {
          j = JSON.parse(data);
        } catch {
          continue;
        }
        if (j.error) throw new Error(`${cfg.label}: ${j.error.message ?? "error in the reply"}`);
        if (j.model) model = j.model;
        if (j.usage) usage = { inputTokens: j.usage.prompt_tokens ?? 0, outputTokens: j.usage.completion_tokens ?? 0 };
        const c = j.choices?.[0];
        if (!c) continue;
        if (c.delta?.reasoning_content || c.delta?.reasoning) phase = "thinking";
        if (c.delta?.content) {
          phase = "writing";
          text += c.delta.content;
          chars += c.delta.content.length;
        }
        if (c.finish_reason) finish = c.finish_reason;
      }
    }
    if (finish === "length") throw new Error(`${cfg.label}'s answer was cut off. Try again, or pick a model with a longer output limit.`);
    if (finish === "content_filter") throw new Error(`${cfg.label} declined this request.`);
    return { text, model, usage };
  } catch (e) {
    if (stopped && !(e instanceof AiSetupError)) throw new Error(`${stopped} Try again, or pick a faster model.`);
    throw e;
  } finally {
    clearInterval(watchdog);
  }
}

export async function askOpenAiCompatible<S extends z.ZodType>(
  prompt: { system: string; user: string },
  schema: S,
  cfg: AiConfig,
  modelId: string,
  onProgress?: (p: ClaudeProgress) => void,
): Promise<StructuredResult<z.infer<S>>> {
  const json = jsonSchemaOf(schema);
  const key = `${cfg.baseUrl}|${modelId}`;
  const modes = MODES.slice(MODES.indexOf(working.get(key) ?? "json_schema"));
  const system = `${prompt.system}\n\nReply with a single JSON object and nothing else (no prose, no code fence). It must match this JSON Schema:\n${JSON.stringify(json)}`;
  const messages: Msg[] = [{ role: "system", content: system }, { role: "user", content: prompt.user }];
  let lastRefusal = "";
  for (const mode of modes) {
    let reply;
    try {
      reply = await once(cfg, modelId, messages, mode, json, onProgress);
    } catch (e) {
      if (e instanceof RefusedMode) {
        lastRefusal = e.message;
        continue;
      }
      throw e;
    }
    working.set(key, mode);
    const usage = { ...reply.usage };
    let text = reply.text;
    // Checked against the schema; one retry with the problems spelled out.
    for (let attempt = 0; ; attempt++) {
      let problem: string;
      try {
        const parsed = schema.safeParse(extractJson(text));
        if (parsed.success) return { data: parsed.data, model: reply.model, usage };
        problem = parsed.error.issues.slice(0, 8).map((i) => `${i.path.join(".") || "(top)"}: ${i.message}`).join("; ");
      } catch (e) {
        problem = (e as Error).message;
      }
      if (attempt >= 1) throw new Error(`${cfg.label}'s answer didn't match the expected format (${problem}). Try again, or pick a stronger model.`);
      const again = await once(cfg, modelId, [...messages, { role: "assistant", content: text }, { role: "user", content: `That reply can't be used: ${problem}. Reply again with only the corrected JSON object.` }], mode, json, onProgress);
      usage.inputTokens += again.usage.inputTokens;
      usage.outputTokens += again.usage.outputTokens;
      text = again.text;
    }
  }
  throw new Error(`${cfg.label} refused the request: ${lastRefusal}`);
}
