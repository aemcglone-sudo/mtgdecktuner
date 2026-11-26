import type { Card, Color } from "../types";
import { normalizeName } from "../names";

/**
 * A serializable predicate over a card, so custom deck rules can be stored
 * as JSON and toggled in the UI. Evaluated only against Scryfall data.
 */
export type CardPredicate =
  | { all: CardPredicate[] }
  | { any: CardPredicate[] }
  | { not: CardPredicate }
  /** Has this subtype on any face (e.g. "Angel"). Changelings count unless `includeChangeling` is false. */
  | { subtype: string; includeChangeling?: boolean }
  /** Card type on any face: "Creature", "Land", "Artifact"... */
  | { cardType: string }
  /** Supertype on any face: "Basic", "Legendary", "Snow". */
  | { supertype: string }
  | { isBasicLand: true }
  /** Color identity is a subset of the given colors ([] = colorless). */
  | { colorIdentityWithin: Color[] }
  | { name: string }
  /** Case-insensitive regex over oracle text. */
  | { oracleMatches: string };

const SUPERTYPES = new Set(["basic", "legendary", "snow", "world", "ongoing", "elite", "host"]);

/** Split a type line into (left of dash) types/supertypes and (right of dash) subtypes, per face. */
export function parseTypeLine(typeLine: string): { types: Set<string>; supertypes: Set<string>; subtypes: Set<string> } {
  const types = new Set<string>();
  const supertypes = new Set<string>();
  const subtypes = new Set<string>();
  for (const face of typeLine.split("//")) {
    const [left = "", right = ""] = face.split(/\s+[—-]\s+/);
    for (const w of left.trim().split(/\s+/).filter(Boolean)) {
      const lw = w.toLowerCase();
      (SUPERTYPES.has(lw) ? supertypes : types).add(lw);
    }
    for (const w of right.trim().split(/\s+/).filter(Boolean)) subtypes.add(w.toLowerCase());
  }
  return { types, supertypes, subtypes };
}

export function isBasicLand(card: Card): boolean {
  const t = parseTypeLine(card.typeLine);
  return t.supertypes.has("basic") && t.types.has("land");
}

export function evaluate(p: CardPredicate, card: Card): boolean {
  if ("all" in p) return p.all.every((q) => evaluate(q, card));
  if ("any" in p) return p.any.some((q) => evaluate(q, card));
  if ("not" in p) return !evaluate(p.not, card);
  if ("subtype" in p) {
    const t = parseTypeLine(card.typeLine);
    if (t.subtypes.has(p.subtype.toLowerCase())) return true;
    const changeling = card.keywords.some((k) => k.toLowerCase() === "changeling");
    return (p.includeChangeling ?? true) && changeling;
  }
  if ("cardType" in p) return parseTypeLine(card.typeLine).types.has(p.cardType.toLowerCase());
  if ("supertype" in p) return parseTypeLine(card.typeLine).supertypes.has(p.supertype.toLowerCase());
  if ("isBasicLand" in p) return isBasicLand(card);
  if ("colorIdentityWithin" in p) return card.colorIdentity.every((c) => p.colorIdentityWithin.includes(c));
  if ("name" in p) return normalizeName(card.name) === normalizeName(p.name);
  if ("oracleMatches" in p) return new RegExp(p.oracleMatches, "i").test(card.oracleText);
  const _exhaustive: never = p;
  throw new Error(`Unknown predicate ${JSON.stringify(_exhaustive)}`);
}

export function describePredicate(p: CardPredicate): string {
  if ("all" in p) return p.all.map(describePredicate).join(" and ");
  if ("any" in p) return `(${p.any.map(describePredicate).join(" or ")})`;
  if ("not" in p) return `not ${describePredicate(p.not)}`;
  if ("subtype" in p) return `${p.subtype} card`;
  if ("cardType" in p) return `${p.cardType}`;
  if ("supertype" in p) return `${p.supertype}`;
  if ("isBasicLand" in p) return "basic land";
  if ("colorIdentityWithin" in p) return p.colorIdentityWithin.length ? `identity within ${p.colorIdentityWithin.join("")}` : "colorless identity";
  if ("name" in p) return `named ${p.name}`;
  return `text matches /${p.oracleMatches}/`;
}
