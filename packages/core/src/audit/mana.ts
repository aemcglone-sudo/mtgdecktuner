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
