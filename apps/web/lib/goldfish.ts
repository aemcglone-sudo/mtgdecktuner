import { type GoldfishChange, type GoldfishReport, compareGoldfish, deckDiff, goldfishReport } from "@commander-tuner/core";
import { getDb } from "./db";
import { getDeck } from "./decks";
import { listSims, simGames, startSim, type SimRecord } from "./forge";

/**
 * Goldfish runs: Forge's AI plays your deck against a land-only opponent, and the game logs become a
 * turn-by-turn speed report for each version of the deck (a version = the deck as it was saved).
 */

export interface GoldfishVersion {
  /** The deck's updatedAt when these runs were played. */
  version: string;
  current: boolean;
  runs: number[];
  report: GoldfishReport;
}

export interface GoldfishSummary {
  running?: { id: number; games: number; of: number };
  current?: GoldfishVersion;
  previous?: GoldfishVersion;
  changes?: GoldfishChange[];
  /** Cards that differ between the previous tested version and this one. */
  diff?: { added: string[]; removed: string[] };
}

const done = (s: SimRecord) => s.status !== "running" && s.seatInfo && s.games.length > 0;

export function goldfishSummary(deckId: number): GoldfishSummary | undefined {
  const deck = getDeck(getDb(), deckId);
  if (!deck) return undefined;
  const runs = listSims(deckId, 100, { goldfish: "only" });
  const live = runs.find((s) => s.status === "running");
  // Runs grouped by the deck version they played, newest version first.
  const groups = new Map<string, SimRecord[]>();
  for (const s of runs.filter(done)) {
    const v = s.seats[0]!.deckUpdatedAt;
    groups.set(v, [...(groups.get(v) ?? []), s]);
  }
  const versions = [...groups].map(([version, rs]) => ({ version, rs })).sort((a, b) => Number(b.version === deck.updatedAt) - Number(a.version === deck.updatedAt) || b.rs[0]!.id - a.rs[0]!.id);
  const build = (v: { version: string; rs: SimRecord[] }): GoldfishVersion => ({
    version: v.version,
    current: v.version === deck.updatedAt,
    runs: v.rs.map((s) => s.id),
    report: goldfishReport(
      v.rs.flatMap((s) => simGames(s.id)),
      v.rs[0]!.seatInfo![0]!,
    ),
  });
  const cur = versions.find((v) => v.version === deck.updatedAt);
  const prev = versions.find((v) => v.version !== deck.updatedAt);
  const current = cur ? build(cur) : undefined;
  const previous = prev ? build(prev) : undefined;
  return {
    running: live ? { id: live.id, games: live.games.length, of: live.request.games } : undefined,
    current,
    previous,
    changes: current && previous ? compareGoldfish(previous.report, current.report) : undefined,
    diff: cur && prev ? deckDiff(prev.rs[0]!.seatInfo![0]!, cur.rs[0]!.seatInfo![0]!) : undefined,
  };
}

/** Play `games` goldfish games with the deck as it is now. */
export async function startGoldfish(deckId: number, games = 20): Promise<SimRecord> {
  if (listSims(deckId, 20, { goldfish: "only" }).some((s) => s.status === "running")) throw new Error("A goldfish run for this deck is already going.");
  return startSim({ deckIds: [deckId], games: Math.max(1, Math.min(100, games)), clock: 300, goldfish: true });
}
