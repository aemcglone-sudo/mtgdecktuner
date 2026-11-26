import type { ResolvedEntry } from "../types";
import type { ScryfallClient } from "../scryfall/client";
import type { ParsedDecklist } from "./parse";

export interface ResolveDeckResult {
  entries: ResolvedEntry[];
  warnings: string[];
}

/** Resolve every parsed line against Scryfall; unresolved names get fuzzy suggestions. */
export async function resolveDecklist(
  parsed: ParsedDecklist,
  client: ScryfallClient,
  opts: { suggest?: boolean } = {},
): Promise<ResolveDeckResult> {
  const names = parsed.cards.map((l) => l.name);
  const { found, notFound, warnings } = await client.resolveNames(names);
  const suggestions = new Map<string, string[]>();
  if (opts.suggest ?? true) {
    for (const n of new Set(notFound)) {
      try {
        suggestions.set(n, await client.suggest(n));
      } catch {
        suggestions.set(n, []);
      }
    }
  }
  const entries: ResolvedEntry[] = parsed.cards.map((l) => ({
    inputName: l.name,
    quantity: l.quantity,
    isCommander: l.section === "commander",
    card: found.get(l.name),
    suggestions: found.has(l.name) ? undefined : suggestions.get(l.name),
  }));
  return { entries, warnings };
}
