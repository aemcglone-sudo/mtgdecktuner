import { type RunComparison, compareRuns } from "@commander-tuner/core";
import { getSim, listSims, simGames, type SimRecord } from "./forge";
import { imagesFor } from "./simReport";

export interface CompareView {
  deckId: number;
  deckName: string;
  before: { id: number; startedAt: string; games: number; seed?: number; opponents: string[]; deckVersion: string };
  after: { id: number; startedAt: string; games: number; seed?: number; opponents: string[]; deckVersion: string };
  comparison: RunComparison;
  images: Record<string, string[]>;
}

const opponentsOf = (s: SimRecord, seat: number) => s.seats.filter((_, i) => i !== seat - 1);

/**
 * Compare one deck across two runs. The deck defaults to seat 1 of the later run. "before" is the
 * earlier run.
 */
export function compareSims(aId: number, bId: number, deckId?: number): CompareView {
  let a = getSim(aId);
  let b = getSim(bId);
  if (!a || !b) throw new Error("Simulation not found.");
  if (new Date(a.startedAt) > new Date(b.startedAt)) [a, b] = [b, a];
  const id = deckId ?? b.seats[0]!.deckId;
  const sa = a.seats.findIndex((s) => s.deckId === id) + 1;
  const sb = b.seats.findIndex((s) => s.deckId === id) + 1;
  if (!sa || !sb) throw new Error("That deck didn't play in both runs.");
  if (!a.seatInfo || !b.seatInfo) throw new Error("One of the runs was made before game logs were recorded, so it can't be compared.");
  const ga = simGames(a.id);
  const gb = simGames(b.id);
  if (!ga.length || !gb.length) throw new Error("Both runs need at least one finished game.");
  const oppA = opponentsOf(a, sa).map((s) => s.deckId).join(",");
  const oppB = opponentsOf(b, sb).map((s) => s.deckId).join(",");
  const comparison = compareRuns(
    { runId: a.id, seat: sa, info: a.seatInfo[sa - 1]!, games: ga, seed: a.request.seed },
    { runId: b.id, seat: sb, info: b.seatInfo[sb - 1]!, games: gb, seed: b.request.seed },
    { sameOpponents: oppA === oppB && sa === sb },
  );
  const side = (s: SimRecord, seat: number) => ({
    id: s.id,
    startedAt: s.startedAt,
    games: s.games.length,
    seed: s.request.seed,
    opponents: opponentsOf(s, seat).map((x) => x.name),
    deckVersion: s.seats[seat - 1]!.deckUpdatedAt,
  });
  return {
    deckId: id,
    deckName: b.seats[sb - 1]!.name,
    before: side(a, sa),
    after: side(b, sb),
    comparison,
    images: imagesFor([...comparison.deckChanges.removed, ...comparison.deckChanges.added]),
  };
}

/** Other runs this deck played in that can be compared with `simId` (same-seed repeats first). */
export function comparableRuns(simId: number): Array<{ id: number; startedAt: string; games: number; sameSeed: boolean; repeatOf?: number; opponents: string[] }> {
  const s = getSim(simId);
  if (!s) return [];
  const deckId = s.seats[0]!.deckId;
  return listSims(undefined, 200)
    .filter((x) => x.id !== simId && x.seatInfo && x.games.length && x.seats.some((y) => y.deckId === deckId))
    .map((x) => ({
      id: x.id,
      startedAt: x.startedAt,
      games: x.games.length,
      sameSeed: x.request.seed !== undefined && x.request.seed === s.request.seed,
      repeatOf: x.request.repeatOf,
      opponents: x.seats.filter((y) => y.deckId !== deckId).map((y) => y.name),
    }))
    .sort((p, q) => Number(q.sameSeed) - Number(p.sameSeed) || q.id - p.id);
}
