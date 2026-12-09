import type { Card } from "../types";
import { type CardPredicate, describePredicate, evaluate, parseTypeLine } from "../rules/predicate";
import { stripReminder } from "../audit/roles";
import type { SpellbookCombo } from "../spellbook/client";

/**
 * A rule that protects cards from being cut by tuning. Detected from the commander's text and the
 * deck's combos, or added by you; stored with the deck and toggleable.
 */
export interface ProtectRule {
  id: string;
  label: string;
  /** Why it was suggested, shown in the UI. */
  why: string;
  source: "commander-type" | "commander-enters" | "combo" | "user";
  enabled: boolean;
  match: CardPredicate;
}

const LAND_TYPES = new Set(["plains", "island", "swamp", "mountain", "forest", "wastes", "desert", "gate", "cave", "sphere", "town", "lair", "locus", "mine", "power-plant", "tower", "urza's"]);

/** Effects that exile a permanent and return it, which re-trigger "enters" abilities. */
// The return can be in the next sentence ("exile another target permanent. Return that card…").
export const BLINK_TEXT =
  "exiles?\\b[^]{0,160}?\\breturns? (?:it|that card|them|those cards|the exiled card|each card exiled|that creature|those creatures)\\b[^]{0,80}?to the battlefield";

/**
 * Suggest protection rules:
 * - subtypes the commander's text names that several deck cards share (e.g. Hei Bai's "Shrine");
 * - blink effects when the commander has an "enters" ability;
 * - every combo Commander Spellbook found.
 */
export function detectProtectRules(commanders: Card[], deck: Card[], combos: SpellbookCombo[] = []): ProtectRule[] {
  const rules: ProtectRule[] = [];
  const subtypeCount = new Map<string, number>();
  for (const c of deck) for (const t of parseTypeLine(c.typeLine).subtypes) subtypeCount.set(t, (subtypeCount.get(t) ?? 0) + 1);

  for (const cmd of commanders) {
    const text = stripReminder(cmd.oracleText);
    for (const [sub, n] of subtypeCount) {
      if (n < 3 || LAND_TYPES.has(sub)) continue;
      const word = sub.charAt(0).toUpperCase() + sub.slice(1);
      if (!new RegExp(`\\b${word}(?:s|es)?\\b`).test(text)) continue;
      const plural = /(?:s|x|z|ch|sh)$/.test(word) ? `${word}es` : `${word}s`;
      rules.push({
        id: `commander-type:${sub}`,
        label: `Protect ${plural}`,
        why: `${cmd.name}'s text names ${word} cards, and ${n} cards in the deck are ${plural}.`,
        source: "commander-type",
        enabled: true,
        match: { subtype: word, includeChangeling: false },
      });
    }
    const front = cmd.name.split(" // ")[0]!;
    const short = front.split(",")[0]!;
    if (new RegExp(`When (?:${escape(front)}|${escape(short)}|this creature) enters`, "i").test(text)) {
      const n = deck.filter((c) => new RegExp(BLINK_TEXT, "i").test(stripReminder(c.oracleText))).length;
      if (n) {
        rules.push({
          id: `commander-enters:${cmd.oracleId}`,
          label: "Protect blink effects",
          why: `${cmd.name} has an "enters" ability; ${n} card(s) in the deck exile and return permanents, which can re-trigger it.`,
          source: "commander-enters",
          enabled: true,
          match: { oracleMatches: BLINK_TEXT },
        });
      }
    }
  }

  for (const combo of combos) {
    rules.push({
      id: `combo:${combo.id}`,
      label: `Protect combo: ${combo.cards.join(" + ")}`,
      why: `Commander Spellbook combo (${combo.produces.slice(0, 2).join(", ")}).`,
      source: "combo",
      enabled: true,
      match: { any: combo.cards.map((name) => ({ name })) },
    });
  }
  return rules;
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Keep the user's on/off choices and their own rules; refresh detected ones. */
export function mergeProtectRules(saved: ProtectRule[] | undefined, detected: ProtectRule[]): ProtectRule[] {
  const prev = new Map((saved ?? []).map((r) => [r.id, r]));
  const merged = detected.map((d) => ({ ...d, enabled: prev.get(d.id)?.enabled ?? d.enabled }));
  for (const r of saved ?? []) if (r.source === "user") merged.push(r);
  return merged;
}

export function userTypeRule(subtype: string): ProtectRule {
  const word = subtype.trim().replace(/s$/i, "");
  const cap = word.charAt(0).toUpperCase() + word.slice(1);
  return { id: `user-type:${cap.toLowerCase()}`, label: `Protect ${cap}s`, why: "Added by you.", source: "user", enabled: true, match: { subtype: cap, includeChangeling: false } };
}

/** Deck cards protected by enabled rules, with the rule that protects each. */
export function protectedCards(rules: ProtectRule[], deck: Card[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const r of rules.filter((x) => x.enabled)) {
    for (const c of deck) {
      if (out.has(c.name)) continue;
      try {
        if (evaluate(r.match, c)) out.set(c.name, r.label);
      } catch {
        /* a bad user regex never breaks tuning */
      }
    }
  }
  return out;
}

export const describeProtect = (r: ProtectRule) => describePredicate(r.match);
