import { DEFAULT_TUNING_MODEL, TUNING_MODELS } from "./models";

/**
 * Which AI provider the app's AI features use (tuning, primer, summary, builds, win conditions, Ask why, game review).
 * Set in apps/web/.env.local:
 *
 *   AI_PROVIDER   anthropic (default) | openai | gemini | openrouter | groq | mistral | deepseek | xai | together |
 *                 ollama | lmstudio | custom
 *   AI_API_KEY    the provider's key (or its usual variable: OPENAI_API_KEY, GEMINI_API_KEY, …). Not needed for local models.
 *   AI_MODELS     model names to offer, comma separated; the first is the default. "id=Label" shows a friendlier name.
 *   AI_BASE_URL   the API's address, for "custom" or to override a preset (any OpenAI-compatible /v1 endpoint).
 *   AI_NAME       what the app calls the AI on screen (default "Claude" for Anthropic, else "the AI").
 *
 * Anthropic uses Anthropic's own API (ANTHROPIC_API_KEY); every other provider goes through the OpenAI-compatible
 * chat completions API, which they all offer.
 */

export class AiSetupError extends Error {}

export type ProviderId = "anthropic" | "openai" | "gemini" | "openrouter" | "groq" | "mistral" | "deepseek" | "xai" | "together" | "ollama" | "lmstudio" | "custom";

interface Preset {
  label: string;
  baseUrl?: string;
  /** The provider's usual key variable, read when AI_API_KEY isn't set. */
  keyEnv?: string;
  /** Runs on your computer: no key needed. */
  local?: boolean;
}

export const PROVIDERS: Record<ProviderId, Preset> = {
  anthropic: { label: "Anthropic", keyEnv: "ANTHROPIC_API_KEY" },
  openai: { label: "OpenAI", baseUrl: "https://api.openai.com/v1", keyEnv: "OPENAI_API_KEY" },
  gemini: { label: "Google Gemini", baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai", keyEnv: "GEMINI_API_KEY" },
  openrouter: { label: "OpenRouter", baseUrl: "https://openrouter.ai/api/v1", keyEnv: "OPENROUTER_API_KEY" },
  groq: { label: "Groq", baseUrl: "https://api.groq.com/openai/v1", keyEnv: "GROQ_API_KEY" },
  mistral: { label: "Mistral", baseUrl: "https://api.mistral.ai/v1", keyEnv: "MISTRAL_API_KEY" },
  deepseek: { label: "DeepSeek", baseUrl: "https://api.deepseek.com/v1", keyEnv: "DEEPSEEK_API_KEY" },
  xai: { label: "xAI", baseUrl: "https://api.x.ai/v1", keyEnv: "XAI_API_KEY" },
  together: { label: "Together AI", baseUrl: "https://api.together.xyz/v1", keyEnv: "TOGETHER_API_KEY" },
  ollama: { label: "Ollama", baseUrl: "http://localhost:11434/v1", local: true },
  lmstudio: { label: "LM Studio", baseUrl: "http://localhost:1234/v1", local: true },
  custom: { label: "Custom provider" },
};

export interface AiModel {
  id: string;
  label: string;
  blurb: string;
}

export interface AiConfig {
  provider: ProviderId;
  label: string;
  /** What the app calls the AI on screen ("Claude", "the AI"). */
  name: string;
  baseUrl?: string;
  apiKey?: string;
  local: boolean;
  models: AiModel[];
  defaultModel: string;
  /** Ready to use: a key (or a local server) and at least one model. */
  configured: boolean;
  /** What's missing, in words for the user, when not configured. */
  problem?: string;
}

/** What the browser may see: no key, no address. */
export type PublicAiConfig = Omit<AiConfig, "apiKey" | "baseUrl">;

function parseModels(s: string | undefined): AiModel[] {
  return (s ?? "")
    .split(",")
    .map((x) => x.trim())
    .filter(Boolean)
    .map((x) => {
      const [id, label] = x.split("=").map((y) => y.trim());
      return { id: id!, label: label || id!, blurb: "" };
    });
}

export function aiConfig(env: Record<string, string | undefined> = process.env): AiConfig {
  const raw = (env.AI_PROVIDER ?? "anthropic").trim().toLowerCase();
  const provider = (raw in PROVIDERS ? raw : "custom") as ProviderId;
  const p = PROVIDERS[provider];
  const name = env.AI_NAME?.trim() || (provider === "anthropic" ? "Claude" : "the AI");
  if (provider === "anthropic") {
    const listed = parseModels(env.AI_MODELS).filter((m) => TUNING_MODELS.some((t) => t.id === m.id));
    const models = (listed.length ? listed.map((m) => TUNING_MODELS.find((t) => t.id === m.id)!) : TUNING_MODELS).map(({ id, label, blurb }) => ({ id, label, blurb }));
    const apiKey = env.ANTHROPIC_API_KEY || env.AI_API_KEY || undefined;
    return {
      provider, label: p.label, name, apiKey, local: false, models,
      defaultModel: models.some((m) => m.id === DEFAULT_TUNING_MODEL) ? DEFAULT_TUNING_MODEL : models[0]!.id,
      configured: !!apiKey,
      problem: apiKey ? undefined : "No Anthropic API key found. Add ANTHROPIC_API_KEY to apps/web/.env.local.",
    };
  }
  const baseUrl = (env.AI_BASE_URL?.trim() || p.baseUrl || "").replace(/\/+$/, "") || undefined;
  const apiKey = env.AI_API_KEY || (p.keyEnv ? env[p.keyEnv] : undefined) || undefined;
  const models = parseModels(env.AI_MODELS ?? env.AI_MODEL);
  const problem = !baseUrl
    ? `AI_PROVIDER is "${raw}": set AI_BASE_URL to its OpenAI-compatible address (ending in /v1) in apps/web/.env.local.`
    : !models.length
      ? `Set AI_MODELS in apps/web/.env.local to the ${p.label} model name(s) to use, e.g. AI_MODELS=model-a,model-b.`
      : !apiKey && !p.local && provider !== "custom"
        ? `No ${p.label} API key found. Add AI_API_KEY${p.keyEnv ? ` (or ${p.keyEnv})` : ""} to apps/web/.env.local.`
        : undefined;
  return { provider, label: p.label, name, baseUrl, apiKey, local: !!p.local, models, defaultModel: models[0]?.id ?? "", configured: !problem, problem };
}

export function publicAiConfig(): PublicAiConfig {
  const { apiKey: _k, baseUrl: _b, ...rest } = aiConfig();
  return rest;
}
