import { normalizeName } from "../names";
import { frontFace } from "../scryfall/client";
import { parseDecklist } from "./parse";

export interface DeckDiff {
  added: Array<{ name: string; qty: number }>;
  removed: Array<{ name: string; qty: number }>;
  /** Commander changes, if any. */
  commanders: { before: string[]; after: string[] };
}

const key = (n: string) => normalizeName(frontFace(n));

function counts(text: string): { cards: Map<string, { name: string; qty: number }>; commanders: string[] } {
  const p = parseDecklist(text);
  const cards = new Map<string, { name: string; qty: number }>();
  for (const l of p.cards) {
    if (l.section === "commander") continue;
    const k = key(l.name);
    const cur = cards.get(k);
    cards.set(k, { name: cur?.name ?? l.name, qty: (cur?.qty ?? 0) + l.quantity });
  }
  return { cards, commanders: p.commanders };
}

/**
 * Card-by-card difference between two decklists (the 99 and the commanders). Names are matched
 * by front face and normalized, so "Delver of Secrets" and its full double-faced name are one card.
 */
export function diffDecklists(before: string, after: string): DeckDiff {
  const a = counts(before);
  const b = counts(after);
  const added: DeckDiff["added"] = [];
  const removed: DeckDiff["removed"] = [];
  for (const [k, v] of b.cards) {
    const d = v.qty - (a.cards.get(k)?.qty ?? 0);
    if (d > 0) added.push({ name: v.name, qty: d });
  }
  for (const [k, v] of a.cards) {
    const d = v.qty - (b.cards.get(k)?.qty ?? 0);
    if (d > 0) removed.push({ name: v.name, qty: d });
  }
  const byName = (x: { name: string }, y: { name: string }) => x.name.localeCompare(y.name);
  return { added: added.sort(byName), removed: removed.sort(byName), commanders: { before: a.commanders, after: b.commanders } };
}
