import { type GameLog, type MetricId, compareMetric, METRICS, metricsForFix, perGameMetrics, summarizeMetric } from "@commander-tuner/core";
import { getDb } from "./db";
import { getDeck, updateDeck } from "./decks";
import { simGames } from "./forge";
import { recordSwap } from "./ledger";
import { DEFAULT_TUNING_MODEL } from "./models";
import { opponentPool } from "./randomTable";
import { dealTables, getSeries, startSeries } from "./series";
import { decideSwap, generateSuggestion } from "./tune";
import { saveVersion } from "./versions";

/**
 * The auto-tuner: plays a deck on a fixed test suite (the same tables and shuffles every round),
 * lets Claude pick 2-3 swaps from what the games show (respecting the deck's swap history), plays
 * the suite again, and keeps the swaps only if what they targeted improved without win rate
 * dropping; otherwise it puts the cards back. Every round is recorded in the swap history and as a
 * saved version. When the deck reaches the target it's confirmed on a fresh suite; after three
 * rounds without improvement it stops (plateau). Runs inside automatic testing's hours.
 */

export type TunePhase = "setup" | "baseline" | "trying" | "measuring" | "confirming" | "reached" | "plateau";

export interface TuneRound {
  round: number;
  swaps: Array<{ cut: string; add: string; fixes?: string }>;
  kept: boolean;
  before: number;
  after: number;
  games: number;
  note: string;
  at: string;
}

export interface AutoTune {
  enabled: boolean;
  /** Win rate to reach against the varied suite (0-1). */
  target: number;
  phase: TunePhase;
  round: number;
  /** Rounds in a row without a kept change. */
  fails: number;
  suite?: { tables: number[][]; seed: number; perTable: number };
  base?: { versionId: number; text: string; seriesIds: number[] };
  candidate?: { versionId: number; text: string; swaps: TuneRound["swaps"]; seriesId?: number };
  confirm?: { seriesId: number };
  rounds: TuneRound[];
  /** What it's doing or why it stopped, in plain words. */
  message: string;
  updatedAt: string;
}

/** Tables in the test suite (10 × 4 games). AUTOTUNE_SUITE_TABLES overrides it, for quick tests. */
const SUITE_TABLES = Math.max(2, Number(process.env.AUTOTUNE_SUITE_TABLES) || 10);
const PER_TABLE = 4;
const MAX_FAILS = 3;

export function getTune(deckId: number): AutoTune | undefined {
  const r = getDb().prepare("SELECT json FROM deck_autotune WHERE deck_id = ?").get(deckId) as { json: string } | undefined;
  return r ? (JSON.parse(r.json) as AutoTune) : undefined;
}

function save(deckId: number, t: AutoTune) {
  t.updatedAt = new Date().toISOString();
  getDb().prepare("INSERT OR REPLACE INTO deck_autotune (deck_id, json) VALUES (?, ?)").run(deckId, JSON.stringify(t));
}

export function tuningDeckIds(): number[] {
  return (getDb().prepare("SELECT deck_id, json FROM deck_autotune").all() as Array<{ deck_id: number; json: string }>)
    .filter((r) => (JSON.parse(r.json) as AutoTune).enabled)
    .map((r) => r.deck_id);
}

/** Turn auto-tuning on or off, set the target, or resume after it reached the target or plateaued. */
export function setTune(deckId: number, opts: { enabled?: boolean; target?: number; resume?: boolean }): AutoTune {
  const cur = getTune(deckId);
  const t: AutoTune = cur ?? { enabled: false, target: 0.4, phase: "setup", round: 0, fails: 0, rounds: [], message: "Waiting for the testing hours.", updatedAt: "" };
  if (opts.target !== undefined) t.target = Math.max(0.2, Math.min(0.7, opts.target));
  if (opts.enabled !== undefined) {
    t.enabled = opts.enabled;
    if (opts.enabled && !cur) t.message = "Starts in the testing hours, or now with Run now on the Simulations page.";
    if (!opts.enabled) t.message = "Off. Your deck stays as it is now.";
  }
  if (opts.resume && (t.phase === "reached" || t.phase === "plateau")) {
    t.phase = "trying";
    t.fails = 0;
    t.message = "Resumed: trying more changes.";
  }
  save(deckId, t);
  return t;
}

const runIds = (seriesIds: number[]) => seriesIds.flatMap((id) => getSeries(id)?.runs ?? []);
const gamesOf = (seriesIds: number[]): GameLog[] => runIds(seriesIds).flatMap((r) => simGames(r));
const seriesDone = (id?: number) => id === undefined || getSeries(id)?.status !== "running";
const pct = (x: number) => `${Math.round(x * 100)}%`;

/**
 * Advance one deck's tuning by one step. Returns the store night it started (so the scheduler can
 * wait for it), "busy" while its store night plays, or undefined when it did nothing.
 */
export async function tuneStep(deckId: number, log: (text: string) => void): Promise<{ seriesId: number } | "busy" | undefined> {
  const t = getTune(deckId);
  const deck = getDeck(getDb(), deckId);
  if (!t || !t.enabled || !deck || t.phase === "reached" || t.phase === "plateau") return undefined;
  const name = deck.name;
  if (!seriesDone(t.candidate?.seriesId) || !seriesDone(t.confirm?.seriesId) || (t.phase === "baseline" && !seriesDone(t.base?.seriesIds.at(-1)))) return "busy";

  // A suite cut off (the app restarted, or it was stopped) is played again, never judged on part of its games.
  const broken = (id?: number) => id !== undefined && ["failed", "cancelled"].includes(getSeries(id)?.status ?? "");
  const replay = async (tables: number[][], seed: number) =>
    startSeries(deckId, { games: tables.length * PER_TABLE, perTable: PER_TABLE, clock: 240, auto: true, tables, seed });
  if (t.suite && t.phase === "baseline" && t.base && broken(t.base.seriesIds.at(-1))) {
    const s2 = await replay(t.suite.tables, t.suite.seed);
    t.base.seriesIds = [s2.id];
    save(deckId, t);
    log(`${name}: the starting point's games were cut off; playing them again (store night #${s2.id}).`);
    return { seriesId: s2.id };
  }
  if (t.suite && t.phase === "measuring" && t.candidate && broken(t.candidate.seriesId)) {
    const s2 = await replay(t.suite.tables, t.suite.seed);
    t.candidate.seriesId = s2.id;
    save(deckId, t);
    log(`${name}: round ${t.round}'s games were cut off; playing them again (store night #${s2.id}).`);
    return { seriesId: s2.id };
  }
  if (t.phase === "confirming" && t.confirm && broken(t.confirm.seriesId)) {
    const c = getSeries(t.confirm.seriesId)!;
    const s2 = await replay(c.tables, c.seed ?? Math.floor(Math.random() * 1_000_000_000));
    t.confirm = { seriesId: s2.id };
    save(deckId, t);
    return { seriesId: s2.id };
  }

  // You changed the deck yourself: start over from your version.
  const expected = t.phase === "measuring" ? t.candidate?.text : t.base?.text;
  if (expected !== undefined && t.phase !== "setup" && deck.text !== expected) {
    Object.assign(t, { phase: "setup", base: undefined, candidate: undefined, confirm: undefined, fails: 0, message: "You changed the deck, so tuning starts over from your version." });
    save(deckId, t);
    log(`${name}: the deck was changed by hand; auto-tuning starts over from that version.`);
  }

  if (t.phase === "setup") {
    const pool = await opponentPool(deckId);
    const tables = dealTables(pool, SUITE_TABLES);
    t.suite = { tables, seed: Math.floor(Math.random() * 1_000_000_000), perTable: PER_TABLE };
    const v = saveVersion(deck, "Auto-tune: starting point");
    const s = await startSeries(deckId, { games: SUITE_TABLES * PER_TABLE, perTable: PER_TABLE, clock: 240, auto: true, tables, seed: t.suite.seed });
    t.base = { versionId: v.id, text: deck.text, seriesIds: [s.id] };
    t.phase = "baseline";
    t.message = `Measuring the starting point: ${s.games} games on the test suite.`;
    save(deckId, t);
    log(`${name}: auto-tune started; measuring the starting point (store night #${s.id}).`);
    return { seriesId: s.id };
  }

  if (t.phase === "baseline" && t.base) {
    // Already at the target: don't tinker; check it holds against fresh opponents first.
    const rate = summarizeMetric("win", perGameMetrics(gamesOf(t.base.seriesIds), 1, { label: "", commanders: [], cards: [] }).win).mean;
    if (rate >= t.target) {
      const tables = dealTables(await opponentPool(deckId), SUITE_TABLES);
      const s = await startSeries(deckId, { games: SUITE_TABLES * PER_TABLE, perTable: PER_TABLE, clock: 240, auto: true, tables, seed: Math.floor(Math.random() * 1_000_000_000) });
      t.confirm = { seriesId: s.id };
      t.phase = "confirming";
      t.message = `The starting list already won ${pct(rate)} on the test suite (target ${pct(t.target)}); confirming against fresh opponents before changing anything (${s.games} games).`;
      save(deckId, t);
      log(`${name}: starting point ${pct(rate)} is already at the target; confirming on fresh tables (store night #${s.id}).`);
      return { seriesId: s.id };
    }
    t.phase = "trying";
  }

  if (t.phase === "measuring" && t.candidate?.seriesId !== undefined && t.base) {
    const A = perGameMetrics(gamesOf(t.base.seriesIds), 1, { label: "", commanders: [], cards: [] });
    const B = perGameMetrics(gamesOf([t.candidate.seriesId]), 1, { label: "", commanders: [], cards: [] });
    const win = compareMetric("win", A.win, B.win);
    const targets = [...new Set(t.candidate.swaps.flatMap((s) => (s.fixes ? metricsForFix(s.fixes, {}) : [])))].filter((m) => m !== "win") as MetricId[];
    const tc = targets.map((m) => compareMetric(m, A[m], B[m]));
    const better = (v: string) => v === "better" || v === "leaning-better";
    const worse = (v: string) => v === "worse" || v === "leaning-worse";
    const winsA = A.win.reduce((a, x) => a + x, 0);
    const winsB = B.win.reduce((a, x) => a + x, 0);
    const keep = winsB >= winsA && !worse(win.verdict) && (better(win.verdict) || tc.some((c) => better(c.verdict)));
    const before = summarizeMetric("win", A.win).mean;
    const after = summarizeMetric("win", B.win).mean;
    const detail = tc.map((c) => `${METRICS[c.metric].label.toLowerCase()}: ${Math.round(c.before.mean * 10) / 10} → ${Math.round(c.after.mean * 10) / 10}`).join("; ");
    const note = `win rate ${pct(before)} → ${pct(after)} on the same ${B.win.length} games${detail ? `; ${detail}` : ""}`;
    for (const s of t.candidate.swaps) recordSwap(deckId, { cut: s.cut, add: s.add, source: "auto", outcome: keep ? "kept" : "undone", round: t.round, note });
    t.rounds.push({ round: t.round, swaps: t.candidate.swaps, kept: keep, before, after, games: B.win.length, note, at: new Date().toISOString() });
    if (keep) {
      t.base = { versionId: t.candidate.versionId, text: t.candidate.text, seriesIds: [t.candidate.seriesId] };
      t.fails = 0;
      log(`${name}: round ${t.round} kept (${note}).`);
    } else {
      updateDeck(getDb(), deckId, { text: t.base.text });
      t.fails++;
      log(`${name}: round ${t.round} undone (${note}).`);
    }
    t.candidate = undefined;
    if (keep && after >= t.target && t.suite) {
      const tables = dealTables(await opponentPool(deckId), SUITE_TABLES);
      const s = await startSeries(deckId, { games: SUITE_TABLES * PER_TABLE, perTable: PER_TABLE, clock: 240, auto: true, tables, seed: Math.floor(Math.random() * 1_000_000_000) });
      t.confirm = { seriesId: s.id };
      t.phase = "confirming";
      t.message = `Reached ${pct(after)} on the test suite; confirming against fresh opponents (${s.games} games).`;
      save(deckId, t);
      log(`${name}: reached the target on the suite; confirming on fresh tables (store night #${s.id}).`);
      return { seriesId: s.id };
    }
    t.phase = t.fails >= MAX_FAILS ? "plateau" : "trying";
    t.message =
      t.phase === "plateau"
        ? `Stopped: ${MAX_FAILS} rounds in a row didn't improve the deck. Best so far: ${pct(Math.max(before, keep ? after : before))} on the suite.`
        : keep
          ? `Round ${t.round} helped (${note}). Trying the next change.`
          : `Round ${t.round} didn't help and was undone (${note}). Trying something else.`;
    save(deckId, t);
    if (t.phase === "plateau") log(`${name}: auto-tune stopped at a plateau.`);
    return undefined;
  }

  if (t.phase === "confirming" && t.confirm) {
    const C = perGameMetrics(gamesOf([t.confirm.seriesId]), 1, { label: "", commanders: [], cards: [] });
    const rate = summarizeMetric("win", C.win).mean;
    t.confirm = undefined;
    if (rate >= t.target - 0.05) {
      t.phase = "reached";
      t.message = `Done: ${pct(rate)} against fresh opponents (target ${pct(t.target)}). Raise the target or press Keep tuning to continue.`;
      log(`${name}: target confirmed (${pct(rate)} on fresh tables). Auto-tune finished.`);
    } else {
      t.phase = "trying";
      t.message = `It reached the target on the test suite but only ${pct(rate)} against fresh opponents; trying more changes.`;
      log(`${name}: target didn't hold on fresh tables (${pct(rate)}); continuing.`);
    }
    save(deckId, t);
    return undefined;
  }

  if (t.phase === "trying" && t.base && t.suite) {
    t.round++;
    const evidenceRun = runIds(t.base.seriesIds).at(-1);
    t.message = `Round ${t.round}: Claude is choosing changes from ${gamesOf(t.base.seriesIds).length} games.`;
    save(deckId, t);
    const sug = await generateSuggestion(deck, () => {}, { model: DEFAULT_TUNING_MODEL, ...(evidenceRun ? { simId: evidenceRun } : {}) });
    getDb().prepare("UPDATE suggestions SET json = json_set(json, '$.auto', json('true')) WHERE id = ?").run(sug.id);
    const picks = sug.swaps.filter((s) => s.status === "ok" && !s.computed && !s.weak).slice(0, 3);
    if (!picks.length) {
      t.fails++;
      t.phase = t.fails >= MAX_FAILS ? "plateau" : "trying";
      t.message = t.phase === "plateau" ? "Stopped: Claude found no new changes worth testing that the history allows." : `Round ${t.round}: no usable change this time; will try again.`;
      save(deckId, t);
      log(`${name}: round ${t.round}: no usable swaps.`);
      return undefined;
    }
    for (const p of picks) decideSwap(deckId, sug.id, p.id, "accept");
    const now = getDeck(getDb(), deckId)!;
    const swaps = picks.map((p) => ({ cut: p.cutName!, add: p.addName!, ...(p.fixes ? { fixes: p.fixes } : {}) }));
    const v = saveVersion(now, `Auto-tune round ${t.round}: ${swaps.map((s) => `−${s.cut} +${s.add}`).join(", ")}`);
    const s = await startSeries(deckId, { games: SUITE_TABLES * PER_TABLE, perTable: PER_TABLE, clock: 240, auto: true, tables: t.suite.tables, seed: t.suite.seed });
    t.candidate = { versionId: v.id, text: now.text, swaps, seriesId: s.id };
    t.phase = "measuring";
    t.message = `Round ${t.round}: testing ${swaps.map((x) => `−${x.cut} +${x.add}`).join(", ")} on the same ${s.games} games.`;
    save(deckId, t);
    log(`${name}: round ${t.round}: trying ${swaps.map((x) => `−${x.cut} +${x.add}`).join(", ")} (store night #${s.id}).`);
    return { seriesId: s.id };
  }
  return undefined;
}
