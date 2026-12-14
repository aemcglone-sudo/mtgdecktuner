import { type MeasuredBracket, bracketMatches, getPreset, measureBracket } from "@commander-tuner/core";
import { getDb } from "./db";
import { getDeck } from "./decks";
import { analysisJob } from "./jobs";

export interface BracketFit {
  deckId: number;
  /** The bracket the deck is labeled with (its rules setting, or where it was imported from). */
  labeled: { bracket: number; name: string };
  measured: MeasuredBracket;
  /** True when the measure contradicts the label. */
  mismatch: boolean;
  /** An EDHREC average across all brackets (EDHREC had none for the chosen bracket). */
  allBrackets: boolean;
}

/**
 * Label vs measured bracket for a deck. Saved per deck version, so it's measured once, not after
 * every restart; the first measure runs the deck's analysis (can take ~20 s).
 */
export async function bracketFit(deckId: number): Promise<BracketFit | undefined> {
  const db = getDb();
  const deck = getDeck(db, deckId);
  if (!deck) return undefined;
  const version = `${deck.updatedAt}|${deck.settings.bracketId}`;
  const saved = db.prepare("SELECT json FROM deck_brackets WHERE deck_id = ? AND version = ?").get(deckId, version) as { json: string } | undefined;
  if (saved) return JSON.parse(saved.json) as BracketFit;
  const fit = await measure(deck);
  // Without Spellbook's combo data the measure may be too low: don't keep it.
  if (!fit.measured.combosUnknown) db.prepare("INSERT INTO deck_brackets (deck_id, version, json) VALUES (?, ?, ?) ON CONFLICT(deck_id) DO UPDATE SET version = excluded.version, json = excluded.json").run(deckId, version, JSON.stringify(fit));
  return fit;
}

async function measure(deck: NonNullable<ReturnType<typeof getDeck>>): Promise<BracketFit> {
  const deckId = deck.id;
  const a = await analysisJob(deck).promise;
  const preset = getPreset(deck.settings.bracketId);
  const measured = measureBracket(a.audit);
  const g = deck.settings.gauntlet;
  const allBrackets = g?.type === "edhrec-average" && (g.allBrackets ?? !/\/(exhibition|core|upgraded|optimized|cedh)$/.test(g.url));
  return { deckId, labeled: { bracket: preset.bracket, name: preset.name }, measured, mismatch: !bracketMatches(preset.bracket, measured), allBrackets };
}
