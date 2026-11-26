import type { Card, Color, ResolvedEntry } from "../types";
import { COLORS, isVerified } from "../types";
import { normalizeName } from "../names";
import { evaluate, isBasicLand } from "../rules/predicate";
import { type CustomRule, ruleAllowsColorIdentity } from "../rules/custom";
import { canBeCommander, isBackground, pairingProblem } from "./commander";

export type IssueCode =
  | "deck-size"
  | "no-commander"
  | "too-many-commanders"
  | "invalid-commander"
  | "invalid-pairing"
  | "singleton"
  | "color-identity"
  | "not-legal"
  | "banned"
  | "unverified"
  | "custom-rule";

export interface Issue {
  code: IssueCode;
  severity: "error" | "warning";
  message: string;
  /** The exact cards behind the issue, so the UI can list them. */
  cards: string[];
}

export interface ValidationResult {
  valid: boolean;
  totalCards: number;
  expectedSize: number;
  /** totalCards - expectedSize. Positive = too many. */
  sizeDelta: number;
  commanders: string[];
  commanderIdentity: Color[];
  issues: Issue[];
  /** Cards that passed the identity check only because a custom rule allowed them. */
  ruleExemptions: Array<{ card: string; ruleId: string; ruleLabel: string }>;
}

export interface ValidateOptions {
  expectedSize?: number;
  customRules?: CustomRule[];
}

/** Max copies allowed by the card's own text, e.g. Relentless Rats (any) or Seven Dwarves (7). */
export function copyLimit(card: Card): number {
  if (isBasicLand(card)) return Infinity;
  const t = card.oracleText;
  if (/A deck can have any number of cards named/i.test(t)) return Infinity;
  const m = /A deck can have up to (\w+) cards named/i.exec(t);
  if (m) {
    const words: Record<string, number> = { two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };
    const n = Number(m[1]) || words[m[1]!.toLowerCase()];
    if (n) return n;
  }
  return 1;
}

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;

export function validateDeck(entries: ResolvedEntry[], opts: ValidateOptions = {}): ValidationResult {
  const expectedSize = opts.expectedSize ?? 100;
  const rules = opts.customRules ?? [];
  const issues: Issue[] = [];
  const ruleExemptions: ValidationResult["ruleExemptions"] = [];
  const label = (e: ResolvedEntry) => e.card?.name ?? e.inputName;

  // 1. Size
  const totalCards = entries.reduce((s, e) => s + e.quantity, 0);
  const sizeDelta = totalCards - expectedSize;
  if (sizeDelta !== 0) {
    issues.push({
      code: "deck-size",
      severity: "error",
      message:
        sizeDelta > 0
          ? `Deck has ${totalCards} cards including the commander: ${plural(sizeDelta, "card")} too many (needs exactly ${expectedSize}).`
          : `Deck has ${totalCards} cards including the commander: ${plural(-sizeDelta, "card")} short (needs exactly ${expectedSize}).`,
      cards: [],
    });
  }

  // 2. Commanders
  const cmdEntries = entries.filter((e) => e.isCommander);
  const cmdCards = cmdEntries.filter(isVerified).map((e) => e.card);
  if (cmdEntries.length === 0) {
    issues.push({ code: "no-commander", severity: "error", message: "No commander selected.", cards: [] });
  } else if (cmdEntries.reduce((s, e) => s + e.quantity, 0) > 2) {
    issues.push({ code: "too-many-commanders", severity: "error", message: "A deck can have at most two commanders.", cards: cmdEntries.map(label) });
  }
  for (const c of cmdCards) {
    const asBackground = isBackground(c) && cmdCards.length === 2;
    if (!canBeCommander(c) && !asBackground) {
      issues.push({ code: "invalid-commander", severity: "error", message: `${c.name} cannot be a commander (not a legendary creature and no "can be your commander" text).`, cards: [c.name] });
    }
  }
  if (cmdCards.length === 2) {
    const why = pairingProblem(cmdCards[0]!, cmdCards[1]!);
    if (why) issues.push({ code: "invalid-pairing", severity: "error", message: why, cards: cmdCards.map((c) => c.name) });
  }
  const identity = new Set<Color>(cmdCards.flatMap((c) => c.colorIdentity));
  const commanderIdentity = COLORS.filter((c) => identity.has(c));

  // 3. Unverified
  const unverified = entries.filter((e) => !isVerified(e));
  if (unverified.length) {
    issues.push({
      code: "unverified",
      severity: "error",
      message: `${plural(unverified.length, "card")} could not be found on Scryfall, so legality and color identity cannot be checked.`,
      cards: unverified.map(label),
    });
  }

  // 4. Singleton (group by oracle id so different printings/spellings collapse)
  const groups = new Map<string, { name: string; qty: number; limit: number }>();
  for (const e of entries) {
    const key = e.card?.oracleId ?? `name:${normalizeName(e.inputName)}`;
    const g = groups.get(key) ?? { name: label(e), qty: 0, limit: e.card ? copyLimit(e.card) : 1 };
    g.qty += e.quantity;
    groups.set(key, g);
  }
  const dupes = [...groups.values()].filter((g) => g.qty > g.limit);
  if (dupes.length) {
    issues.push({
      code: "singleton",
      severity: "error",
      message: `Singleton violation: ${dupes.map((g) => `${g.name} ×${g.qty}${Number.isFinite(g.limit) && g.limit > 1 ? ` (max ${g.limit})` : ""}`).join(", ")}.`,
      cards: dupes.map((g) => g.name),
    });
  }

  // 5. Color identity
  if (cmdCards.length) {
    const off: string[] = [];
    const details: string[] = [];
    for (const e of entries) {
      if (e.isCommander || !e.card) continue;
      const outside = e.card.colorIdentity.filter((c) => !identity.has(c));
      if (!outside.length) continue;
      const rule = ruleAllowsColorIdentity(rules, e.card);
      if (rule) {
        ruleExemptions.push({ card: e.card.name, ruleId: rule.id, ruleLabel: rule.label });
        continue;
      }
      off.push(e.card.name);
      details.push(`${e.card.name} (${outside.join("")})`);
    }
    if (off.length) {
      issues.push({
        code: "color-identity",
        severity: "error",
        message: `${plural(off.length, "card")} outside the commander's color identity {${commanderIdentity.join("") || "C"}}: ${details.join(", ")}.`,
        cards: off,
      });
    }
  }

  // 6. Legality
  const banned = entries.filter((e) => e.card?.commanderLegality === "banned").map(label);
  if (banned.length) issues.push({ code: "banned", severity: "error", message: `Banned in Commander: ${banned.join(", ")}.`, cards: banned });
  const notLegal = entries.filter((e) => e.card && e.card.commanderLegality !== "legal" && e.card.commanderLegality !== "banned").map(label);
  if (notLegal.length) issues.push({ code: "not-legal", severity: "error", message: `Not legal in Commander: ${notLegal.join(", ")}.`, cards: notLegal });

  // 7. "require" custom rules
  for (const r of rules.filter((r) => r.enabled && r.kind === "require")) {
    const fails = entries.filter((e) => !e.isCommander && e.card && !evaluateSafe(r, e.card)).map(label);
    if (fails.length) issues.push({ code: "custom-rule", severity: "error", message: `${r.label}: ${fails.join(", ")}.`, cards: fails });
  }

  return {
    valid: !issues.some((i) => i.severity === "error"),
    totalCards,
    expectedSize,
    sizeDelta,
    commanders: cmdEntries.map(label),
    commanderIdentity,
    issues,
    ruleExemptions,
  };
}

function evaluateSafe(r: CustomRule, c: Card): boolean {
  try {
    return evaluate(r.match, c);
  } catch {
    return false;
  }
}
