import { describe, expect, it } from "vitest";
import type Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { ClaudeSetupError, SwapPlanSchema, askForSwapPlan } from "../lib/claude";
import { getTuningModel, runCost } from "../lib/models";

/** A stand-in for the SDK client that records the request and returns a canned response. */
function fakeClient(response: Record<string, unknown>) {
  const calls: unknown[] = [];
  const client = { beta: { messages: { parse: async (params: unknown) => (calls.push(params), response) } } } as unknown as Anthropic;
  return { client, calls };
}
const okResponse = (parsed: unknown) => ({
  stop_reason: "end_turn",
  parsed_output: parsed,
  model: "claude-opus-5-5",
  usage: { input_tokens: 1000, output_tokens: 200 },
});

describe("structured output schema", () => {
  it("produces a strict JSON schema and rejects unknown roles", () => {
    const f = betaZodOutputFormat(SwapPlanSchema) as unknown as { schema: Record<string, any>; parse: (s: string) => unknown };
    const item = f.schema.properties.swaps.items;
    expect(f.schema.additionalProperties).toBe(false);
    expect(item.additionalProperties).toBe(false);
    expect(item.required).toEqual(["cut", "add", "role", "reason", "quote"]);
    expect(item.properties.role.enum).toContain("ramp");
    expect(() => f.parse(JSON.stringify({ summary: "s", swaps: [{ cut: "a", add: "b", role: "nonsense", reason: "r", quote: "" }] }))).toThrow();
  });
});

describe("askForSwapPlan", () => {
  const prompt = { system: "SYS", user: "USER" };
  it("sends the model, fallbacks, effort and schema, and maps the result", async () => {
    const { client, calls } = fakeClient(okResponse({ summary: "Better curve.", swaps: [{ cut: "A", add: "B", role: "ramp", reason: "r", quote: "" }] }));
    const r = await askForSwapPlan(prompt, getTuningModel("claude-sonnet-5-5"), client);
    const p = calls[0] as Record<string, any>;
    expect(p.model).toBe("claude-sonnet-5-5");
    expect(p.fallbacks).toBe("default");
    expect(p.betas).toEqual(["server-side-fallback-2026-07-01"]);
    expect(p.output_config.effort).toBe("high");
    expect(p.output_config.format.type).toBe("json_schema");
    expect(p.system).toBe("SYS");
    expect(r.swaps).toEqual([{ cut: "A", add: "B", role: "ramp", reason: "r", quote: undefined }]);
    expect(r.usage).toEqual({ inputTokens: 1000, outputTokens: 200 });
  });
  it("reports refusals, truncation and unreadable output as errors", async () => {
    const m = getTuningModel(undefined);
    await expect(askForSwapPlan(prompt, m, fakeClient({ ...okResponse(null), stop_reason: "refusal" }).client)).rejects.toThrow(/declined/);
    await expect(askForSwapPlan(prompt, m, fakeClient({ ...okResponse(null), stop_reason: "max_tokens" }).client)).rejects.toThrow(/cut off/);
    await expect(askForSwapPlan(prompt, m, fakeClient(okResponse(null)).client)).rejects.toThrow(/expected JSON/);
  });
  it("Haiku gets no fallback parameters; the default model is Sonnet", async () => {
    const { client, calls } = fakeClient(okResponse({ summary: "s", swaps: [] }));
    await askForSwapPlan(prompt, getTuningModel("claude-haiku-5-5"), client);
    const p = calls[0] as Record<string, any>;
    expect(p.model).toBe("claude-haiku-5-5");
    expect(p.fallbacks).toBeUndefined();
    expect(p.betas).toBeUndefined();
    expect(p.output_config.effort).toBe("medium");
    expect(getTuningModel(undefined).id).toBe("claude-sonnet-5-5");
    expect(getTuningModel("gpt-whatever").id).toBe("claude-sonnet-5-5");
  });
  it("computes run cost from token usage", () => {
    expect(runCost("claude-sonnet-5-5", { inputTokens: 10_000, outputTokens: 4_000 })).toBeCloseTo(0.06);
    expect(runCost("claude-haiku-5-5", { inputTokens: 10_000, outputTokens: 4_000 })).toBeCloseTo(0.003);
    expect(runCost("claude-opus-5-5", { inputTokens: 10_000, outputTokens: 4_000 })).toBeCloseTo(0.12);
    expect(runCost("unknown", { inputTokens: 1, outputTokens: 1 })).toBeUndefined();
  });
  it("explains a missing API key", async () => {
    const saved = process.env.ANTHROPIC_API_KEY;
    delete process.env.ANTHROPIC_API_KEY;
    await expect(askForSwapPlan(prompt)).rejects.toBeInstanceOf(ClaudeSetupError);
    if (saved !== undefined) process.env.ANTHROPIC_API_KEY = saved;
  });
});
