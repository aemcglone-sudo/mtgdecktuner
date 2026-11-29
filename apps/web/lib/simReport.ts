import { type GameExplanation, type GameLog, type SeatInsights, explainGames, simInsights } from "@commander-tuner/core";
import { getDb } from "./db";
import { getDeck } from "./decks";
import { getSim, simGames, listSims, type SimRecord } from "./forge";
import { getScryfall } from "./scryfall";

export interface SimSeatView {
  seat: number;
  deckId: number;
  name: string;
  /** The deck still exists in the app. */
  exists: boolean;
  gauntlet: boolean;
  /** The deck was edited after this run. */
  changedSince: boolean;
}

export interface SimGameRow {
  game: number;
  winnerSeat: number | null;
  rounds: number;
  timedOut: boolean;
  ms: number;
  seats: Array<{ seat: number; result: "won" | "lost" | "draw"; reason?: string; eliminatedRound?: number }>;
}

export interface SimReport {
  sim: Omit<SimRecord, "seatInfo">;
  seats: SimSeatView[];
  /** False for runs made before game logs were recorded. */
  hasLogs: boolean;
  insights: SeatInsights[];
  /** Why each seat won or lost each game, by seat (index 0 = seat 1). */
  why: GameExplanation[][];
  /** Seats whose moves weren't recorded (a deck-name matching bug in older runs): their numbers are wrong. */
  unrecorded: number[];
  games: SimGameRow[];
  /** Card images for hover previews, by Forge card name. */
  images: Record<string, string[]>;
}

export function seatViews(sim: SimRecord): SimSeatView[] {
  const db = getDb();
  return sim.seats.map((s, i) => {
    const d = getDeck(db, s.deckId);
    return { seat: i + 1, deckId: s.deckId, name: s.name, exists: !!d, gauntlet: !!d?.settings.gauntlet, changedSince: !!d && d.updatedAt !== s.deckUpdatedAt };
  });
}

export function imagesFor(names: Iterable<string>): Record<string, string[]> {
  const cache = getScryfall().cache;
  const out: Record<string, string[]> = {};
  for (const n of new Set(names)) {
    try {
      const c = cache.getByName(n) as { faceImageUris?: string[]; imageUri?: string } | undefined;
      const urls = c?.faceImageUris?.length ? c.faceImageUris : c?.imageUri ? [c.imageUri] : [];
      if (urls.length) out[n] = urls;
    } catch {
      /* previews are optional */
    }
  }
  return out;
}

export function insightsFor(sim: SimRecord, games: GameLog[] = simGames(sim.id)): SeatInsights[] {
  if (!sim.seatInfo || !games.length) return [];
  return sim.seatInfo.map((info, i) => simInsights(games, i + 1, info));
}

export function simReport(id: number): SimReport | undefined {
  const sim = getSim(id);
  if (!sim) return undefined;
  const games = sim.seatInfo ? simGames(id) : [];
  const insights = insightsFor(sim, games);
  const { seatInfo, ...rest } = sim;
  const names = (seatInfo ?? []).flatMap((s) => [...s.commanders, ...s.cards.map((c) => c.name)]);
  return {
    sim: rest,
    seats: seatViews(sim),
    hasLogs: !!seatInfo,
    insights,
    unrecorded: games.length ? (seatInfo ?? []).map((_, i) => i + 1).filter((k) => !games.some((g) => g.events.some((e) => e.t === "turn" && e.seat === k))) : [],
    why: games.length ? (seatInfo ?? []).map((_, i) => explainGames(games, i + 1)) : [],
    games: games.map((g) => ({
      game: g.game,
      winnerSeat: g.winnerSeat,
      rounds: g.rounds,
      timedOut: g.timedOut,
      ms: g.ms,
      seats: g.stats.map((s) => ({ seat: s.seat, result: s.result, reason: s.reason, eliminatedRound: s.eliminatedRound })),
    })),
    images: imagesFor(names),
  };
}

export function simList(limit = 50) {
  return listSims(undefined, limit).map((s) => {
    const { seatInfo, ...rest } = s;
    return { ...rest, hasLogs: !!seatInfo, seatViews: seatViews(s) };
  });
}
