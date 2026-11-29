import { type GameLog, RELIABLE_GAMES, type SeatInsights, simInsights } from "@commander-tuner/core";
import { simGames, simsWithDeck } from "./forge";

/**
 * Pool a deck's simulation runs so small runs add up: runs of the same deck version, with the same
 * table size and the deck in the same seat, count as one sample. Identical runs (same decks, seed and
 * split into workers replay the same games) count once.
 */
export interface PooledEvidence {
  /** The run you chose plus the runs pooled with it, newest first. */
  runs: Array<{ id: number; games: number; wins: number; startedAt: string }>;
  seat: number;
  seats: number;
  insights: SeatInsights;
  reliable: boolean;
  /** Games still needed for a reliable read (0 when reliable). */
  needed: number;
}

export function pooledEvidence(deckId: number, simId: number): PooledEvidence | undefined {
  const all = simsWithDeck(deckId, 200);
  const base = all.find((s) => s.id === simId);
  if (!base || !base.seatInfo) return undefined;
  const version = base.seats[base.seat - 1]!.deckUpdatedAt;
  const same = all.filter((s) => s.seat === base.seat && s.seats.length === base.seats.length && s.seats[s.seat - 1]!.deckUpdatedAt === version && s.seatInfo);
  // Keep one run per (decks, seed, workers): repeats of an unchanged table replay the same games.
  const byKey = new Map<string, (typeof same)[number]>();
  for (const s of same) {
    const key = s.request.seed === undefined ? `run-${s.id}` : `${s.request.deckIds.join(",")}|${s.request.seed}|${s.request.workers ?? 1}`;
    const cur = byKey.get(key);
    if (!cur || s.games.length > cur.games.length || (s.id === simId && s.games.length === cur.games.length)) byKey.set(key, s);
  }
  const runs = [...byKey.values()].sort((a, b) => b.id - a.id);
  const games: GameLog[] = [];
  for (const r of runs) for (const g of simGames(r.id)) games.push({ ...g, game: games.length + 1 });
  if (!games.length) return undefined;
  const insights = simInsights(games, base.seat, base.seatInfo[base.seat - 1]!);
  return {
    runs: runs.map((r) => ({ id: r.id, games: r.games.length, wins: r.wins[r.seat - 1] ?? 0, startedAt: r.startedAt })),
    seat: base.seat,
    seats: base.seats.length,
    insights,
    reliable: insights.games >= RELIABLE_GAMES,
    needed: Math.max(0, RELIABLE_GAMES - insights.games),
  };
}
