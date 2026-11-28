import type { Card, Color } from "../types";
import { COLORS } from "../types";

export type Pips = Record<Color, number>;
export const emptyPips = (): Pips => ({ W: 0, U: 0, B: 0, R: 0, G: 0 });

/**
 * Count colored pips in a mana cost string.
 * {W}=1, {W/P}=1, {2/W}=1, hybrid {W/U}=0.5 to each color.
 */
export function countPips(manaCost: string): Pips {
  const p = emptyPips();
  for (const m of manaCost.matchAll(/\{([^}]+)\}/g)) {
    const parts = m[1]!.split("/").filter((x) => x !== "P");
    const colors = parts.filter((x): x is Color => (COLORS as readonly string[]).includes(x));
    if (!colors.length) continue;
    const generic = parts.some((x) => /^\d+$/.test(x));
    const share = generic ? 1 : 1 / colors.length;
    for (const c of colors) p[c] += share;
  }
  return p;
}

/** The mana cost you actually pay: the front face for transform/modal DFCs, all halves otherwise. */
export function castableCost(card: Card): string {
  if (["transform", "modal_dfc", "flip", "meld"].includes(card.layout) && card.faces[0]) return card.faces[0].manaCost;
  return card.manaCost;
}

/** Colors of mana this card can produce, from Scryfall's produced_mana. */
export function producedColors(card: Card): Color[] {
  return COLORS.filter((c) => card.producedMana.includes(c));
}

const BASIC_COLOR: Record<string, Color> = { plains: "W", island: "U", swamp: "B", mountain: "R", forest: "G" };

export interface EffectiveSource {
  colors: Color[];
  /** Why it differs from Scryfall's produced mana, shown next to the card. */
  note?: string;
  /** Depends on the table (e.g. Exotic Orchard), so it isn't counted for colors outside the commander's. */
  uncertain?: boolean;
}

/**
 * Colors a card really provides in this deck. Scryfall's produced mana lists every color a card could
 * ever make, which misleads in Commander:
 * - "commander's color identity" cards (Command Tower, Arcane Signet, Path of Ancestry, Commander's
 *   Sphere) make only the commander's colors, never a Rulebreaker splash color;
 * - "an opponent controls could produce" cards (Exotic Orchard, Fellwar Stone) depend on the table;
 * - lands and spells that fetch basic lands (Evolving Wilds, Fabled Passage, Prismatic Vista, Myriad
 *   Landscape, Wayfarer's Bauble) make no mana themselves but provide any color of basic the deck runs.
 */
export function effectiveSource(card: Card, ctx: { identity: Color[]; basicColors: Set<Color> }): EffectiveSource {
  const text = (card.oracleText ?? "").toLowerCase();
  const produced = producedColors(card);
  if (/commander'?s color identity/.test(text)) {
    return { colors: produced.filter((c) => ctx.identity.includes(c)), note: `only your commander's colors (${ctx.identity.join("") || "C"})` };
  }
  if (/opponents? controls? could produce|an opponent controls could produce/.test(text)) {
    return { colors: produced.filter((c) => ctx.identity.includes(c)), note: "other colors depend on opponents' lands", uncertain: true };
  }
  const typed = /search your library for an? (plains|island|swamp|mountain|forest)(?:,? (?:or )?(plains|island|swamp|mountain|forest))?(?:,? or (plains|island|swamp|mountain|forest))? card/.exec(text);
  if (typed && !produced.length) {
    const colors = typed.slice(1).filter(Boolean).map((t) => BASIC_COLOR[t!]!).filter((c) => ctx.basicColors.has(c));
    return { colors: [...new Set(colors)], note: "fetches a basic of these types" };
  }
  if (/search your library for (?:a|an|up to \w+|two) basic land cards?|basic land cards? that share a land type/.test(text)) {
    return { colors: COLORS.filter((c) => ctx.basicColors.has(c) || produced.includes(c)), note: "fetches any basic land you run" };
  }
  return { colors: produced };
}

/** Colors of the basic lands in a list (Snow-Covered and Wastes included). */
export function basicLandColors(names: string[]): Set<Color> {
  const out = new Set<Color>();
  for (const n of names) {
    const m = /^(?:snow-covered )?(plains|island|swamp|mountain|forest)$/i.exec(n.trim());
    if (m) out.add(BASIC_COLOR[m[1]!.toLowerCase()]!);
  }
  return out;
}
