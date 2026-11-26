import { normalizeName } from "../names";
import { frontFace } from "../scryfall/client";
import { parseDecklist } from "./parse";

export interface ComposedDecklist {
  /** Full decklist text: commander block, blank line, then the other cards. */
  text: string;
  commanders: string[];
  /** Cards counted from the pasted list (after removing commander duplicates). */
  listCount: number;
  /** Lines removed from the pasted list because they repeat a commander. */
  removedCommanderLines: string[];
  /** Sideboard/maybeboard lines that are not part of the deck. */
  ignored: string[];
  errors: Array<{ line: number; text: string; message: string }>;
}

const same = (a: string, b: string) =>
  normalizeName(a) === normalizeName(b) || normalizeName(frontFace(a)) === normalizeName(frontFace(b));

/**
 * Combine commander field(s) with a pasted list of the other cards.
 * Any line in the list that repeats a commander is dropped (exports often include it),
 * and section headers in the pasted list are ignored except sideboard/maybeboard.
 */
export function composeDecklist(commanderNames: string[], list: string): ComposedDecklist {
  const commanders = commanderNames.map((c) => c.trim()).filter(Boolean);
  const parsed = parseDecklist(list);
  const removedCommanderLines: string[] = [];
  const kept = parsed.cards.filter((l) => {
    if (commanders.some((c) => same(c, l.name))) {
      removedCommanderLines.push(`${l.quantity} ${l.name}`);
      return false;
    }
    return true;
  });
  const lines = [...commanders.map((c) => `1 ${c}`), ...(commanders.length ? [""] : []), ...kept.map((l) => `${l.quantity} ${l.name}`)];
  return {
    text: lines.join("\n") + "\n",
    commanders,
    listCount: kept.reduce((s, l) => s + l.quantity, 0),
    removedCommanderLines,
    ignored: parsed.ignored.map((l) => `${l.quantity} ${l.name}`),
    errors: parsed.errors,
  };
}
