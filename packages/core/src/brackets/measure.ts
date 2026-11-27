import type { AuditReport } from "../audit/audit";

export interface MeasuredBracket {
  /** Lowest bracket whose rules this list fits: 2 means "1 or 2" (those differ by intent, not by card rules). */
  bracket: 2 | 3 | 4;
  label: string;
  /** Why it can't be lower, each traceable to cards. */
  reasons: string[];
  gameChangers: number;
  /** Commander Spellbook's own label for the deck, when available. */
  spellbook?: string;
  /** True when combo data was unavailable, so the measure may be too low. */
  combosUnknown: boolean;
}

/**
 * The lowest bracket a list fits by the card rules the app can count: Game Changers, mass land
 * denial, extra turns and two-card combos. Brackets 1 vs 2 and 4 vs 5 differ by intent and
 * optimization, which card rules can't measure, so the result is "1–2", "3" or "4+".
 */
export function measureBracket(audit: AuditReport): MeasuredBracket {
  const m = audit.metrics;
  const gc = m.gameChangers?.value ?? 0;
  const mld = m.massLandDenial?.value ?? 0;
  const xt = m.extraTurns?.value ?? 0;
  const chains = audit.combos.filter((c) => c.extraTurn);
  const twoCard = audit.combos.filter((c) => c.twoCard !== "no");
  const names = (refs: Array<{ name: string }> | undefined, n = 3) => (refs ?? []).slice(0, n).map((r) => r.name).join(", ");

  const four: string[] = [];
  if (gc > 3) four.push(`${gc} Game Changers (Bracket 3 allows 3): ${names(m.gameChangers?.cards, 5)}`);
  if (mld) four.push(`mass land denial: ${names(m.massLandDenial?.cards)}`);
  if (chains.length) four.push(`extra-turn loop: ${chains[0]!.cards.join(" + ")}`);
  const three: string[] = [];
  if (gc > 0 && gc <= 3) three.push(`${gc} Game Changer${gc === 1 ? "" : "s"}: ${names(m.gameChangers?.cards, 3)}`);
  if (twoCard.length) three.push(`two-card combo: ${twoCard[0]!.cards.join(" + ")}`);
  const two: string[] = [];
  if (xt) two.push(`extra-turn cards: ${names(m.extraTurns?.cards)}`);

  const bracket = four.length ? 4 : three.length ? 3 : 2;
  return {
    bracket,
    label: bracket === 4 ? "Bracket 4+" : bracket === 3 ? "Bracket 3" : "Bracket 1–2",
    reasons: bracket === 4 ? four : bracket === 3 ? three : two,
    gameChangers: gc,
    spellbook: audit.spellbook?.bracketLabel || undefined,
    combosUnknown: !audit.spellbook || !!audit.spellbook.error,
  };
}

/** Does a deck labeled with `labeled` (1–5) measure like it? */
export function bracketMatches(labeled: number, measured: MeasuredBracket): boolean {
  if (measured.bracket === 4) return labeled >= 4;
  if (measured.bracket === 3) return labeled === 3;
  return labeled <= 2;
}
