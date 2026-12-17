import { execFile } from "node:child_process";
import { getDb, getSetting, setSetting } from "./db";
import { getDeck } from "./decks";
import { listSims, simsWithDeck } from "./forge";
import { getBenchmark, runBenchmark } from "./progress";
import { drainSeries, getSeries, startSeries } from "./series";
import { getTune, tuneStep, tuningDeckIds } from "./autotune";

/**
 * Automatic testing: decks flagged "Test this deck" get their current version tested without
 * anyone clicking. A version is "tested" once it has a store night's worth of varied games and its
 * benchmark games (for the Progress tab). It runs during the overnight hours when the Mac is on
 * power, one job at a time and only when nothing else is running, or right away with "Run now".
 * At the end of the hours it lets the tables in play finish and starts nothing new.
 */

export interface AutoTestConfig {
  /** Local time the overnight window opens and closes, "HH:MM" (it may wrap past midnight). */
  start: string;
  end: string;
  /** Only test on power (laptops): skipped on battery. */
  pluggedInOnly: boolean;
  /** Varied games (store night) each version needs. */
  storeGames: number;
  /** Benchmark games each version needs. */
  benchmarkGames: number;
  /** New table every N games in automatic store nights. */
  perTable: number;
}

const DEFAULTS: AutoTestConfig = { start: "01:00", end: "07:00", pluggedInOnly: true, storeGames: 60, benchmarkGames: 32, perTable: 8 };

export function getConfig(): AutoTestConfig {
  try {
    return { ...DEFAULTS, ...(JSON.parse(getSetting("autotest") ?? "{}") as Partial<AutoTestConfig>) };
  } catch {
    return DEFAULTS;
  }
}

export function setConfig(c: Partial<AutoTestConfig>): AutoTestConfig {
  const hhmm = (v: unknown, d: string) => (typeof v === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(v) ? v : d);
  const cur = getConfig();
  const next: AutoTestConfig = {
    start: hhmm(c.start, cur.start),
    end: hhmm(c.end, cur.end),
    pluggedInOnly: typeof c.pluggedInOnly === "boolean" ? c.pluggedInOnly : cur.pluggedInOnly,
    storeGames: c.storeGames ? Math.max(8, Math.min(200, Math.round(c.storeGames))) : cur.storeGames,
    benchmarkGames: c.benchmarkGames ? Math.max(8, Math.min(100, Math.round(c.benchmarkGames))) : cur.benchmarkGames,
    perTable: c.perTable ? Math.max(2, Math.min(16, Math.round(c.perTable))) : cur.perTable,
  };
  setSetting("autotest", JSON.stringify(next));
  return next;
}

export function isFlagged(deckId: number): boolean {
  return !!getDb().prepare("SELECT 1 FROM deck_autotest WHERE deck_id = ?").get(deckId);
}

export function setFlag(deckId: number, on: boolean) {
  if (on) getDb().prepare("INSERT OR IGNORE INTO deck_autotest (deck_id, created_at) VALUES (?, ?)").run(deckId, new Date().toISOString());
  else getDb().prepare("DELETE FROM deck_autotest WHERE deck_id = ?").run(deckId);
}

const flaggedIds = () => (getDb().prepare("SELECT deck_id FROM deck_autotest ORDER BY created_at").all() as Array<{ deck_id: number }>).map((r) => r.deck_id);

/** How much testing a deck's current version has, and what it needs next. */
export interface DeckTestStatus {
  deckId: number;
  name: string;
  version: string;
  storeGames: number;
  storeTarget: number;
  benchmarkGames: number;
  benchmarkTarget: number;
  next: "store" | "benchmark" | null;
}

export function deckStatus(deckId: number, cfg = getConfig()): DeckTestStatus | undefined {
  const deck = getDeck(getDb(), deckId);
  if (!deck) return undefined;
  const runs = simsWithDeck(deckId, 200).filter((s) => s.seat === 1 && s.seats[0]!.deckUpdatedAt === deck.updatedAt);
  const storeGames = runs.filter((s) => s.request.series).reduce((a, s) => a + s.games.length, 0);
  const b = getBenchmark(deckId);
  const benchmarkGames = b
    ? runs.filter((s) => s.request.benchmark && s.request.deckIds.slice(1).join(",") === b.opponents.join(",")).reduce((a, s) => a + s.games.length, 0)
    : 0;
  const next = storeGames < cfg.storeGames ? "store" : benchmarkGames < cfg.benchmarkGames ? "benchmark" : null;
  return { deckId, name: deck.name, version: deck.updatedAt, storeGames, storeTarget: cfg.storeGames, benchmarkGames, benchmarkTarget: cfg.benchmarkGames, next };
}

// ------------------------------------------------------------------ the scheduler

interface LogEntry {
  at: string;
  text: string;
}

interface State {
  manual: boolean;
  /** Stopped by you: no automatic testing until the current overnight hours are over. */
  paused?: boolean;
  job?: { kind: "store" | "benchmark"; id: number; deckId: number; tuning?: boolean };
  /** A tick is in progress (a Claude call can take minutes): don't start another. */
  ticking?: boolean;
  timer?: NodeJS.Timeout;
  power?: { at: number; onPower: boolean | null };
  /** Decks that couldn't be tested this round (e.g. no opponents), so they don't block the queue. */
  skipped: Map<number, string>;
}
const g = globalThis as unknown as { __ctAutoTest?: State };
const st: State = (g.__ctAutoTest ??= { manual: false, skipped: new Map() });
st.skipped ??= new Map();

export function log(text: string) {
  let entries: LogEntry[] = [];
  try {
    entries = JSON.parse(getSetting("autotest-log") ?? "[]") as LogEntry[];
  } catch {
    /* start over */
  }
  entries.unshift({ at: new Date().toISOString(), text });
  setSetting("autotest-log", JSON.stringify(entries.slice(0, 40)));
}

export function readLog(): LogEntry[] {
  try {
    return JSON.parse(getSetting("autotest-log") ?? "[]") as LogEntry[];
  } catch {
    return [];
  }
}

const minutes = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3));

/** Inside the overnight hours (which may wrap past midnight). */
export function inWindow(cfg: AutoTestConfig, now = new Date()): boolean {
  const m = now.getHours() * 60 + now.getMinutes();
  const a = minutes(cfg.start);
  const b = minutes(cfg.end);
  return a === b ? true : a < b ? m >= a && m < b : m >= a || m < b;
}

/** On power? macOS: `pmset -g batt`; elsewhere unknown (null), which counts as on power. */
async function onPower(): Promise<boolean | null> {
  if (st.power && Date.now() - st.power.at < 60_000) return st.power.onPower;
  const value = await new Promise<boolean | null>((resolve) => {
    if (process.platform !== "darwin") return resolve(null);
    execFile("pmset", ["-g", "batt"], { timeout: 5000 }, (err, out) => resolve(err ? null : /AC Power/.test(out) ? true : /Battery Power/.test(out) ? false : null));
  });
  st.power = { at: Date.now(), onPower: value };
  return value;
}

/** Something else is playing (a run or store night not started by automatic testing). */
function othersBusy(): boolean {
  const runs = listSims(undefined, 50, { goldfish: "include" }).filter((s) => s.status === "running");
  return runs.some((r) => !(st.job && ((st.job.kind === "store" && r.request.series?.id === st.job.id) || (st.job.kind === "benchmark" && r.id === st.job.id))));
}

/** Why automatic testing is or isn't working right now, in plain words. */
export async function why(cfg = getConfig()): Promise<{ active: boolean; reason: string }> {
  if (st.job) return { active: true, reason: st.manual ? "Testing now (Run now)." : "Testing (overnight hours)." };
  if (!flaggedIds().length && !tuningDeckIds().length) return { active: false, reason: "No deck is marked “Test this deck” or being auto-tuned." };
  if (st.manual) return { active: true, reason: "Run now: starting the next job." };
  if (st.paused && inWindow(cfg)) return { active: false, reason: `Stopped by you until ${cfg.end}; it resumes the next night.` };
  if (!inWindow(cfg)) return { active: false, reason: `Waiting for ${cfg.start} (runs until ${cfg.end}).` };
  if (cfg.pluggedInOnly && (await onPower()) === false) return { active: false, reason: "Waiting for the Mac to be plugged in." };
  if (othersBusy()) return { active: false, reason: "Waiting for the simulation you started to finish." };
  return { active: true, reason: "Overnight hours: testing." };
}

async function tick() {
  if (st.ticking) return;
  st.ticking = true;
  try {
    await tickInner();
  } finally {
    st.ticking = false;
  }
}

async function tickInner() {
  const cfg = getConfig();
  if (st.paused && !inWindow(cfg)) st.paused = false; // a stop lasts until the hours end
  const allowed = st.manual || (!st.paused && inWindow(cfg) && !(cfg.pluggedInOnly && (await onPower()) === false));

  // A job in progress: wait for it; past the hours, let it wind down.
  if (st.job) {
    const done =
      st.job.kind === "store"
        ? getSeries(st.job.id)?.status !== "running"
        : listSims(undefined, 50, { goldfish: "include" }).find((s) => s.id === st.job!.id)?.status !== "running";
    if (!done) {
      // Past the hours: a plain store night winds down; an auto-tune suite finishes (half a suite can't be judged).
      if (!allowed && st.job.kind === "store" && !st.job.tuning) drainSeries(st.job.id);
      return;
    }
    st.job = undefined;
  }
  if (!allowed || othersBusy()) return;

  // Auto-tuning first: each deck advances one step (measure, try swaps, keep or undo).
  for (const id of tuningDeckIds()) {
    const r = await tuneStep(id, log).catch((e: Error) => {
      log(`Auto-tune: ${getDeck(getDb(), id)?.name ?? `deck ${id}`}: ${e.message}`);
      return undefined;
    });
    if (r === "busy") return;
    if (r) {
      st.job = { kind: "store", id: r.seriesId, deckId: id, tuning: true };
      return;
    }
  }

  const tuning = new Set(tuningDeckIds());
  const cfgDecks = flaggedIds()
    .filter((id) => !tuning.has(id)) // auto-tuned decks are measured by the tuner
    .map((id) => deckStatus(id, cfg))
    .filter((d): d is DeckTestStatus => !!d && !!d.next && st.skipped.get(d.deckId) !== d.version)
    .sort((a, b) => a.storeGames + a.benchmarkGames - (b.storeGames + b.benchmarkGames));
  const next = cfgDecks[0];
  if (!next) {
    const stillTuning = tuningDeckIds().some((id) => {
      const p = getTune(id)?.phase;
      return p !== "reached" && p !== "plateau";
    });
    if (st.manual && !stillTuning) {
      st.manual = false;
      log("Every deck marked “Test this deck” is tested. Stopping.");
    }
    return;
  }
  try {
    if (next.next === "store") {
      const left = next.storeTarget - next.storeGames;
      const s = await startSeries(next.deckId, { games: Math.ceil(left / cfg.perTable) * cfg.perTable, perTable: cfg.perTable, clock: 240, auto: true });
      st.job = { kind: "store", id: s.id, deckId: next.deckId };
      log(`${next.name}: started store night #${s.id} (${s.games} games, ${s.tables.length} tables).`);
    } else {
      const sim = await runBenchmark(next.deckId, next.benchmarkTarget - next.benchmarkGames);
      st.job = { kind: "benchmark", id: sim.id, deckId: next.deckId };
      log(`${next.name}: started a benchmark run #${sim.id} (${sim.request.games} games).`);
    }
  } catch (err) {
    st.skipped.set(next.deckId, next.version);
    log(`${next.name}: skipped: ${(err as Error).message}`);
  }
}

/** Start the scheduler (once per server). */
export function startAutoTest() {
  if (st.timer) return;
  st.timer = setInterval(() => void tick().catch((e) => log(`Error: ${(e as Error).message}`)), 30_000);
  setTimeout(() => void tick().catch(() => {}), 5_000);
}

/** Work through the queue now, whatever the time, then stop. */
export function runNow() {
  st.manual = true;
  st.paused = false;
  st.skipped.clear();
  log("Run now: testing every deck marked “Test this deck”.");
  startAutoTest();
  void tick().catch(() => {});
}

/** Stop: no new jobs; the current store night finishes its tables in play. */
export function stopNow() {
  st.manual = false;
  st.paused = inWindow(getConfig());
  if (st.job?.kind === "store") drainSeries(st.job.id);
  log("Stopped by you. Tables in play finish; nothing new starts until the next overnight hours.");
}

export function currentJob() {
  return st.job;
}
