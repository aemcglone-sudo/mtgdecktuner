import { type WinProfile, combineProfiles, explainGames, winProfile, winRateInterval } from "@commander-tuner/core";
import { getDb } from "./db";
import { listDecks } from "./decks";
import { type SimRecord, listSims, simGames } from "./forge";

/** One deck's record across every simulation it played (goldfish runs left out). */
export interface Ranking {
  deckId: number;
  name: string;
  commanders: string[];
  gauntlet: boolean;
  games: number;
  wins: number;
  losses: number;
  draws: number;
  /** wins / games */
  rate: number;
  /** 95% interval of the true win rate. */
  low: number;
  high: number;
  /** The win rate it would have by pure chance, given its pod sizes (1 in 4 for 4-player games). */
  fair: number;
  sims: number;
  lastAt?: string;
  /** How its wins split across routes, from the games with logs. */
  winStyle: WinProfile;
}

// A finished run's games never change, so each seat's profile is worked out once.
const g = globalThis as unknown as { __ctWinStyles?: Map<string, WinProfile[]> };
const styles = (g.__ctWinStyles ??= new Map<string, WinProfile[]>());

function seatProfiles(s: SimRecord): WinProfile[] {
  const key = `${s.id}:${s.games.length}`;
  const hit = s.status !== "running" ? styles.get(key) : undefined;
  if (hit) return hit;
  const games = simGames(s.id);
  const out = s.seats.map((_, i) => winProfile(games.length ? explainGames(games, i + 1) : []));
  if (s.status !== "running") styles.set(key, out);
  return out;
}

/** Games needed before a deck is ranked; fewer and its win rate is mostly luck. */
export const MIN_GAMES = 10;

export function rankings(): Ranking[] {
  const decks = new Map(listDecks(getDb()).map((d) => [d.id, d]));
  const acc = new Map<number, { games: number; wins: number; draws: number; fairSum: number; sims: number; lastAt?: string; styles: WinProfile[] }>();
  for (const s of listSims(undefined, 100_000)) {
    const n = s.games.length;
    if (!n) continue;
    // Draws count per game, so share them across seats only once per game.
    const draws = Math.min(s.draws ?? 0, n);
    const profiles = seatProfiles(s);
    s.seats.forEach((seat, i) => {
      if (!decks.has(seat.deckId)) return;
      const a = acc.get(seat.deckId) ?? { games: 0, wins: 0, draws: 0, fairSum: 0, sims: 0, styles: [] };
      a.games += n;
      a.wins += Math.min(s.wins[i] ?? 0, n);
      a.draws += draws;
      a.fairSum += n / s.seats.length;
      a.sims += 1;
      a.styles.push(profiles[i]!);
      if (!a.lastAt || s.startedAt > a.lastAt) a.lastAt = s.startedAt;
      acc.set(seat.deckId, a);
    });
  }
  const out: Ranking[] = [];
  for (const [id, a] of acc) {
    const d = decks.get(id)!;
    const ci = winRateInterval(a.wins, a.games);
    out.push({
      deckId: id,
      name: d.name,
      commanders: d.commanders ?? [],
      gauntlet: !!d.gauntlet,
      games: a.games,
      wins: a.wins,
      draws: a.draws,
      losses: Math.max(0, a.games - a.wins - a.draws),
      rate: ci.rate,
      low: ci.low,
      high: ci.high,
      fair: a.games ? a.fairSum / a.games : 0,
      sims: a.sims,
      winStyle: combineProfiles(a.styles),
      ...(a.lastAt ? { lastAt: a.lastAt } : {}),
    });
  }
  return out.sort((x, y) => y.rate - x.rate || y.games - x.games);
}
