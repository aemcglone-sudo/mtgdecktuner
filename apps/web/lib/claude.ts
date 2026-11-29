import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";
import { SWAP_ROLES, type ProposedSwap } from "@commander-tuner/core";
import { type TuningModel, getTuningModel } from "./models";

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

export class ClaudeSetupError extends Error {}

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

/**
 * One structured-output call: the reply must match `schema` (validated by the SDK). Per-model effort
 * and, where supported, the API's default server-side refusal fallback.
 */
export async function askStructured<S extends z.ZodType>(
  prompt: { system: string; user: string },
  schema: S,
  model: TuningModel = getTuningModel(process.env.TUNING_MODEL),
  client?: Anthropic,
): Promise<StructuredResult<z.infer<S>>> {
  if (!client && !process.env.ANTHROPIC_API_KEY) {
    throw new ClaudeSetupError("No Anthropic API key found. Add ANTHROPIC_API_KEY to apps/web/.env.local.");
  }
  const anthropic = client ?? new Anthropic({ timeout: 10 * 60 * 1000 });
  let res;
  try {
    res = await anthropic.beta.messages.parse({
      model: model.id,
      max_tokens: 32000,
      ...(model.fallbacks ? { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const } : {}),
      output_config: { effort: model.effort, format: betaZodOutputFormat(schema) },
      system: prompt.system,
      messages: [{ role: "user", content: prompt.user }],
    });
  } catch (err) {
    if (err instanceof Anthropic.AuthenticationError) throw new ClaudeSetupError("The Anthropic API key was rejected. Check ANTHROPIC_API_KEY in apps/web/.env.local.");
    if (err instanceof Anthropic.PermissionDeniedError) throw new ClaudeSetupError("This API key is not allowed to use the model. Check your Anthropic Console settings.");
    if (err instanceof Anthropic.RateLimitError) throw new Error("Anthropic rate limit reached. Wait a minute and try again.");
    if (err instanceof Anthropic.APIError) throw new Error(`Anthropic API error ${err.status ?? ""}: ${err.message}`);
    throw err;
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
): Promise<SwapPlanResult> {
  const r = await askStructured(prompt, SwapPlanSchema, model, client);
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
