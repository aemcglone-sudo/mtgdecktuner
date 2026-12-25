import type { ResolvedEntry } from "../types";

export type ExportFormat = "moxfield" | "arena" | "mtgo" | "plain";
export const EXPORT_FORMATS: ExportFormat[] = ["moxfield", "arena", "mtgo", "plain"];

const FRONT_ONLY = new Set(["transform", "modal_dfc", "adventure", "flip", "meld", "reversible_card", "prepare"]);

/**
 * The card's name as each client wants it. Moxfield takes Scryfall's full name. Arena and MTGO want only the front face
 * of a double-faced or adventure card; split cards keep both halves ("Fire // Ice" in Arena, "Fire/Ice" in MTGO).
 */
function nameFor(e: ResolvedEntry, format: ExportFormat): string {
  const full = e.card?.name ?? e.inputName;
  if (format === "moxfield" || !full.includes(" // ")) return full;
  if (e.card && FRONT_ONLY.has(e.card.layout)) return full.split(" // ")[0]!;
  return format === "mtgo" ? full.replace(" // ", "/") : full;
}

/**
 * The list as text another app imports:
 * - moxfield: commander, a blank line, then the 99 A–Z.
 * - arena: "Commander" and "Deck" sections (what Arena's Import button reads).
 * - mtgo: the 99, a blank line, then the commander (MTGO keeps the commander in the sideboard).
 * - plain: every card A–Z, commander first, one per line (front faces, like Arena).
 */
export function exportDecklist(entries: ResolvedEntry[], format: ExportFormat = "moxfield"): string {
  const line = (e: ResolvedEntry) => `${e.quantity} ${nameFor(e, format)}`;
  const cmd = entries.filter((e) => e.isCommander);
  const rest = entries.filter((e) => !e.isCommander).sort((a, b) => nameFor(a, format).localeCompare(nameFor(b, format)));
  let out: string[];
  if (format === "arena") out = [...(cmd.length ? ["Commander", ...cmd.map(line), ""] : []), "Deck", ...rest.map(line)];
  else if (format === "mtgo") out = [...rest.map(line), ...(cmd.length ? ["", ...cmd.map(line)] : [])];
  else if (format === "plain") out = [...cmd.map(line), ...rest.map(line)];
  else out = [...cmd.map(line), ...(cmd.length ? [""] : []), ...rest.map(line)];
  return out.join("\n") + "\n";
}
