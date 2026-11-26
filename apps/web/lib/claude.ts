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

/**
 * Ask Claude to choose swaps from the candidate list. Structured output guarantees the JSON shape;
 * the app still checks every card name afterwards. For models that support it, the API's default
 * server-side fallback retries on another model if the chosen one declines.
 */
export async function askForSwapPlan(
  prompt: { system: string; user: string },
  model: TuningModel = getTuningModel(process.env.TUNING_MODEL),
  client?: Anthropic,
): Promise<SwapPlanResult> {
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
      output_config: { effort: model.effort, format: betaZodOutputFormat(SwapPlanSchema) },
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
  const plan = res.parsed_output;
  if (!plan) throw new Error("Claude's answer could not be read as the expected JSON.");
  return {
    summary: plan.summary,
    swaps: plan.swaps.map((s) => ({ cut: s.cut, add: s.add, role: s.role, reason: s.reason, quote: s.quote || undefined })),
    model: res.model,
    usage: { inputTokens: res.usage.input_tokens, outputTokens: res.usage.output_tokens },
  };
}
