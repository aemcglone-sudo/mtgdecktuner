import {
  type GameLog,
  type MetricComparison,
  type MetricId,
  type MetricSummary,
  type SimSeatInfo,
  type WinProfile,
  compareMetric,
  deckDiff,
  diffDecklists,
  FINDING_METRICS,
  METRICS,
  metricsForFix,
  perGameMetrics,
  simInsights,
  summarizeMetric,
  combineProfiles,
} from "@commander-tuner/core";
import { getDb } from "./db";
import { getDeck } from "./decks";
import { type SimRecord, defaultWorkers, simGames, simsWithDeck, startSim } from "./forge";
import { opponentPool, pickTable } from "./randomTable";
import { allSuggestions } from "./tune";
import { winStylesNow } from "./winStyles";
import { getVersion, listVersions, saveVersion } from "./versions";
import { type PlayedSummary, playedGames, summarizePlayed } from "./playedGames";

/**
 * A deck's benchmark (a fixed table it plays after every change) and its progress across versions:
 * win rate and the measurements its swaps targeted, compared version to version.
 */

export interface Benchmark {
  opponents: number[];
  seed: number;
  workers: number;
  games: number;
  createdAt: string;
}

export function getBenchmark(deckId: number): Benchmark | undefined {
  const r = getDb().prepare("SELECT json FROM deck_benchmarks WHERE deck_id = ?").get(deckId) as { json: string } | undefined;
  return r ? (JSON.parse(r.json) as Benchmark) : undefined;
}

/** Set (or change) the benchmark table: given opponents, or three random ones near the deck's power. */
export async function setBenchmark(deckId: number, opponents?: number[], games = 32): Promise<Benchmark> {
  let opps = (opponents ?? []).filter((x) => x !== deckId).slice(0, 3);
  if (!opps.length) opps = pickTable(await opponentPool(deckId)).map((d) => d.id);
  if (!opps.length) throw new Error("No opponents near this deck's power. Add some with Random table → Fill the pool on the Simulate tab.");
  const b: Benchmark = { opponents: opps, seed: Math.floor(Math.random() * 1_000_000_000), workers: defaultWorkers(), games, createdAt: new Date().toISOString() };
  getDb().prepare("INSERT OR REPLACE INTO deck_benchmarks (deck_id, json) VALUES (?, ?)").run(deckId, JSON.stringify(b));
  return b;
}

const tableKey = (deckIds: number[]) => deckIds.slice(1).join(",");

/** Play the benchmark with the deck as it is now. Each new batch of the same version gets new shuffles, so batches add up. */
export async function runBenchmark(deckId: number, games?: number): Promise<SimRecord> {
  const deck = getDeck(getDb(), deckId);
  if (!deck) throw new Error("Deck not found");
  const b = getBenchmark(deckId) ?? (await setBenchmark(deckId));
  const batch = simsWithDeck(deckId, 200).filter(
    (s) => s.request.benchmark && s.seat === 1 && tableKey(s.request.deckIds) === b.opponents.join(",") && s.seats[0]!.deckUpdatedAt === deck.updatedAt,
  ).length;
  // Keep a snapshot of this exact list, so it can be restored from the Progress tab.
  const last = listVersions(deckId)[0];
  const version = last && last.text === deck.text ? last : saveVersion(deck, `Benchmarked ${new Date().toLocaleDateString()}`);
  return startSim({
    deckIds: [deckId, ...b.opponents],
    games: games ?? b.games,
    clock: 240,
    seed: b.seed + 1000 * batch,
    workers: b.workers,
    benchmark: { batch, versionId: version.id },
  });
}

export interface VersionPoint {
  key: string;
  label: string;
  /** When this version was first measured. */
  date: string;
  runs: number[];
  games: number;
  wins: number;
  metrics: Partial<Record<MetricId, MetricSummary>>;
  /** How its wins split across routes (combat, combo, drain…). */
  winStyle: WinProfile;
  /** Cards out and in compared with the previous version (Forge names). */
  changes?: { removed: string[]; added: string[] };
  /** What the accepted swaps said they fix. */
  fixes: string[];
  /** Measurements this version's changes target (from the previous version's problems and the swaps' fixes). */
  targets: MetricId[];
  vsPrevious?: MetricComparison[];
  vsFirst?: MetricComparison[];
  /** Saved snapshot of this list, for restoring it. */
  versionId?: number;
  current: boolean;
}

export interface Progress {
  benchmark?: Benchmark & { names: string[] };
  /** "benchmark": every version played the same table. "all-runs": no benchmark yet, so runs with different tables are grouped (not comparable). */
  source: "benchmark" | "all-runs" | "none";
  versions: VersionPoint[];
  fairShare: number;
  /** Benchmark runs on an earlier table, left out. */
  otherTableRuns: number;
  running?: { id: number; games: number; of: number };
  /** Games you played yourself with the deck (table and play tester), by version. */
  played: PlayedSummary[];
}

const front = (n: string) => n.split(" // ")[0]!.trim().toLowerCase();

export function deckProgress(deckId: number): Progress | undefined {
  const deck = getDeck(getDb(), deckId);
  if (!deck) return undefined;
  const b = getBenchmark(deckId);
  const all = simsWithDeck(deckId, 200).filter((s) => s.seat === 1 && s.seatInfo);
  const runningRun = all.find((s) => s.status === "running");
  const bench = b ? all.filter((s) => s.request.benchmark && tableKey(s.request.deckIds) === b.opponents.join(",")) : [];
  const otherTableRuns = all.filter((s) => s.request.benchmark).length - bench.length;
  const source: Progress["source"] = bench.some((s) => s.games.length) ? "benchmark" : all.some((s) => s.games.length) ? "all-runs" : "none";
  const runs = (source === "benchmark" ? bench : all).filter((s) => s.games.length > 0).sort((x, y) => x.id - y.id);

  // Group by deck version; dedupe identical replays (same decks, seed and split).
  const groups = new Map<string, { runs: typeof runs; seen: Set<string> }>();
  for (const r of runs) {
    const key = r.seats[0]!.deckUpdatedAt;
    const g = groups.get(key) ?? { runs: [], seen: new Set<string>() };
    const id = r.request.seed === undefined ? `run-${r.id}` : `${r.request.deckIds.join(",")}|${r.request.seed}|${r.request.workers ?? 1}`;
    if (!g.seen.has(id)) {
      g.seen.add(id);
      g.runs.push(r);
    }
    groups.set(key, g);
  }

  const suggestions = allSuggestions(deckId);
  const accepted = suggestions.flatMap((s) => s.swaps.filter((x) => x.decision === "accepted"));
  const raw: Array<{ key: string; info: SimSeatInfo; games: GameLog[]; runs: typeof runs; values: Record<MetricId, number[]>; titles: Record<string, string>; problems: string[]; winStyle: WinProfile }> = [];
  for (const [key, g] of groups) {
    const games: GameLog[] = [];
    const styles: WinProfile[] = [];
    for (const r of g.runs) {
      const rg = simGames(r.id);
      styles.push(winStylesNow(r, rg)[0]!);
      for (const game of rg) games.push({ ...game, game: games.length + 1 });
    }
    const info = g.runs.at(-1)!.seatInfo![0]!;
    const ins = simInsights(games, 1, info);
    const titles = Object.fromEntries(ins.findings.map((f) => [f.id, f.title]));
    const problems = ins.findings.filter((f) => (f.severity === "bad" || f.severity === "warn") && f.confidence !== "hint").map((f) => f.id);
    raw.push({ key, info, games, runs: g.runs, values: perGameMetrics(games, 1, info), titles, problems, winStyle: combineProfiles(styles) });
  }

  const versions: VersionPoint[] = raw.map((v, i) => {
    const prev = i > 0 ? raw[i - 1] : undefined;
    // Exact changes from the saved snapshots when both have one (they keep quantities, e.g. 3 → 2 Islands).
    const snap = (x: (typeof raw)[number]) => {
      const id = x.runs.at(-1)!.request.benchmark?.versionId;
      return id ? getVersion(deckId, id)?.text : undefined;
    };
    const [ta, tb] = prev ? [snap(prev), snap(v)] : [undefined, undefined];
    const changes = !prev
      ? undefined
      : ta && tb
        ? (() => {
            const d = diffDecklists(ta, tb);
            const expand = (xs: Array<{ name: string; qty: number }>) => xs.flatMap((x) => Array.from({ length: x.qty }, () => x.name)).sort();
            return { removed: expand(d.removed), added: expand(d.added) };
          })()
        : deckDiff(prev.info, v.info);
    const added = new Set((changes?.added ?? []).map(front));
    const fixes = prev ? [...new Set(accepted.filter((s) => added.has(front(s.addName ?? s.add)) && s.fixes).map((s) => s.fixes!))] : [];
    const titles = { ...(prev?.titles ?? {}), ...v.titles };
    const targets = prev
      ? [...new Set([...prev.problems.flatMap((id) => FINDING_METRICS[id] ?? []), ...fixes.flatMap((f) => metricsForFix(f, titles))])].filter((m) => m !== "win")
      : [];
    const shown: MetricId[] = ["win", "roundsSurvived", ...targets.filter((m) => m !== "roundsSurvived")];
    const first = raw[0]!;
    const firstTargets = [...new Set(raw.slice(1, i + 1).flatMap((_, j) => {
      const p = raw[j]!;
      return p.problems.flatMap((id) => FINDING_METRICS[id] ?? []);
    }))].filter((m) => m !== "win" && m !== "roundsSurvived");
    const lastRun = v.runs.at(-1)!;
    return {
      key: v.key,
      label: `v${i + 1}`,
      date: v.runs[0]!.startedAt,
      runs: v.runs.map((r) => r.id),
      games: v.games.length,
      wins: v.values.win.reduce((a, x) => a + x, 0),
      metrics: Object.fromEntries((Object.keys(METRICS) as MetricId[]).map((m) => [m, summarizeMetric(m, v.values[m])])),
      winStyle: v.winStyle,
      ...(changes ? { changes } : {}),
      fixes,
      targets,
      ...(prev ? { vsPrevious: shown.map((m) => compareMetric(m, prev.values[m], v.values[m])) } : {}),
      ...(i > 1 ? { vsFirst: (["win", "roundsSurvived", ...firstTargets] as MetricId[]).map((m) => compareMetric(m, first.values[m], v.values[m])) } : {}),
      ...(lastRun.request.benchmark?.versionId ? { versionId: lastRun.request.benchmark.versionId } : {}),
      current: v.key === deck.updatedAt,
    };
  });

  const names = b ? b.opponents.map((id) => getDeck(getDb(), id)?.name ?? `deck #${id}`) : [];
  return {
    ...(b ? { benchmark: { ...b, names } } : {}),
    source,
    versions,
    fairShare: 1 / Math.max(2, (b?.opponents.length ?? 3) + 1),
    otherTableRuns,
    played: summarizePlayed(playedGames(deckId), new Map(versions.map((v) => [v.key, v.label])), deck.updatedAt),
    ...(runningRun ? { running: { id: runningRun.id, games: runningRun.games.length, of: runningRun.request.games } } : {}),
  };
}
