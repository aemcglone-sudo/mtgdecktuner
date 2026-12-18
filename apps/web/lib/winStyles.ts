import { type GameLog, type WinProfile, explainGames, winProfile } from "@commander-tuner/core";
import { getDb } from "./db";
import { type SimRecord, simGames } from "./forge";

/**
 * How each seat of a run won (win routes), worked out from its game logs once and saved. Reading
 * every log is slow on a big database (about 1 ms and 40 KB per game), so pages never wait for it:
 * runs not done yet are filled in the background, a few at a time, letting other requests through.
 */

type Saved = { games: number; seats: WinProfile[] };
const g = globalThis as unknown as { __ctWinStyles?: Map<number, Saved>; __ctWinStylesJob?: Promise<void> };
const mem = (g.__ctWinStyles ??= new Map());

function saved(simId: number): Saved | undefined {
  const hit = mem.get(simId);
  if (hit) return hit;
  const r = getDb().prepare("SELECT games, json FROM sim_win_styles WHERE sim_id = ?").get(simId) as { games: number; json: string } | undefined;
  if (!r) return undefined;
  const v = { games: r.games, seats: JSON.parse(r.json) as WinProfile[] };
  mem.set(simId, v);
  return v;
}

function save(s: SimRecord, seats: WinProfile[]) {
  const v = { games: s.games.length, seats };
  // A running batch keeps adding games; only finished runs are kept for good.
  if (s.status !== "running") getDb().prepare("INSERT OR REPLACE INTO sim_win_styles (sim_id, games, json) VALUES (?, ?, ?)").run(s.id, v.games, JSON.stringify(seats));
  mem.set(s.id, v);
}

/** The saved win routes for a run's seats, if they're up to date. */
export function cachedWinStyles(s: SimRecord): WinProfile[] | undefined {
  const v = saved(s.id);
  return v && v.games === s.games.length ? v.seats : undefined;
}

/** Win routes for a run's seats, working them out now if needed (pass the games when already loaded). */
export function winStylesNow(s: SimRecord, games?: GameLog[]): WinProfile[] {
  const hit = cachedWinStyles(s);
  if (hit) return hit;
  const gs = games ?? simGames(s.id);
  const seats = s.seats.map((_, i) => winProfile(gs.length ? explainGames(gs, i + 1) : []));
  save(s, seats);
  return seats;
}

/** Fill in the runs that have no saved win routes, one at a time, yielding between runs. */
export function fillWinStyles(sims: SimRecord[]): void {
  const todo = sims.filter((s) => s.games.length && !cachedWinStyles(s));
  if (!todo.length || g.__ctWinStylesJob) return;
  g.__ctWinStylesJob = (async () => {
    try {
      for (const s of todo) {
        await new Promise((r) => setTimeout(r, 5));
        try {
          winStylesNow(s);
        } catch {
          // A log that can't be read leaves that run out; the rest still count.
          save(s, s.seats.map(() => winProfile([])));
        }
      }
    } finally {
      g.__ctWinStylesJob = undefined;
    }
  })();
}
