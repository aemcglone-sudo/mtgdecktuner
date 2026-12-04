import { getPreset } from "@commander-tuner/core";
import { getDb } from "./db";
import { getDeck, listDecks } from "./decks";
import { bracketFit } from "./bracketFit";
import { cachedMeasure, measureDeck, measureFailed, measureInBackground } from "./deckMeasure";
import { edhrecDecks, importAverageDeck, importTournamentDeck, topdeck } from "./gauntlet";

/**
 * "Walk into a game store": seat three random opponents from the Gauntlet pool whose measured power
 * is near this deck's, and fill that pool with popular commanders' EDHREC decks (plus recent
 * tournament decks for high-power decks when a TopDeck.gg key is set).
 */

export interface PoolDeck {
  id: number;
  name: string;
  commanders: string[];
  /** Measured bracket: 2 (1–2), 3, or 4 (4+). */
  measured: number;
  source: "edhrec-average" | "topdeck";
}

export interface PoolSummary {
  mine: number;
  /** Opponents at the same measured bracket. */
  same: PoolDeck[];
  /** One bracket away: used when there aren't three at the same bracket. */
  near: PoolDeck[];
  /** Gauntlet decks that can't be used: too far in power, or cards the app couldn't verify. */
  skipped: number;
  /** Gauntlet decks still being measured (ask again shortly). */
  pending: number;
  /** All Gauntlet decks. */
  total: number;
}

const isGauntlet = (d: { gauntlet?: unknown }) => !!d.gauntlet;

/**
 * The Gauntlet decks near this deck's measured power. Uses saved measurements; decks not measured
 * yet are measured in the background (waiting up to `waitMs` for them), and `pending` says how many
 * are still being measured, so the page can show progress and ask again.
 */
export async function opponentPool(deckId: number, waitMs = 8000): Promise<PoolSummary> {
  const db = getDb();
  const gauntlet = listDecks(db).filter(isGauntlet);
  const mineMeasure = await measureDeck(deckId);
  if (!mineMeasure) throw new Error("Deck not found");
  const mine = mineMeasure.bracket;
  const unmeasured = (d: (typeof gauntlet)[number]) => !cachedMeasure(d.id, d.updatedAt) && !measureFailed(d.id, d.updatedAt);
  const missing = gauntlet.filter(unmeasured).map((d) => d.id);
  if (missing.length) {
    measureInBackground(missing);
    const until = Date.now() + waitMs;
    while (Date.now() < until && gauntlet.some(unmeasured)) await new Promise((r) => setTimeout(r, 500));
  }
  const same: PoolDeck[] = [];
  const near: PoolDeck[] = [];
  let skipped = 0;
  let pending = 0;
  for (const d of gauntlet) {
    const m = cachedMeasure(d.id, d.updatedAt);
    if (!m) {
      if (measureFailed(d.id, d.updatedAt)) skipped++;
      else pending++;
      continue;
    }
    if (!m.verified) {
      skipped++;
      continue;
    }
    const p: PoolDeck = { id: d.id, name: d.name, commanders: m.commanders, measured: m.bracket, source: (d.gauntlet as { type: PoolDeck["source"] }).type };
    if (p.measured === mine) same.push(p);
    else if (Math.abs(p.measured - mine) === 1) near.push(p);
    else skipped++;
  }
  return { mine, same, near, skipped, pending, total: gauntlet.length };
}

function shuffle<T>(xs: T[]): T[] {
  const a = [...xs];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  return a;
}

/** Three random opponents: same measured bracket first, then one bracket away; no two with the same commander. */
export function pickTable(pool: PoolSummary, size = 3): PoolDeck[] {
  const out: PoolDeck[] = [];
  const seen = new Set<string>();
  for (const d of [...shuffle(pool.same), ...shuffle(pool.near)]) {
    const key = d.commanders.join("+");
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(d);
    if (out.length === size) break;
  }
  return out;
}

export interface FillResult {
  added: string[];
  skipped: Array<{ name: string; reason: string }>;
}

/**
 * Import up to `count` opponents into the Gauntlet: EDHREC average decks of popular commanders at
 * this deck's bracket (skipping commanders already there), and for bracket 4+ decks a few recent
 * tournament decks if TopDeck.gg is set up.
 */
export async function fillPool(deckId: number, count: number, progress: (p: { pct: number; stage: string }) => void): Promise<FillResult> {
  const db = getDb();
  const deck = getDeck(db, deckId);
  if (!deck) throw new Error("Deck not found");
  // Import at the bracket the deck measures as (its label can be off), so the new decks land near it.
  const measured = (await bracketFit(deckId))?.measured.bracket;
  const preset = getPreset(measured ? `bracket-${measured}` : deck.settings.bracketId);
  const have = new Set(listDecks(db).filter(isGauntlet).flatMap((d) => d.commanders ?? []).map((c) => c.toLowerCase()));
  const own = new Set((deck.settings.commanders ?? []).map((c) => c.toLowerCase()));
  const out: FillResult = { added: [], skipped: [] };
  const step = (stage: string) => progress({ pct: Math.round((out.added.length / count) * 100), stage });

  const td = preset.bracket >= 4 ? topdeck() : undefined;
  if (td) {
    step("Fetching recent tournament decks from TopDeck.gg");
    try {
      const recent = shuffle((await td.recentDecks(30)).filter((d) => d.standing <= 4 && !d.commanders.some((c) => have.has(c.toLowerCase()))));
      for (const d of recent.slice(0, Math.min(4, Math.floor(count / 3)))) {
        step(`Importing ${d.commanders.join(" + ")} (tournament deck)`);
        try {
          const r = await importTournamentDeck(d.tid, d.standing, 30);
          d.commanders.forEach((c) => have.add(c.toLowerCase()));
          out.added.push(r.deck.name);
        } catch (err) {
          out.skipped.push({ name: d.commanders.join(" + "), reason: (err as Error).message });
        }
      }
    } catch (err) {
      out.skipped.push({ name: "TopDeck.gg", reason: (err as Error).message });
    }
  }

  step("Finding popular commanders on EDHREC");
  const popular = shuffle((await edhrecDecks().popularCommanders()).slice(0, 60));
  for (const p of popular) {
    if (out.added.length >= count) break;
    if (have.has(p.name.toLowerCase()) || own.has(p.name.toLowerCase())) continue;
    step(`Importing ${p.name} (${out.added.length + 1} of ${count})`);
    try {
      const r = await importAverageDeck(p.name, preset.id);
      have.add(p.name.toLowerCase());
      if (r.unverified.length) {
        out.skipped.push({ name: r.deck.name, reason: `${r.unverified.length} card(s) couldn't be verified, so it won't be picked until they're fixed` });
        continue;
      }
      out.added.push(r.deck.name);
    } catch (err) {
      out.skipped.push({ name: p.name, reason: (err as Error).message });
    }
  }
  return out;
}
