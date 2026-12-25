/**
 * Models you can pick for tuning suggestions. Prices are Anthropic's list prices in USD per
 * million tokens (Haiku 5.5's price applies to prompts up to 100K tokens; ours are ~10K).
 * Update this table if prices change.
 */
export interface TuningModel {
  id: string;
  label: string;
  blurb: string;
  inputPerM: number;
  outputPerM: number;
  effort: "low" | "medium" | "high";
  /** Server-side refusal fallback ("default" routing). Not available for Haiku. */
  fallbacks: boolean;
}

export const TUNING_MODELS: TuningModel[] = [
  { id: "claude-haiku-5-5", label: "Claude Haiku 5.5", blurb: "cheapest", inputPerM: 0.1, outputPerM: 0.5, effort: "medium", fallbacks: false },
  { id: "claude-sonnet-5-5", label: "Claude Sonnet 5.5", blurb: "balanced", inputPerM: 2, outputPerM: 10, effort: "high", fallbacks: true },
  { id: "claude-opus-5-5", label: "Claude Opus 5.5", blurb: "most capable", inputPerM: 4, outputPerM: 20, effort: "high", fallbacks: true },
];

export const DEFAULT_TUNING_MODEL = "claude-sonnet-5-5";

/**
 * A Claude model from the table, or, for another provider's model name (AI_PROVIDER), a plain entry with that name
 * (no prices: costs aren't shown for other providers). No name: the default Claude model.
 */
export function getTuningModel(id: string | undefined): TuningModel {
  const known = TUNING_MODELS.find((m) => m.id === id);
  if (known) return known;
  if (id && !id.startsWith("claude-")) return { id, label: id, blurb: "", inputPerM: 0, outputPerM: 0, effort: "medium", fallbacks: false };
  return TUNING_MODELS.find((m) => m.id === DEFAULT_TUNING_MODEL)!;
}

/** A model's name for the screen: the Claude label when known, else the name as the provider gives it. */
export function modelLabel(id: string | undefined): string {
  if (!id) return "";
  return TUNING_MODELS.find((m) => id.startsWith(m.id))?.label ?? id;
}

/** Cost in USD from actual token usage (output includes thinking tokens). */
export function runCost(modelId: string, usage: { inputTokens: number; outputTokens: number }): number | undefined {
  // The API may answer with a fallback model; price by the model that actually served the request.
  const m = TUNING_MODELS.find((x) => modelId.startsWith(x.id));
  if (!m) return undefined;
  return (usage.inputTokens * m.inputPerM + usage.outputTokens * m.outputPerM) / 1_000_000;
}

export const formatUsd = (n: number) => (n < 0.01 ? `$${n.toFixed(4)}` : `$${n.toFixed(2)}`);
