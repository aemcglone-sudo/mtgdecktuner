import type { Card } from "../types";
import { type CardPredicate, evaluate } from "./predicate";

/**
 * A per-deck rule override. Stored as JSON with the deck and toggled in the UI.
 *
 * - `allow-color-identity`: cards matching `match` are exempt from the color
 *   identity check (e.g. Rulebreaker: Angels and basic lands of any color).
 * - `require`: every non-commander card must match `match`, or it is an error.
 */
export interface CustomRule {
  id: string;
  label: string;
  description?: string;
  enabled: boolean;
  kind: "allow-color-identity" | "require";
  match: CardPredicate;
}

export function ruleAllowsColorIdentity(rules: CustomRule[], card: Card): CustomRule | undefined {
  return rules.find((r) => r.enabled && r.kind === "allow-color-identity" && evaluate(r.match, card));
}

/**
 * Built-in templates for commanders with deck-construction text. Detection
 * reads the commander's fetched oracle text; the rule itself is data the user
 * can edit or switch off.
 */
export interface RuleTemplate {
  id: string;
  /** Returns a rule if this template applies to the given commander. */
  detect(commander: Card): CustomRule | undefined;
}

export const RULE_TEMPLATES: RuleTemplate[] = [
  {
    // "Rulebreaker — A deck with this commander can have <Type> cards of any color identity and any basic land cards."
    id: "rulebreaker-type-any-identity",
    detect(cmd) {
      const m = /A deck with this commander can have (\w+) cards of any color identity(?: and (any basic land cards))?/i.exec(cmd.oracleText);
      if (!m) return undefined;
      const type = m[1]!;
      const any: CardPredicate[] = [{ subtype: type }];
      if (m[2]) any.push({ isBasicLand: true });
      return {
        id: `rulebreaker:${cmd.oracleId}`,
        label: `${cmd.name}: Rulebreaker`,
        description: m[0],
        enabled: true,
        kind: "allow-color-identity",
        match: { any },
      };
    },
  },
];

export function detectCustomRules(commanders: Card[]): CustomRule[] {
  return commanders.flatMap((c) => RULE_TEMPLATES.map((t) => t.detect(c)).filter((r): r is CustomRule => !!r));
}
