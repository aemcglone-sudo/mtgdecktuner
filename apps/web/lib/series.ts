import { type GameExplanation, explainGames, winRateInterval } from "@commander-tuner/core";
import { getDb } from "./db";
import { getDeck } from "./decks";
import { type SimRecord, cancelSim, defaultWorkers, getSim, simGames, startSim } from "./forge";
import { type PoolDeck, opponentPool } from "./randomTable";

/**
 * A store night: the deck plays a new random table every few games, so it's tested against many
 * different decks instead of the same three. Each table is its own small run (deck in seat 1,
 * one Forge copy); several tables play at once. Runs of the same deck version pool for tuning.
 */

export interface Series {
  id: number;
  deckId: number;
  status: "running" | "done" | "cancelled" | "failed";
  games: number;
  perTable: number;
  clock: number;
  /** Opponent deck ids for each table, in order. */
  tables: number[][];
  /** Run id of each table that has started (index = table). */
  runs: number[];
  startedAt: string;
  finishedAt?: string;
  error?: string;
  /** Started by automatic testing or tuning. */
  auto?: boolean;
  /** Fixed shuffles: table k plays with seed + 1000·k (a test suite replays the same games). */
  seed?: number;
  /** A saved version played in seat 1 instead of the current list (version tests). */
  play?: { versionId: number; label: string; text: string };
  /** Finish the tables in play, start no new ones (automatic testing at the end of its hours). */
  drain?: boolean;
}

const save = (s: Series) => getDb().prepare("UPDATE sim_series SET json = ? WHERE id = ?").run(JSON.stringify(s), s.id);
const g = globalThis as unknown as { __ctSeries?: Map<number, NodeJS.Timeout> };
const timers = (g.__ctSeries ??= new Map());

export function getSeries(id: number): Series | undefined {
  const r = getDb().prepare("SELECT id, json FROM sim_series WHERE id = ?").get(id) as { id: number; json: string } | undefined;
  if (!r) return undefined;
  const s = { ...(JSON.parse(r.json) as Series), id: r.id };
  // A running night whose scheduler is gone (the app restarted) can't continue.
  if (s.status === "running" && !timers.has(s.id)) {
    s.status = "failed";
    s.error = "Interrupted: the app restarted during this store night. Tables that finished are kept.";
    s.finishedAt = new Date().toISOString();
    save(s);
  }
  return s;
}

export function listSeries(deckId: number, limit = 10): Series[] {
  const rows = getDb().prepare("SELECT id FROM sim_series WHERE deck_id = ? ORDER BY id DESC LIMIT ?").all(deckId, limit) as Array<{ id: number }>;
  return rows.map((r) => getSeries(r.id)!).filter(Boolean);
}

function shuffle<T>(xs: T[]): T[] {
  const a = [...xs];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  return a;
}

/**
 * Deal tables of three: go through the pool in random order before any deck repeats, never two
 * decks with the same commander at one table. Same-power decks only when there are enough of them.
 */
export function dealTables(pool: { same: PoolDeck[]; near: PoolDeck[] }, count: number): number[][] {
  const decks = pool.same.length >= 6 ? pool.same : [...pool.same, ...pool.near];
  if (decks.length < 3) throw new Error(`Only ${decks.length} opponent${decks.length === 1 ? "" : "s"} near this deck's power. Add more with Random table → Fill the pool.`);
  const tables: number[][] = [];
  let queue: PoolDeck[] = [];
  for (let t = 0; t < count; t++) {
    const table: PoolDeck[] = [];
    let guard = 0;
    while (table.length < 3 && guard++ < 200) {
      if (!queue.length) queue = shuffle(decks);
      const i = queue.findIndex((d) => !table.some((x) => x.id === d.id || x.commanders.join("+") === d.commanders.join("+")));
      if (i < 0) {
        queue = [...queue, ...shuffle(decks)];
        continue;
      }
      table.push(queue.splice(i, 1)[0]!);
    }
    tables.push(table.map((d) => d.id));
  }
  return tables;
}

export async function startSeries(
  deckId: number,
  opts: { games: number; perTable: number; clock: number; auto?: boolean; tables?: number[][]; seed?: number; play?: Series["play"] },
): Promise<Series> {
  if (!getDeck(getDb(), deckId)) throw new Error("Deck not found");
  const perTable = Math.max(1, Math.min(16, Math.round(opts.perTable)));
  const count = opts.tables?.length ?? Math.max(1, Math.ceil(opts.games / perTable));
  const tables = opts.tables ?? dealTables(await opponentPool(deckId), count);
  const s: Series = { id: 0, deckId, status: "running", games: count * perTable, perTable, clock: opts.clock, tables, runs: [], startedAt: new Date().toISOString(), ...(opts.auto ? { auto: true } : {}), ...(opts.seed !== undefined ? { seed: opts.seed } : {}), ...(opts.play ? { play: opts.play } : {}) };
  const info = getDb().prepare("INSERT INTO sim_series (deck_id, json, created_at) VALUES (?, ?, ?)").run(deckId, JSON.stringify(s), s.startedAt);
  s.id = Number(info.lastInsertRowid);
  save(s);
  schedule(s.id);
  return s;
}

/** Keep up to `defaultWorkers()` tables playing at once until every table has played. */
function schedule(id: number) {
  let launching = false;
  const tick = async () => {
    if (launching) return;
    const s = getSeries(id);
    if (!s || s.status !== "running") return stop(id);
    const runs = s.runs.map((r) => getSim(r));
    const active = runs.filter((r) => r?.status === "running").length;
    if ((s.runs.length >= s.tables.length || s.drain) && active === 0) {
      s.status = runs.some((r) => r && r.games.length) ? "done" : "failed";
      if (s.status === "failed") s.error = "No table finished a game. See the table reports for Forge's errors.";
      s.finishedAt = new Date().toISOString();
      save(s);
      return stop(id);
    }
    const free = Math.max(1, defaultWorkers()) - active;
    if (free <= 0 || s.runs.length >= s.tables.length || s.drain) return;
    launching = true;
    try {
      for (let k = 0; k < free && s.runs.length < s.tables.length; k++) {
        const t = s.runs.length;
        const sim = await startSim({
          deckIds: [s.deckId, ...s.tables[t]!],
          games: s.perTable,
          clock: s.clock,
          workers: 1,
          series: { id: s.id, table: t + 1 },
          ...(s.seed !== undefined ? { seed: s.seed + 1000 * t } : {}),
          ...(s.play ? { play: s.play } : {}),
        });
        s.runs.push(sim.id);
        save(s);
      }
    } catch (err) {
      s.status = "failed";
      s.error = (err as Error).message;
      s.finishedAt = new Date().toISOString();
      save(s);
      stop(id);
    } finally {
      launching = false;
    }
  };
  timers.set(id, setInterval(() => void tick(), 3000));
  void tick();
}

function stop(id: number) {
  const t = timers.get(id);
  if (t) clearInterval(t);
  timers.delete(id);
}

/** Let the tables in play finish, but start no new ones. */
export function drainSeries(id: number) {
  const s = getSeries(id);
  if (s && s.status === "running" && !s.drain) {
    s.drain = true;
    save(s);
  }
}

export function cancelSeries(id: number): Series | undefined {
  const s = getSeries(id);
  if (!s) return undefined;
  for (const r of s.runs) if (getSim(r)?.status === "running") cancelSim(r);
  if (s.status === "running") {
    s.status = "cancelled";
    s.finishedAt = new Date().toISOString();
    save(s);
  }
  stop(id);
  return s;
}

export interface SeriesReport {
  series: Series;
  deckName: string;
  played: number;
  wins: number;
  rate: number;
  low: number;
  high: number;
  /** Each opponent deck faced: games against it, your wins in those games, its wins. */
  byOpponent: Array<{ deckId: number; name: string; games: number; yourWins: number; theirWins: number }>;
  /** Per table: run, opponents, games, wins. */
  tables: Array<{
    table: number;
    runId?: number;
    status: SimRecord["status"] | "waiting";
    opponents: string[];
    games: number;
    wins: number;
    /** While playing: the game in progress (0 = Forge still starting) and since when. */
    live?: { game: number; startedAt: string };
  }>;
  /** Why it won or lost each game, with each game's seat names. */
  why: Array<GameExplanation & { runId: number; runGame: number; names: Record<number, string> }>;
}

export function seriesReport(id: number): SeriesReport | undefined {
  const s = getSeries(id);
  if (!s) return undefined;
  const deck = getDeck(getDb(), s.deckId);
  const name = (deckId: number) => getDeck(getDb(), deckId)?.name ?? `deck #${deckId}`;
  const opp = new Map<number, { games: number; yourWins: number; theirWins: number }>();
  const why: SeriesReport["why"] = [];
  let played = 0;
  let wins = 0;
  const tables: SeriesReport["tables"] = s.tables.map((t, i) => {
    const run = s.runs[i] !== undefined ? getSim(s.runs[i]!) : undefined;
    const games = run ? simGames(run.id) : [];
    const myWins = games.filter((g) => g.winnerSeat === 1).length;
    played += games.length;
    wins += myWins;
    if (run) {
      const names: Record<number, string> = Object.fromEntries(run.seats.map((x, k) => [k + 1, x.name]));
      for (const e of explainGames(games, 1)) why.push({ ...e, game: why.length + 1, runGame: e.game, runId: run.id, names });
      run.request.deckIds.slice(1).forEach((oid, k) => {
        const cur = opp.get(oid) ?? { games: 0, yourWins: 0, theirWins: 0 };
        cur.games += games.length;
        cur.yourWins += myWins;
        cur.theirWins += games.filter((g) => g.winnerSeat === k + 2).length;
        opp.set(oid, cur);
      });
    }
    return {
      table: i + 1,
      runId: run?.id,
      status: run?.status ?? "waiting",
      opponents: t.map(name),
      games: games.length,
      wins: myWins,
      ...(run?.status === "running" && run.live ? { live: { game: run.live.game, startedAt: run.live.startedAt } } : {}),
    };
  });
  const w = winRateInterval(wins, played);
  return {
    series: s,
    deckName: deck?.name ?? `deck #${s.deckId}`,
    played,
    wins,
    ...w,
    byOpponent: [...opp].map(([deckId, v]) => ({ deckId, name: name(deckId), ...v })).sort((a, b) => b.theirWins - a.theirWins || b.games - a.games),
    tables,
    why,
  };
}
