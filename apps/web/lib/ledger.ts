import { getDb } from "./db";

/**
 * Every swap tried on a deck and what happened: accepted or rejected by you, or kept or undone by
 * the auto-tuner after measuring it. Tuning reads it so it doesn't flip-flop: a card that was cut
 * and stayed out isn't added back, a card that was added and stayed isn't cut, and a swap that
 * was tried and failed isn't proposed again.
 */
export interface LedgerEntry {
  cut: string;
  add: string;
  source: "you" | "auto";
  outcome: "accepted" | "rejected" | "undone" | "kept";
  /** Auto-tune round, when the auto-tuner tried it. */
  round?: number;
  /** What was measured, e.g. "win rate 25% → 30% over 40 games; commander casts 3.1 → 2.4". */
  note?: string;
  at: string;
}

export function recordSwap(deckId: number, e: Omit<LedgerEntry, "at">) {
  const entry: LedgerEntry = { ...e, at: new Date().toISOString() };
  getDb().prepare("INSERT INTO swap_ledger (deck_id, json, created_at) VALUES (?, ?, ?)").run(deckId, JSON.stringify(entry), entry.at);
}

export function ledger(deckId: number): LedgerEntry[] {
  return (getDb().prepare("SELECT json FROM swap_ledger WHERE deck_id = ? ORDER BY id").all(deckId) as Array<{ json: string }>).map((r) => JSON.parse(r.json) as LedgerEntry);
}

const key = (n: string) => n.split(" // ")[0]!.trim().toLowerCase();
const stayed = (e: LedgerEntry) => e.outcome === "accepted" || e.outcome === "kept";

/** Why this swap is blocked by the deck's history, or undefined if it's fine. */
export function blockedBy(entries: LedgerEntry[], cut: string, add: string): string | undefined {
  const c = key(cut);
  const a = key(add);
  // A card whose cut was part of two rounds that measured worse is probably pulling its weight.
  const lastStayed = entries.findLastIndex((e) => stayed(e) && (key(e.cut) === c || key(e.add) === c));
  const failedCuts = entries.slice(lastStayed + 1).filter((e) => e.source === "auto" && e.outcome === "undone" && key(e.cut) === c);
  if (failedCuts.length >= 2) return `cutting ${cut} was part of ${failedCuts.length} auto-tune rounds that played worse, so it stays`;
  // Latest word wins for each card: a later undo cancels an earlier keep.
  for (let i = entries.length - 1; i >= 0; i--) {
    const e = entries[i]!;
    const when = new Date(e.at).toLocaleDateString();
    if (key(e.cut) === c && key(e.add) === a && !stayed(e)) return `already tried on ${when} and ${e.outcome === "rejected" ? "rejected by you" : "undone"}${e.note ? ` (${e.note})` : ""}`;
    if (key(e.cut) === a) return stayed(e) ? `${add} was cut on ${when} and stayed out${e.note ? ` (${e.note})` : ""}` : undefined;
    if (key(e.add) === c) return stayed(e) ? `${cut} was added on ${when} and kept${e.note ? ` (${e.note})` : ""}` : undefined;
  }
  return undefined;
}

/** The history as prompt lines, newest last. */
export function historyLines(deckId: number, max = 40): string[] {
  const all = ledger(deckId);
  const cutTried = [...new Set(all.filter((e) => e.source === "auto" && e.outcome === "undone").map((e) => e.cut))];
  const keepIn = cutTried.filter((c) => blockedBy(all, c, "")?.startsWith("cutting "));
  return all
    .slice(-max)
    .map((e) => {
      const who = e.source === "auto" ? `auto-tune${e.round ? ` round ${e.round}` : ""}` : "you";
      const what = e.outcome === "kept" ? "kept (measured better)" : e.outcome === "undone" ? "undone" : e.outcome === "accepted" ? "accepted" : "rejected";
      return `- ${e.at.slice(0, 10)} ${who}: cut ${e.cut}, add ${e.add}: ${what}${e.note ? `. ${e.note}` : ""}`;
    })
    .concat(keepIn.length ? [`- Do not cut: ${keepIn.join(", ")} (each was cut in two or more rounds that played worse).`] : []);
}
