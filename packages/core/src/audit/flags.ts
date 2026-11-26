import type { Card } from "../types";
import { stripReminder } from "./roles";

/**
 * Text check for mass land denial: destroying, bouncing or exiling many lands, keeping lands tapped,
 * or changing what many lands produce. Supplements Commander Spellbook's curated flags so new cards
 * are caught too. Returns the matched phrase, or undefined.
 */
const MLD_PATTERNS: RegExp[] = [
  /(?:destroy|exile) all (?:other )?(?:nonbasic )?lands/i,
  /(?:destroy|exile) all (?:artifacts, creatures, and )?lands/i,
  /return all (?:nonbasic )?lands to their owners' hands/i,
  /each (?:player|opponent) sacrifices (?:all|\w+|half the) lands/i,
  /lands don't untap during their controllers' untap steps/i,
  /players can't untap more than (?:one|two) (?:land|artifact)s?/i,
  /nonbasic lands are (?:Mountains|Islands|Swamps|Forests|Plains)/i,
  /lands (?:your opponents control|each player controls) (?:are|lose all)/i,
];

export function massLandDenialText(card: Card): string | undefined {
  const text = stripReminder(card.oracleText);
  for (const re of MLD_PATTERNS) {
    const m = re.exec(text);
    if (m) return m[0];
  }
  return undefined;
}
