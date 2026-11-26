import type { ResolvedEntry } from "../types";

/**
 * Export in Moxfield-importable text: commander block first, a blank line,
 * then the 99 sorted by name. Uses Scryfall's canonical name when resolved.
 */
export function exportDecklist(entries: ResolvedEntry[]): string {
  const name = (e: ResolvedEntry) => e.card?.name ?? e.inputName;
  const line = (e: ResolvedEntry) => `${e.quantity} ${name(e)}`;
  const cmd = entries.filter((e) => e.isCommander);
  const rest = entries.filter((e) => !e.isCommander).sort((a, b) => name(a).localeCompare(name(b)));
  return [...cmd.map(line), ...(cmd.length ? [""] : []), ...rest.map(line)].join("\n") + "\n";
}
