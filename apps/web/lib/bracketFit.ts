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

/** Label vs measured bracket for a deck. Uses the deck's cached analysis (first run can take ~20 s). */
export async function bracketFit(deckId: number): Promise<BracketFit | undefined> {
  const deck = getDeck(getDb(), deckId);
  if (!deck) return undefined;
  const a = await analysisJob(deck).promise;
  const preset = getPreset(deck.settings.bracketId);
  const measured = measureBracket(a.audit);
  const g = deck.settings.gauntlet;
  const allBrackets = g?.type === "edhrec-average" && (g.allBrackets ?? !/\/(exhibition|core|upgraded|optimized|cedh)$/.test(g.url));
  return { deckId, labeled: { bracket: preset.bracket, name: preset.name }, measured, mismatch: !bracketMatches(preset.bracket, measured), allBrackets };
}
