import { planText } from "./wincons";
import { assemblePrimer, buildPrimerPrompt, checkPrimerProse, getPreset, isVerified, primerGroups, type PrimerProse } from "@commander-tuner/core";
import type Anthropic from "@anthropic-ai/sdk";
import { getDb } from "./db";
import type { DeckRow } from "./decks";
import { analysisJob } from "./jobs";
import type { Progress } from "./analyze";
import { PrimerProseSchema, askStructured } from "./claude";
import { getTuningModel } from "./models";

export interface PrimerMeta {
  kind: "basic" | "claude";
  model?: string;
  usage?: { inputTokens: number; outputTokens: number };
  /** Card names the model mentioned that are not in the deck (their links were removed). */
  unknownLinks: string[];
}

export interface Primer {
  id: number;
  deckId: number;
  markdown: string;
  meta: PrimerMeta;
  createdAt: string;
}

/**
 * Build a Moxfield primer. Groups, combos and numbers come from code; with a model, Claude writes the
 * prose sections, and every [[card]] it mentions is checked against the deck.
 */
export async function generatePrimer(deck: DeckRow, opts: { model?: string | null; client?: Anthropic }, onProgress: (p: Progress) => void): Promise<Primer> {
  const job = analysisJob(deck);
  const relay = (p: Progress) => onProgress({ pct: Math.round(p.pct * 0.3), stage: `Auditing: ${p.stage}` });
  job.listeners.add(relay);
  let a;
  try {
    a = await job.promise;
  } finally {
    job.listeners.delete(relay);
  }
  const preset = getPreset(deck.settings.bracketId);
  const commanders = a.entries.filter((e) => e.isCommander).filter(isVerified).map((e) => e.card);
  const deckCards = a.entries.filter((e) => !e.isCommander && e.card).map((e) => e.card!);
  const names = a.entries.filter((e) => e.card).map((e) => e.card!.name);

  let prose: PrimerProse | undefined;
  const meta: PrimerMeta = { kind: "basic", unknownLinks: [] };
  if (opts.model) {
    const model = getTuningModel(opts.model);
    const groups = primerGroups(a.audit, deckCards, a.protect);
    const prompt = buildPrimerPrompt({ deckName: deck.name, commanders, entries: a.entries, audit: a.audit, plan: planText(deck.settings), groups });
    const stage = `${model.label} is writing the primer (this can take a minute)`;
    onProgress({ pct: 35, stage });
    const tick = setInterval(() => onProgress({ pct: 35, stage }), 15000);
    try {
      const r = await askStructured(prompt, PrimerProseSchema, model, opts.client);
      const checked = checkPrimerProse(r.data, names);
      prose = checked.prose;
      Object.assign(meta, { kind: "claude", model: r.model, usage: r.usage, unknownLinks: checked.unknown });
    } finally {
      clearInterval(tick);
    }
  }
  onProgress({ pct: 95, stage: "Assembling the primer" });
  const { markdown, unknownLinks } = assemblePrimer({ deckName: deck.name, commanders, entries: a.entries, audit: a.audit, preset, rules: a.protect, plan: planText(deck.settings), prose });
  meta.unknownLinks = [...new Set([...meta.unknownLinks, ...unknownLinks])];

  const createdAt = new Date().toISOString();
  const info = getDb().prepare("INSERT INTO primers (deck_id, markdown, meta, created_at) VALUES (?, ?, ?, ?)").run(deck.id, markdown, JSON.stringify(meta), createdAt);
  return { id: Number(info.lastInsertRowid), deckId: deck.id, markdown, meta, createdAt };
}

export function latestPrimer(deckId: number): Primer | undefined {
  const r = getDb().prepare("SELECT * FROM primers WHERE deck_id = ? ORDER BY id DESC LIMIT 1").get(deckId) as
    | { id: number; deck_id: number; markdown: string; meta: string; created_at: string }
    | undefined;
  return r ? { id: r.id, deckId: r.deck_id, markdown: r.markdown, meta: JSON.parse(r.meta) as PrimerMeta, createdAt: r.created_at } : undefined;
}
