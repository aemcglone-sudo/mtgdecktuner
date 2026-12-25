"use client";

import { useEffect, useState } from "react";
import type { PublicAiConfig } from "@/lib/aiConfig";
import { DEFAULT_TUNING_MODEL, TUNING_MODELS } from "@/lib/models";

/** Until the server answers: the Claude models (the default provider). */
const FALLBACK: PublicAiConfig = {
  provider: "anthropic",
  label: "Anthropic",
  name: "Claude",
  local: false,
  models: TUNING_MODELS.map(({ id, label, blurb }) => ({ id, label, blurb })),
  defaultModel: DEFAULT_TUNING_MODEL,
  configured: true,
};

let cached: PublicAiConfig | undefined;
let pending: Promise<PublicAiConfig> | undefined;
const load = () =>
  (pending ??= fetch("/api/ai")
    .then((r) => r.json() as Promise<PublicAiConfig>)
    .then((c) => (cached = c))
    .catch(() => FALLBACK));

/** The AI provider set up in .env.local and its models. */
export function useAi(): PublicAiConfig & { loaded: boolean; Name: string } {
  const [c, setC] = useState<PublicAiConfig | undefined>(cached);
  useEffect(() => {
    if (!cached) void load().then(setC);
  }, []);
  const v = c ?? FALLBACK;
  return { ...v, loaded: !!c, Name: v.name.charAt(0).toUpperCase() + v.name.slice(1) };
}

const KEY = "ct.tuningModel";

/** The model picked for the AI features, remembered per browser (shared by every page), checked against the list. */
export function useModelChoice(): [string, (id: string) => void] {
  const ai = useAi();
  const [saved, setSaved] = useState<string | null>(null);
  useEffect(() => {
    try {
      setSaved(localStorage.getItem(KEY));
    } catch {}
  }, []);
  const model = saved && ai.models.some((m) => m.id === saved) ? saved : ai.defaultModel;
  const choose = (id: string) => {
    setSaved(id);
    try {
      localStorage.setItem(KEY, id);
    } catch {}
  };
  return [model, choose];
}
