import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { AiSetupError, aiConfig } from "../lib/aiConfig";
import { askOpenAiCompatible, extractJson } from "../lib/openaiCompat";

describe("aiConfig", () => {
  it("defaults to Anthropic with the Claude models", () => {
    const c = aiConfig({ ANTHROPIC_API_KEY: "k" });
    expect(c.provider).toBe("anthropic");
    expect(c.name).toBe("Claude");
    expect(c.configured).toBe(true);
    expect(c.models.length).toBeGreaterThan(1);
  });
  it("reads a preset provider, its usual key variable and the model list", () => {
    const c = aiConfig({ AI_PROVIDER: "openai", OPENAI_API_KEY: "k", AI_MODELS: "model-a=Model A, model-b" });
    expect(c.baseUrl).toBe("https://api.openai.com/v1");
    expect(c.apiKey).toBe("k");
    expect(c.models).toEqual([{ id: "model-a", label: "Model A", blurb: "" }, { id: "model-b", label: "model-b", blurb: "" }]);
    expect(c.defaultModel).toBe("model-a");
    expect(c.name).toBe("the AI");
  });
  it("says what's missing", () => {
    expect(aiConfig({ AI_PROVIDER: "openai", AI_MODELS: "m" }).problem).toMatch(/API key/);
    expect(aiConfig({ AI_PROVIDER: "openai", AI_API_KEY: "k" }).problem).toMatch(/AI_MODELS/);
    expect(aiConfig({ AI_PROVIDER: "custom", AI_MODELS: "m" }).problem).toMatch(/AI_BASE_URL/);
    // Local models need no key.
    expect(aiConfig({ AI_PROVIDER: "ollama", AI_MODELS: "llama3.1" }).configured).toBe(true);
  });
});

describe("extractJson", () => {
  it("finds the object in fences or prose", () => {
    expect(extractJson('```json\n{"a":1}\n```')).toEqual({ a: 1 });
    expect(extractJson('Sure! {"a":2} Hope that helps')).toEqual({ a: 2 });
  });
});

/** A fake OpenAI-compatible server: `reply` decides what each request gets. */
let server: http.Server;
let base = "";
let reply: (body: Record<string, unknown>, n: number) => { status?: number; text?: string; error?: string };
const seen: Array<Record<string, unknown>> = [];
beforeAll(async () => {
  server = http.createServer((req, res) => {
    let b = "";
    req.on("data", (d) => (b += d));
    req.on("end", () => {
      const body = JSON.parse(b) as Record<string, unknown>;
      seen.push(body);
      const r = reply(body, seen.length);
      if (r.status && r.status !== 200) {
        res.writeHead(r.status, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: { message: r.error ?? "bad" } }));
        return;
      }
      res.writeHead(200, { "content-type": "text/event-stream" });
      const text = r.text ?? "";
      // Sent in two pieces, like a real stream.
      for (const part of [text.slice(0, 5), text.slice(5)]) res.write(`data: ${JSON.stringify({ model: body.model, choices: [{ delta: { content: part } }] })}\n\n`);
      res.write(`data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: "stop" }], usage: { prompt_tokens: 10, completion_tokens: 5 } })}\n\n`);
      res.end("data: [DONE]\n\n");
    });
  });
  await new Promise<void>((r) => server.listen(0, r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`;
});
afterAll(() => server.close());

const Schema = z.object({ verdict: z.enum(["agree", "differ"]), why: z.string() });
const cfg = (model: string) => ({ ...aiConfig({ AI_PROVIDER: "custom", AI_BASE_URL: base, AI_MODELS: model }) });

describe("askOpenAiCompatible", () => {
  it("asks with a JSON schema and returns the parsed answer", async () => {
    seen.length = 0;
    reply = () => ({ text: '{"verdict":"agree","why":"ok"}' });
    const r = await askOpenAiCompatible({ system: "s", user: "u" }, Schema, cfg("m1"), "m1");
    expect(r.data).toEqual({ verdict: "agree", why: "ok" });
    expect(r.usage).toEqual({ inputTokens: 10, outputTokens: 5 });
    expect((seen[0]!.response_format as { type: string }).type).toBe("json_schema");
  });
  it("falls back to JSON mode, then to instructions only, when the provider refuses", async () => {
    seen.length = 0;
    reply = (b) => (b.response_format ? { status: 400, error: "response_format not supported" } : { text: 'Here you go: {"verdict":"differ","why":"x"}' });
    const r = await askOpenAiCompatible({ system: "s", user: "u" }, Schema, cfg("m2"), "m2");
    expect(r.data.verdict).toBe("differ");
    expect(seen.map((b) => (b.response_format as { type?: string } | undefined)?.type ?? "none")).toEqual(["json_schema", "json_object", "none"]);
    // The next call starts with the mode that worked.
    seen.length = 0;
    await askOpenAiCompatible({ system: "s", user: "u" }, Schema, cfg("m2"), "m2");
    expect(seen).toHaveLength(1);
  });
  it("also falls back when a local server answers an unknown JSON setting with a 500 (llama.cpp)", async () => {
    seen.length = 0;
    reply = (b) =>
      (b.response_format as { type?: string } | undefined)?.type === "json_schema"
        ? { status: 500, error: "Input should be 'text' or 'json_object' (response_format.type)" }
        : { text: '{"verdict":"agree","why":"ok"}' };
    const r = await askOpenAiCompatible({ system: "s", user: "u" }, Schema, cfg("m6"), "m6");
    expect(r.data.verdict).toBe("agree");
    expect(seen.map((b) => (b.response_format as { type?: string } | undefined)?.type)).toEqual(["json_schema", "json_object"]);
    // A 500 that isn't about the JSON setting is a real error, not a reason to switch modes.
    reply = () => ({ status: 500, error: "out of memory" });
    await expect(askOpenAiCompatible({ system: "s", user: "u" }, Schema, cfg("m7"), "m7")).rejects.toThrow(/500/);
  });
  it("retries once with the problems when the answer doesn't fit the schema", async () => {
    seen.length = 0;
    reply = (_b, n) => ({ text: n === 1 ? '{"verdict":"maybe"}' : '{"verdict":"agree","why":"fixed"}' });
    const r = await askOpenAiCompatible({ system: "s", user: "u" }, Schema, cfg("m3"), "m3");
    expect(r.data.why).toBe("fixed");
    const msgs = seen[1]!.messages as Array<{ role: string; content: string }>;
    expect(msgs.at(-1)!.content).toMatch(/verdict/);
  });
  it("reports a rejected key as a setup problem", async () => {
    reply = () => ({ status: 401, error: "invalid key" });
    await expect(askOpenAiCompatible({ system: "s", user: "u" }, Schema, cfg("m4"), "m4")).rejects.toBeInstanceOf(AiSetupError);
  });
  it("says when a local server isn't running", async () => {
    const c = { ...cfg("m5"), baseUrl: "http://127.0.0.1:1/v1", local: true, label: "Ollama" };
    await expect(askOpenAiCompatible({ system: "s", user: "u" }, Schema, c, "m5")).rejects.toThrow(/Couldn't reach Ollama.*running/);
  });
});
