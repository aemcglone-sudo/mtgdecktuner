import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";
import { SWAP_ROLES, type ProposedSwap } from "@commander-tuner/core";
import { TUNING_MODELS, type TuningModel, getTuningModel } from "./models";
import { AiSetupError, aiConfig } from "./aiConfig";
import { askOpenAiCompatible } from "./openaiCompat";

/** The JSON shape Claude must return. Validated by the SDK against this schema. */
export const SwapPlanSchema = z.object({
  summary: z.string().describe("Two or three sentences on what the swaps achieve. No numbers."),
  swaps: z.array(
    z.object({
      cut: z.string().describe("Exact name from the DECK list"),
      add: z.string().describe("Exact name from the CANDIDATES list"),
      role: z.enum(SWAP_ROLES),
      reason: z.string().describe("One or two sentences, specific to this deck"),
      quote: z.string().describe("Words copied exactly from the added card's text, or empty"),
      fixes: z.string().describe("What this swap fixes: a PROBLEM title from SIMULATED GAMES or a check name from GAPS/MANA/OTHER CHECKS, or \"none\""),
    }),
  ),
});
export type SwapPlan = z.infer<typeof SwapPlanSchema>;

/** The AI provider isn't set up (no key, unknown model…): shown to the user as a setup problem. */
export const ClaudeSetupError = AiSetupError;
export type ClaudeSetupError = AiSetupError;

export interface SwapPlanResult {
  summary: string;
  swaps: ProposedSwap[];
  model: string;
  usage: { inputTokens: number; outputTokens: number };
}

export interface StructuredResult<T> {
  data: T;
  model: string;
  usage: { inputTokens: number; outputTokens: number };
}

/** What Claude is doing right now, for progress messages. */
export interface ClaudeProgress {
  phase: "waiting" | "thinking" | "writing";
  /** Seconds since the request started. */
  seconds: number;
  /** Characters of the answer written so far. */
  chars: number;
}

/** No event from Claude for this long means the call is stuck: stop instead of hanging. */
const IDLE_LIMIT_MS = 5 * 60 * 1000;
/** Hard cap on one call. */
const TOTAL_LIMIT_MS = 15 * 60 * 1000;

/**
 * One structured-output call: the reply must match `schema` (validated by the SDK). Streamed, so
 * a long think never hits an HTTP timeout and `onProgress` can report what Claude is doing; a
 * watchdog stops the call if Claude goes quiet. Per-model effort and, where supported, the API's
 * default server-side refusal fallback.
 */
export async function askStructured<S extends z.ZodType>(
  prompt: { system: string; user: string },
  schema: S,
  model: TuningModel = getTuningModel(process.env.TUNING_MODEL),
  client?: Anthropic,
  onProgress?: (p: ClaudeProgress) => void,
): Promise<StructuredResult<z.infer<S>>> {
  // Another provider (AI_PROVIDER): the OpenAI-compatible path. A passed-in client (tests) always means Anthropic.
  const cfg = aiConfig();
  if (!client && cfg.provider !== "anthropic") {
    if (!cfg.configured) throw new AiSetupError(cfg.problem);
    const id = cfg.models.some((m) => m.id === model.id) ? model.id : cfg.defaultModel;
    return askOpenAiCompatible(prompt, schema, cfg, id, onProgress);
  }
  if (!client && !cfg.apiKey) throw new AiSetupError(cfg.problem);
  // A model name saved while another provider was set up: fall back to the default Claude model.
  if (!TUNING_MODELS.some((m) => m.id === model.id)) model = { ...getTuningModel(undefined), effort: model.effort };
  const anthropic = client ?? new Anthropic({ apiKey: cfg.apiKey });
  const started = Date.now();
  let phase: ClaudeProgress["phase"] = "waiting";
  let chars = 0;
  let lastEvent = Date.now();
  let stopped: string | undefined;
  const report = () => onProgress?.({ phase, seconds: Math.round((Date.now() - started) / 1000), chars });

  const stream = anthropic.beta.messages.stream({
    model: model.id,
    max_tokens: 64000,
    // Summaries of the reasoning stream as Claude thinks, so a long think shows signs of life (billed the same).
    thinking: { type: "adaptive", display: "summarized" },
    ...(model.fallbacks ? { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const } : {}),
    output_config: { effort: model.effort, format: betaZodOutputFormat(schema) },
    system: prompt.system,
    messages: [{ role: "user", content: prompt.user }],
  });
  // Keep the progress message ticking, and stop a call that has gone quiet or run too long.
  const watchdog = setInterval(() => {
    const now = Date.now();
    if (now - lastEvent > IDLE_LIMIT_MS) stopped = `Claude stopped responding (nothing for ${Math.round(IDLE_LIMIT_MS / 60000)} minutes).`;
    else if (now - started > TOTAL_LIMIT_MS) stopped = `Claude took longer than ${Math.round(TOTAL_LIMIT_MS / 60000)} minutes.`;
    if (stopped) stream.abort();
    else report();
  }, 5000);

  let res;
  try {
    for await (const event of stream) {
      lastEvent = Date.now();
      if (event.type === "content_block_start") phase = event.content_block.type === "thinking" || event.content_block.type === "redacted_thinking" ? "thinking" : event.content_block.type === "text" ? "writing" : phase;
      else if (event.type === "content_block_delta" && event.delta.type === "text_delta") chars += event.delta.text.length;
    }
    res = await stream.finalMessage();
  } catch (err) {
    if (stopped) throw new Error(`${stopped} Try again, or pick a faster model (Sonnet or Haiku).`);
    if (err instanceof Anthropic.AuthenticationError) throw new AiSetupError("The Anthropic API key was rejected. Check ANTHROPIC_API_KEY in apps/web/.env.local.");
    if (err instanceof Anthropic.PermissionDeniedError) throw new AiSetupError("This API key is not allowed to use the model. Check your Anthropic Console settings.");
    if (err instanceof Anthropic.RateLimitError) throw new Error("Anthropic rate limit reached. Wait a minute and try again.");
    if (err instanceof Anthropic.APIError) throw new Error(`Anthropic API error ${err.status ?? ""}: ${err.message}`);
    throw err;
  } finally {
    clearInterval(watchdog);
  }
  if (res.stop_reason === "refusal") throw new Error("Claude declined this request.");
  if (res.stop_reason === "max_tokens") throw new Error("Claude's answer was cut off. Try again.");
  if (!res.parsed_output) throw new Error("Claude's answer could not be read as the expected JSON.");
  return {
    data: res.parsed_output as z.infer<S>,
    model: res.model,
    usage: { inputTokens: res.usage.input_tokens, outputTokens: res.usage.output_tokens },
  };
}

/** Ask Claude to choose swaps from the candidate list; the app checks every card name afterwards. */
export async function askForSwapPlan(
  prompt: { system: string; user: string },
  model: TuningModel = getTuningModel(process.env.TUNING_MODEL),
  client?: Anthropic,
  onProgress?: (p: ClaudeProgress) => void,
): Promise<SwapPlanResult> {
  const r = await askStructured(prompt, SwapPlanSchema, model, client, onProgress);
  return {
    summary: r.data.summary,
    swaps: r.data.swaps.map((s) => ({ cut: s.cut, add: s.add, role: s.role, reason: s.reason, quote: s.quote || undefined, fixes: s.fixes || undefined })),
    model: r.model,
    usage: r.usage,
  };
}

/** The prose sections of a primer. Card names in [[...]] are checked against the deck afterwards. */
export const PrimerProseSchema = z.object({
  idea: z.string().describe("What the deck is about, one or two short paragraphs"),
  howItWins: z.string().describe("The main ways the deck wins, citing cards as [[Name]]"),
  gamePlan: z.object({ early: z.string(), mid: z.string(), late: z.string() }),
  mulligan: z.string().describe("What to keep and what to send back"),
  keyCards: z.array(z.object({ name: z.string().describe("Exact name from the DECK list"), why: z.string() })),
});
