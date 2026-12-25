import { normalizeName } from "../names";
import { frontFace } from "../scryfall/client";
import { parseDecklist } from "./parse";

const same = (a: string, b: string) =>
  normalizeName(a) === normalizeName(b) || normalizeName(frontFace(a)) === normalizeName(frontFace(b));

const BASIC = /^(Snow-Covered )?(Plains|Island|Swamp|Mountain|Forest|Wastes)$/i;

export type EditResult = { text: string; ok: true } | { text: string; ok: false; reason: string };

/** The quantity at the start of a line, replaced (keeps any set code or tags after the name). */
const setQty = (line: string, qty: number) => line.replace(/^(\s*)\d+(\s*x?\s+)/i, `$1${qty}$2`);

/**
 * Add one copy of a card to the main deck. A card already in the deck is refused unless it's a basic land (then its
 * count goes up). A new card goes after the last main-deck line, so commander blocks and sections stay as they are.
 */
export function addCardToText(text: string, name: string): EditResult {
  const parsed = parseDecklist(text);
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const hit = parsed.cards.find((l) => same(l.name, name));
  if (hit) {
    if (hit.section === "commander" || parsed.commanders.some((c) => same(c, name))) return { text, ok: false, reason: `${name} is your commander.` };
    if (!BASIC.test(hit.name)) return { text, ok: false, reason: `${hit.name} is already in the deck.` };
    lines[hit.line - 1] = setQty(lines[hit.line - 1]!, hit.quantity + 1);
    return { text: lines.join("\n"), ok: true };
  }
  const main = parsed.cards.filter((l) => l.section === "main" && !parsed.commanders.some((c) => same(c, l.name)));
  const after = main.length ? Math.max(...main.map((l) => l.line)) : lines.length;
  lines.splice(after, 0, `1 ${name}`);
  return { text: lines.join("\n"), ok: true };
}

/** Remove one copy of a card from the main deck (a line with 2+ copies goes down by one). Commanders can't be removed here. */
export function removeCardFromText(text: string, name: string): EditResult {
  const parsed = parseDecklist(text);
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  if (parsed.commanders.some((c) => same(c, name))) return { text, ok: false, reason: `${name} is your commander.` };
  const hit = [...parsed.cards].reverse().find((l) => l.section !== "commander" && same(l.name, name));
  if (!hit) return { text, ok: false, reason: `${name} isn't in the deck.` };
  if (hit.quantity > 1) lines[hit.line - 1] = setQty(lines[hit.line - 1]!, hit.quantity - 1);
  else lines.splice(hit.line - 1, 1);
  return { text: lines.join("\n"), ok: true };
}
