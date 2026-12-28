import { deckStyle, measureBracket } from "@commander-tuner/core";
import { getDb } from "./db";
import { getDeck } from "./decks";
import { analysisJob } from "./jobs";

/**
 * A deck's measured power, saved per deck version so the opponent pool can be checked instantly
 * after the first time. Measuring needs a full analysis (card lookups, roles, combos), so missing
 * ones are measured in the background, a couple at a time.
 */
export interface DeckMeasure {
  /** Measured bracket: 2 (1–2), 3, or 4 (4+). */
  bracket: number;
  /** Every card was verified (decks with unverified cards can't be simulated). */
  verified: boolean;
  commanders: string[];
  /** Play style in players' words ("Landfall", "Aristocrats", "Elves tribal"), with a few cards that show it. */
  style?: { label: string; cards: string[] };
}

export function cachedMeasure(deckId: number, updatedAt: string): DeckMeasure | undefined {
  const r = getDb().prepare("SELECT updated_at, json FROM deck_measures WHERE deck_id = ?").get(deckId) as { updated_at: string; json: string } | undefined;
  return r && r.updated_at === updatedAt ? (JSON.parse(r.json) as DeckMeasure) : undefined;
}

export async function measureDeck(deckId: number): Promise<DeckMeasure | undefined> {
  const deck = getDeck(getDb(), deckId);
  if (!deck) return undefined;
  const hit = cachedMeasure(deckId, deck.updatedAt);
  // A measure from before play styles existed is measured again (only your decks' tiles ask for that).
  if (hit?.style) return hit;
  const a = await analysisJob(deck).promise;
  const m: DeckMeasure = {
    bracket: measureBracket(a.audit).bracket,
    verified: a.entries.every((e) => !!e.card),
    commanders: a.entries.filter((e) => e.isCommander && e.card).map((e) => e.card!.name),
    style: deckStyle(a.entries),
  };
  getDb().prepare("INSERT OR REPLACE INTO deck_measures (deck_id, updated_at, json) VALUES (?, ?, ?)").run(deckId, deck.updatedAt, JSON.stringify(m));
  return m;
}

const g = globalThis as unknown as { __ctMeasureQueue?: { queue: number[]; active: number; inQueue: Set<number>; failed: Map<number, string> } };
type MeasureQueue = { queue: number[]; active: number; inQueue: Set<number>; failed: Map<number, string> };
const q: MeasureQueue = (g.__ctMeasureQueue ??= { queue: [], active: 0, inQueue: new Set<number>(), failed: new Map<number, string>() });
q.failed ??= new Map(); // a queue created by an earlier version of this module (hot reload)

/** Measuring this deck version failed (e.g. Scryfall unreachable): leave it out instead of waiting forever. */
export function measureFailed(deckId: number, updatedAt: string): boolean {
  return q.failed.get(deckId) === updatedAt;
}
const CONCURRENCY = 2;

/** Measure these decks in the background (each once), two at a time. */
export function measureInBackground(ids: number[]) {
  for (const id of ids) if (!q.inQueue.has(id) && !(q.failed.has(id) && q.failed.get(id) === getDeck(getDb(), id)?.updatedAt)) {
    q.inQueue.add(id);
    q.queue.push(id);
  }
  const pump = () => {
    while (q.active < CONCURRENCY && q.queue.length) {
      const id = q.queue.shift()!;
      q.active++;
      measureDeck(id)
        .catch(() => {
          const d = getDeck(getDb(), id);
          if (d) q.failed.set(id, d.updatedAt);
        })
        .finally(() => {
          q.active--;
          q.inQueue.delete(id);
          pump();
        });
    }
  };
  pump();
}
