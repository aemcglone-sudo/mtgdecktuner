import { type ChangeVerdict, type GameLog, type MetricComparison, type MetricId, compareMetric, diffDecklists, perGameMetrics, winRateInterval } from "@commander-tuner/core";
import { getDb } from "./db";
import { getDeck } from "./decks";
import { simGames } from "./forge";
import { opponentPool } from "./randomTable";
import { type Series, cancelSeries, dealTables, getSeries, startSeries } from "./series";
import { getVersion } from "./versions";

/**
 * "Which version is better?": two versions of a deck (saved versions, or the current list) play
 * the same test suite: the same tables of varied opponents and the same shuffles. The deck itself
 * isn't changed: saved versions are played from their snapshots. Version A plays first, then B.
 */

export interface Side {
  /** A saved version's id, or "current" for the deck as it is now. */
  versionId: number | "current";
  label: string;
  seriesId?: number;
}

export interface VersionTest {
  id: number;
  deckId: number;
  status: "running" | "done" | "failed" | "cancelled";
  a: Side;
  b: Side;
  suite: { tables: number[][]; seed: number; perTable: number };
  startedAt: string;
  finishedAt?: string;
  error?: string;
}

const MEASURES: MetricId[] = ["win", "roundsSurvived", "damageDealt", "damageTaken", "landsRound3", "commanderCasts", "discards"];

const save = (t: VersionTest) => getDb().prepare("UPDATE version_tests SET json = ? WHERE id = ?").run(JSON.stringify(t), t.id);

export function getVersionTest(id: number): VersionTest | undefined {
  const r = getDb().prepare("SELECT id, json FROM version_tests WHERE id = ?").get(id) as { id: number; json: string } | undefined;
  return r ? { ...(JSON.parse(r.json) as VersionTest), id: r.id } : undefined;
}

export function listVersionTests(deckId: number): VersionTest[] {
  return (getDb().prepare("SELECT id FROM version_tests WHERE deck_id = ? ORDER BY id DESC LIMIT 10").all(deckId) as Array<{ id: number }>).map((r) => getVersionTest(r.id)!);
}

/** What a side plays: a saved version's snapshot, or nothing (the deck's current list). */
function playFor(deckId: number, side: Side): Series["play"] | undefined {
  if (side.versionId === "current") return undefined;
  const v = getVersion(deckId, side.versionId);
  if (!v) throw new Error("That saved version no longer exists.");
  return { versionId: v.id, label: side.label, text: v.text };
}

function labelFor(deckId: number, id: number | "current"): string {
  if (id === "current") return "current list";
  const v = getVersion(deckId, id);
  if (!v) throw new Error("That saved version no longer exists.");
  return `v${v.number}`;
}

const g = globalThis as unknown as { __ctVersionTests?: Map<number, NodeJS.Timeout> };
const timers = (g.__ctVersionTests ??= new Map());

export async function startVersionTest(deckId: number, aId: number | "current", bId: number | "current", tables = 10): Promise<VersionTest> {
  if (!getDeck(getDb(), deckId)) throw new Error("Deck not found");
  if (aId === bId) throw new Error("Pick two different versions.");
  const a: Side = { versionId: aId, label: labelFor(deckId, aId) };
  const b: Side = { versionId: bId, label: labelFor(deckId, bId) };
  const suite = { tables: dealTables(await opponentPool(deckId), Math.max(2, Math.min(25, tables))), seed: Math.floor(Math.random() * 1_000_000_000), perTable: 4 };
  const t: VersionTest = { id: 0, deckId, status: "running", a, b, suite, startedAt: new Date().toISOString() };
  const info = getDb().prepare("INSERT INTO version_tests (deck_id, json, created_at) VALUES (?, ?, ?)").run(deckId, JSON.stringify(t), t.startedAt);
  t.id = Number(info.lastInsertRowid);
  const s = await startSeries(deckId, { games: suite.tables.length * suite.perTable, perTable: suite.perTable, clock: 240, tables: suite.tables, seed: suite.seed, play: playFor(deckId, a) });
  t.a.seriesId = s.id;
  save(t);
  schedule(t.id);
  return t;
}

/** When A's games are done, start B's on the same suite; when B's are done, finish. */
function schedule(id: number) {
  let busy = false;
  const tick = async () => {
    if (busy) return;
    busy = true;
    try {
      const t = getVersionTest(id);
      if (!t || t.status !== "running") return stop(id);
      const sa = t.a.seriesId ? getSeries(t.a.seriesId) : undefined;
      if (!sa || sa.status === "running") return;
      if (sa.status !== "done") return fail(t, "Version A's games were cut off; start the test again.");
      if (!t.b.seriesId) {
        const s = await startSeries(t.deckId, { games: t.suite.tables.length * t.suite.perTable, perTable: t.suite.perTable, clock: 240, tables: t.suite.tables, seed: t.suite.seed, play: playFor(t.deckId, t.b) });
        t.b.seriesId = s.id;
        save(t);
        return;
      }
      const sb = getSeries(t.b.seriesId);
      if (!sb || sb.status === "running") return;
      if (sb.status !== "done") return fail(t, "Version B's games were cut off; start the test again.");
      t.status = "done";
      t.finishedAt = new Date().toISOString();
      save(t);
      stop(id);
    } catch (err) {
      const t = getVersionTest(id);
      if (t) fail(t, (err as Error).message);
    } finally {
      busy = false;
    }
  };
  timers.set(id, setInterval(() => void tick(), 4000));
}

function fail(t: VersionTest, error: string) {
  t.status = "failed";
  t.error = error;
  t.finishedAt = new Date().toISOString();
  save(t);
  stop(t.id);
}

function stop(id: number) {
  const x = timers.get(id);
  if (x) clearInterval(x);
  timers.delete(id);
}

export function cancelVersionTest(id: number): VersionTest | undefined {
  const t = getVersionTest(id);
  if (!t) return undefined;
  if (t.status === "running") {
    for (const sid of [t.a.seriesId, t.b.seriesId]) if (sid) cancelSeries(sid);
    t.status = "cancelled";
    t.finishedAt = new Date().toISOString();
    save(t);
  }
  stop(id);
  return t;
}

/** Resume watching tests left running (e.g. after a hot reload); ones whose games were cut off fail cleanly. */
export function resumeVersionTests() {
  const rows = getDb().prepare("SELECT id FROM version_tests ORDER BY id DESC LIMIT 20").all() as Array<{ id: number }>;
  for (const r of rows) if (getVersionTest(r.id)?.status === "running" && !timers.has(r.id)) schedule(r.id);
}

export interface VersionTestReport {
  test: VersionTest;
  played: { a: number; b: number; total: number };
  win: { a: { wins: number; games: number; rate: number; low: number; high: number }; b: { wins: number; games: number; rate: number; low: number; high: number } };
  measures: MetricComparison[];
  /** A → B: what B has that A doesn't, and the reverse. */
  changes: { removed: string[]; added: string[] };
  verdict: ChangeVerdict;
  text: string;
}

const games = (seriesId?: number): GameLog[] => (seriesId ? (getSeries(seriesId)?.runs ?? []).flatMap((r) => simGames(r)) : []);
const textOf = (deckId: number, side: Side) => (side.versionId === "current" ? getDeck(getDb(), deckId)?.text ?? "" : getVersion(deckId, side.versionId)?.text ?? "");

export function versionTestReport(id: number): VersionTestReport | undefined {
  const t = getVersionTest(id);
  if (!t) return undefined;
  const info = { label: "", commanders: [], cards: [] };
  const A = perGameMetrics(games(t.a.seriesId), 1, info);
  const B = perGameMetrics(games(t.b.seriesId), 1, info);
  const side = (xs: number[]) => {
    const wins = xs.reduce((a, x) => a + x, 0);
    return { wins, games: xs.length, ...winRateInterval(wins, xs.length) };
  };
  const measures = MEASURES.map((m) => compareMetric(m, A[m], B[m]));
  const d = diffDecklists(textOf(t.deckId, t.a), textOf(t.deckId, t.b));
  const expand = (xs: Array<{ name: string; qty: number }>) => xs.flatMap((x) => Array.from({ length: x.qty }, () => x.name)).sort();
  const win = measures[0]!;
  const others = measures.slice(1);
  const good = others.filter((c) => c.verdict === "better" || c.verdict === "leaning-better").length;
  const bad = others.filter((c) => c.verdict === "worse" || c.verdict === "leaning-worse").length;
  let verdict: ChangeVerdict = win.verdict;
  let text: string;
  const A_ = t.a.label;
  const B_ = t.b.label;
  if (t.status === "running") text = `Still playing: ${A.win.length + B.win.length} of ${2 * t.suite.tables.length * t.suite.perTable} games done.`;
  else if (t.status === "cancelled") text = "Stopped before it finished.";
  else if (t.status === "failed") text = t.error ?? "The test failed.";
  else if (win.verdict === "too-few-games") text = "Not enough games to compare: each version needs at least 8.";
  else if (win.verdict === "better") text = `${B_} is better: it won clearly more of the same games than ${A_}.`;
  else if (win.verdict === "worse") text = `${A_} is better: ${B_} won clearly fewer of the same games.`;
  else if (win.verdict === "leaning-better") text = `${B_} is probably better: it won more of the same games, though not beyond doubt.`;
  else if (win.verdict === "leaning-worse") text = `${A_} is probably better: ${B_} won fewer of the same games, though not beyond doubt.`;
  else if (good > bad) {
    verdict = "leaning-better";
    text = `No clear difference in wins, but ${B_} played better on ${good} of the measurements below.`;
  } else if (bad > good) {
    verdict = "leaning-worse";
    text = `No clear difference in wins, but ${B_} played worse on ${bad} of the measurements below.`;
  } else text = `No clear difference: on the same games, the two versions did about equally well.${t.suite.tables.length * t.suite.perTable < 80 ? " More games (80 each) could separate them." : " The cards that differ don't change much."}`;
  return {
    test: t,
    played: { a: A.win.length, b: B.win.length, total: t.suite.tables.length * t.suite.perTable },
    win: { a: side(A.win), b: side(B.win) },
    measures,
    changes: { removed: expand(d.removed), added: expand(d.added) },
    verdict,
    text,
  };
}
