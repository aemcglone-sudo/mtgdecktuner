import type { Card, ResolvedEntry } from "../types";
import { nameKeys, normalizeName } from "../names";
import { frontFace } from "../scryfall/client";
import { parseDecklist } from "../decklist/parse";
import { type Candidate, type FilterContext, addProblem } from "./candidates";
import type { Role } from "../audit/roles";
import staples from "./staples.json";

/** Cards never suggested as cuts in any deck (src/tuning/staples.json). */
export const DEFAULT_NEVER_CUT: string[] = staples.neverCut;

/** Roles that count toward the audit (a land's role is handled separately). */
const COUNTED: Role[] = ["ramp", "draw", "removal", "wipe", "protection", "tutor", "wincon", "extraTurn"];

/** A swap exactly as the model proposed it. */
export interface ProposedSwap {
  cut: string;
  add: string;
  role: string;
  reason: string;
  /** Text the model says it is quoting from the added card. Verified before display. */
  quote?: string;
  /** What the swap fixes: a simulation problem or a deck check, or "none". */
  fixes?: string;
}

export interface CheckedSwap extends ProposedSwap {
  id: string;
  status: "ok" | "rejected";
  /** Why the swap was rejected (empty when ok). */
  problems: string[];
  /** Canonical names after matching. */
  cutName?: string;
  addName?: string;
  /** The quote if it appears verbatim in the added card's Scryfall text; otherwise undefined. */
  verifiedQuote?: string;
  /** True when the model supplied a quote that did not match the card text. */
  quoteRejected?: boolean;
  /** The added card's full Scryfall oracle text, for "why this card". */
  addOracleText?: string;
}

const squash = (s: string) =>
  s
    .replace(/\s+\/\s+/g, " ") // the prompt shows line breaks as " / "
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[–—]/g, "-")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();

/** True if `quote` appears verbatim (ignoring case, whitespace and quote styles) in the card's text. */
export function quoteIsVerbatim(quote: string, card: Card): boolean {
  const q = squash(quote.replace(/^["“]|["”]$/g, ""));
  return q.length >= 8 && squash(card.oracleText).includes(q);
}

const matches = (name: string, card: Card) => {
  const keys = nameKeys(card);
  return keys.includes(normalizeName(name)) || keys.includes(normalizeName(frontFace(name)));
};

export interface CheckContext extends FilterContext {
  candidates: Candidate[];
  /** Look up a card the model named that is not a candidate, to explain the rejection. */
  lookup?: (name: string) => Card | undefined;
  /** Cards that must not be cut: staples plus the ones you marked Keep. */
  keep?: string[];
  /** Cards protected by rules (Shrines, blink effects, combo pieces...), with the rule's label. */
  protectedBy?: Map<string, string>;
  /** Roles the audit assigned to each deck card, by name. */
  rolesOf?: (name: string) => Role[] | undefined;
}

/**
 * Check every proposed swap against code-held facts. A swap is rejected when the add is not in the
 * candidate list the app searched (with the specific reason when the card is known), the cut is not in
 * the 99, or it repeats an earlier swap.
 */
export function checkSwaps(proposed: ProposedSwap[], ctx: CheckContext): CheckedSwap[] {
  const cutsUsed = new Map<string, number>();
  const addsUsed = new Set<string>();
  return proposed.map((p, i) => {
    const problems: string[] = [];
    const cand = ctx.candidates.find((c) => matches(p.add, c.card));
    const cutEntry = ctx.deck.find((e) => !e.isCommander && (e.card ? matches(p.cut, e.card) : normalizeName(e.inputName) === normalizeName(p.cut)));
    const commanderCut = ctx.deck.find((e) => e.isCommander && e.card && matches(p.cut, e.card));

    if (!cand) {
      problems.push("Not in the candidate list the app searched on Scryfall");
      const known = ctx.lookup?.(p.add);
      const why = known && addProblem(known, ctx);
      if (why) problems.push(why);
    } else {
      const why = addProblem(cand.card, ctx);
      if (why) problems.push(why);
      if (addsUsed.has(cand.card.oracleId)) problems.push("Same card suggested twice");
    }
    const keep = (ctx.keep ?? []).map(normalizeName);
    if (commanderCut) problems.push("Cannot cut the commander");
    else if (!cutEntry) problems.push(`"${p.cut}" is not in the deck`);
    else if (cutEntry.card && nameKeys(cutEntry.card).some((k) => keep.includes(k))) problems.push(`${cutEntry.card.name} is on your Keep list`);
    else if (cutEntry.card && ctx.protectedBy?.has(cutEntry.card.name)) problems.push(`${cutEntry.card.name} is protected (${ctx.protectedBy.get(cutEntry.card.name)})`);
    else {
      const key = cutEntry.card?.oracleId ?? cutEntry.inputName;
      const used = (cutsUsed.get(key) ?? 0) + 1;
      if (used > cutEntry.quantity) problems.push("Cuts the same card more times than the deck has it");
      cutsUsed.set(key, used);
      if (!cutEntry.card) problems.push("The card to cut is unverified");
    }

    // A swap must make progress: same counted roles at a higher mana value is a downgrade.
    if (cand && cutEntry?.card && !problems.length) {
      const cutRoles = (ctx.rolesOf?.(cutEntry.card.name) ?? []).filter((r) => COUNTED.includes(r)).sort();
      const addRoles = cand.roles.filter((r) => COUNTED.includes(r)).sort();
      const sameRoles = cutRoles.length > 0 && cutRoles.every((r) => addRoles.includes(r)) && addRoles.every((r) => cutRoles.includes(r));
      if (sameRoles && cand.card.cmc > cutEntry.card.cmc) {
        problems.push(`No improvement: same role as ${cutEntry.card.name} but costs more (MV ${cand.card.cmc} vs ${cutEntry.card.cmc})`);
      }
    }

    const ok = problems.length === 0;
    if (ok && cand) addsUsed.add(cand.card.oracleId);
    const verified = cand && p.quote && quoteIsVerbatim(p.quote, cand.card) ? p.quote.trim() : undefined;
    return {
      ...p,
      id: `s${i + 1}`,
      status: ok ? "ok" : "rejected",
      problems,
      cutName: cutEntry?.card?.name ?? cutEntry?.inputName,
      addName: cand?.card.name,
      verifiedQuote: verified,
      quoteRejected: !!p.quote && !verified,
      addOracleText: cand?.card.oracleText,
    };
  });
}

/**
 * Apply one swap to decklist text: remove one copy of `cut` from the 99 and add one `add`.
 * The commander block is never touched. Throws if `cut` is not in the 99.
 */
export function applySwapToText(text: string, cut: string, add: string): string {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const parsed = parseDecklist(text);
  const target = parsed.cards.find((l) => l.section !== "commander" && (normalizeName(l.name) === normalizeName(cut) || normalizeName(frontFace(l.name)) === normalizeName(frontFace(cut))));
  if (!target) throw new Error(`"${cut}" is not in the deck's 99`);
  const idx = target.line - 1;
  // A basic land already in the list (e.g. "4 Swamp") gets one more instead of a second line.
  const existing = parsed.cards.find((l) => l.section !== "commander" && normalizeName(l.name) === normalizeName(add) && l.line !== target.line);
  if (existing && /^(snow-covered )?(plains|island|swamp|mountain|forest|wastes)$/i.test(add.trim())) {
    if (target.quantity > 1) lines[idx] = `${target.quantity - 1} ${target.name}`;
    else lines[idx] = "\u0000";
    lines[existing.line - 1] = `${existing.quantity + 1} ${existing.name}`;
    return lines.filter((l) => l !== "\u0000").join("\n");
  }
  if (target.quantity > 1) {
    lines[idx] = `${target.quantity - 1} ${target.name}`;
    const insertAt = lines.length && lines[lines.length - 1] === "" ? lines.length - 1 : lines.length;
    lines.splice(insertAt, 0, `1 ${add}`);
  } else {
    lines[idx] = `1 ${add}`;
  }
  return lines.join("\n");
}

/** Deck entries after applying swaps (for previewing "after" numbers without touching text). */
export function applySwapsToEntries(entries: ResolvedEntry[], swaps: Array<{ cut: string; add: Card }>): ResolvedEntry[] {
  const out = entries.map((e) => ({ ...e }));
  for (const s of swaps) {
    const i = out.findIndex((e) => !e.isCommander && e.card && matches(s.cut, e.card));
    if (i < 0) continue;
    const e = out[i]!;
    if (e.quantity > 1) e.quantity -= 1;
    else out.splice(i, 1);
    out.push({ inputName: s.add.name, quantity: 1, isCommander: false, card: s.add });
  }
  return out;
}
