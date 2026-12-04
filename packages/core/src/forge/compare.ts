import type { GameLog, SeatGameStats, SimSeatInfo } from "./gamelog";
import { simInsights } from "./gamelog";
import { winRateInterval } from "./forge";

/**
 * Compare a deck across two simulation runs ("before" and "after"), e.g. before and after accepting
 * swaps. When both runs used the same seed and opponents, game N of each run starts from the same
 * shuffles, so games are compared pair by pair (a sign test); otherwise win rates are compared
 * (Fisher's exact test). Every number is counted from the game logs.
 */

export interface RunSide {
  runId: number;
  seat: number;
  info: SimSeatInfo;
  games: GameLog[];
  seed?: number;
}

export type Verdict = "better" | "worse" | "leaning-better" | "leaning-worse" | "cant-tell";

export interface MetricChange {
  label: string;
  before?: number;
  after?: number;
  /** Which direction is good for the deck. */
  goodWhen: "higher" | "lower";
  change: "better" | "worse" | "same";
  unit?: string;
}

export interface PairedGame {
  game: number;
  before: { result: SeatGameStats["result"]; round?: number };
  after: { result: SeatGameStats["result"]; round?: number };
  change: "better" | "worse" | "same";
}

export interface RunComparison {
  deckChanges: { removed: string[]; added: string[] };
  paired: boolean;
  /** Why games couldn't be paired, when they weren't. */
  unpairedReason?: string;
  before: { games: number; wins: number; rate: number; low: number; high: number };
  after: { games: number; wins: number; rate: number; low: number; high: number };
  pairs?: { rows: PairedGame[]; better: number; worse: number; same: number };
  /** Two-sided p-value of the test used (sign test when paired, Fisher's exact test otherwise). */
  pValue: number;
  test: "sign test on paired games" | "Fisher's exact test on win counts";
  verdict: Verdict;
  verdictText: string;
  metrics: MetricChange[];
  findings: { fixed: string[]; appeared: string[]; remaining: string[] };
}

const logFact = (() => {
  const memo = [0];
  return (n: number) => {
    for (let i = memo.length; i <= n; i++) memo[i] = memo[i - 1]! + Math.log(i);
    return memo[n]!;
  };
})();
const choose = (n: number, k: number) => Math.exp(logFact(n) - logFact(k) - logFact(n - k));

/** Two-sided exact sign test: how likely a split at least this uneven is if the change did nothing. */
export function signTest(better: number, worse: number): number {
  const n = better + worse;
  if (!n) return 1;
  const k = Math.min(better, worse);
  let tail = 0;
  for (let i = 0; i <= k; i++) tail += choose(n, i);
  return Math.min(1, (2 * tail) / 2 ** n);
}

/** Two-sided Fisher's exact test for wins a/na vs b/nb. */
export function fisherExact(a: number, na: number, b: number, nb: number): number {
  const total = a + b;
  const n = na + nb;
  if (!na || !nb) return 1;
  const prob = (x: number) => (choose(na, x) * choose(nb, total - x)) / choose(n, total);
  const observed = prob(a);
  let p = 0;
  for (let x = Math.max(0, total - nb); x <= Math.min(na, total); x++) {
    const px = prob(x);
    if (px <= observed * (1 + 1e-9)) p += px;
  }
  return Math.min(1, p);
}

const rank = (s: SeatGameStats | undefined) => (!s ? -1 : s.result === "won" ? 1000 : s.result === "draw" ? 500 : s.eliminatedRound ?? 0);

/** Cards removed and added between two versions of a deck (Forge names). */
export function deckDiff(a: SimSeatInfo, b: SimSeatInfo) {
  const count = (info: SimSeatInfo) => {
    const m = new Map<string, number>();
    for (const n of [...info.commanders, ...info.cards.map((c) => c.name)]) m.set(n, (m.get(n) ?? 0) + 1);
    return m;
  };
  const ca = count(a);
  const cb = count(b);
  const removed: string[] = [];
  const added: string[] = [];
  for (const [n, k] of ca) for (let i = cb.get(n) ?? 0; i < k; i++) removed.push(n);
  for (const [n, k] of cb) for (let i = ca.get(n) ?? 0; i < k; i++) added.push(n);
  return { removed: removed.sort(), added: added.sort() };
}

export function compareRuns(before: RunSide, after: RunSide, opts: { sameOpponents: boolean }): RunComparison {
  const ib = simInsights(before.games, before.seat, before.info);
  const ia = simInsights(after.games, after.seat, after.info);
  const statOf = (g: GameLog, seat: number) => g.stats.find((s) => s.seat === seat);

  // Pair games only when the shuffles match: same seed, same opponents, same seat.
  let unpairedReason: string | undefined;
  if (before.seed === undefined || after.seed === undefined) unpairedReason = "one of the runs has no recorded seed";
  else if (before.seed !== after.seed) unpairedReason = "the runs used different seeds";
  else if (!opts.sameOpponents) unpairedReason = "the opponents differ";
  else if (before.seat !== after.seat) unpairedReason = "the deck sat in a different seat";
  const paired = !unpairedReason;

  let pairs: RunComparison["pairs"];
  let pValue: number;
  let direction: number;
  if (paired) {
    const byGame = new Map(after.games.map((g) => [g.game, g]));
    const rows: PairedGame[] = [];
    for (const g of before.games) {
      const h = byGame.get(g.game);
      if (!h) continue;
      const sb = statOf(g, before.seat);
      const sa = statOf(h, after.seat);
      const rb = rank(sb);
      const ra = rank(sa);
      rows.push({
        game: g.game,
        before: { result: sb?.result ?? "lost", round: sb?.eliminatedRound },
        after: { result: sa?.result ?? "lost", round: sa?.eliminatedRound },
        change: ra > rb ? "better" : ra < rb ? "worse" : "same",
      });
    }
    const better = rows.filter((r) => r.change === "better").length;
    const worse = rows.filter((r) => r.change === "worse").length;
    pairs = { rows, better, worse, same: rows.length - better - worse };
    pValue = signTest(better, worse);
    direction = better - worse;
  } else {
    pValue = fisherExact(ib.wins, ib.games, ia.wins, ia.games);
    direction = ia.winRate.rate - ib.winRate.rate;
  }

  const verdict: Verdict =
    direction === 0 || pValue >= 0.2 ? "cant-tell" : pValue < 0.05 ? (direction > 0 ? "better" : "worse") : direction > 0 ? "leaning-better" : "leaning-worse";
  const chance = `${Math.round(pValue * 100)}%`;
  const how = paired
    ? `In ${pairs!.rows.length} paired games the new version did better in ${pairs!.better}, worse in ${pairs!.worse}, and the same in ${pairs!.same}.`
    : `Wins went from ${ib.wins} of ${ib.games} to ${ia.wins} of ${ia.games}.`;
  let verdictText =
    verdict === "better"
      ? `Better. ${how} A split this uneven happens by luck only ${chance} of the time.`
      : verdict === "worse"
        ? `Worse. ${how} A split this uneven happens by luck only ${chance} of the time.`
        : verdict === "leaning-better"
          ? `Probably better, not proven. ${how} Luck alone would do this ${chance} of the time; run more games to confirm.`
          : verdict === "leaning-worse"
            ? `Possibly worse, not proven. ${how} Luck alone would do this ${chance} of the time; run more games to confirm.`
            : `Can't tell yet. ${how} Luck alone produces a split at least this uneven ${chance} of the time, so this doesn't show a real difference. ${paired ? "Repeat both with more games (16–32)." : "Use “Repeat this run” so both versions face the same shuffles, and play 16–32 games."}`;

  const changes = deckDiff(before.info, after.info);
  const unchanged = !changes.removed.length && !changes.added.length;
  if (unchanged && paired && pairs && pairs.better === 0 && pairs.worse === 0) {
    verdictText = `No change, as expected: the deck list is the same and all ${pairs.rows.length} paired games played out identically.`;
  } else if (unchanged) {
    verdictText += " The deck list is the same in both runs, so this difference is luck or timing.";
  }

  const m = (label: string, b: number | undefined, a: number | undefined, goodWhen: "higher" | "lower", unit?: string): MetricChange => {
    let change: MetricChange["change"] = "same";
    if (b !== undefined && a !== undefined) {
      const d = a - b;
      const scale = Math.max(Math.abs(b), Math.abs(a), 1);
      if (Math.abs(d) / scale >= 0.1) change = (d > 0) === (goodWhen === "higher") ? "better" : "worse";
    }
    return { label, before: b, after: a, goodWhen, change, unit };
  };
  const metrics = [
    m("Win rate", Math.round(ib.winRate.rate * 100), Math.round(ia.winRate.rate * 100), "higher", "%"),
    m("Knocked out, avg round", ib.avgEliminationRound, ia.avgEliminationRound, "higher"),
    m("Lands by round 3", ib.avgLandsRound3, ia.avgLandsRound3, "higher"),
    m("Missed land drops (rounds 1–5)", ib.avgMissedLandDrops, ia.avgMissedLandDrops, "lower"),
    m("First spell, round", ib.avgFirstSpellRound, ia.avgFirstSpellRound, "lower"),
    m("Commander casts per game", ib.avgCommanderCasts, ia.avgCommanderCasts, "lower"),
    m("Cards discarded per game", ib.avgDiscards, ia.avgDiscards, "lower"),
    m("Damage dealt per game", ib.avgDamageDealt, ia.avgDamageDealt, "higher"),
    m("Damage taken per game", ib.avgDamageTaken, ia.avgDamageTaken, "lower"),
  ];

  const problems = (fs: typeof ib.findings) => new Map(fs.filter((f) => (f.severity === "bad" || f.severity === "warn") && f.confidence !== "hint").map((f) => [f.id, f.title]));
  const pb = problems(ib.findings);
  const pa = problems(ia.findings);
  const findings = {
    fixed: [...pb].filter(([id]) => !pa.has(id)).map(([, t]) => t),
    appeared: [...pa].filter(([id]) => !pb.has(id)).map(([, t]) => t),
    remaining: [...pa].filter(([id]) => pb.has(id)).map(([, t]) => t),
  };

  const side = (i: typeof ib) => ({ games: i.games, wins: i.wins, ...winRateInterval(i.wins, i.games) });
  return {
    deckChanges: changes,
    paired,
    unpairedReason,
    before: side(ib),
    after: side(ia),
    pairs,
    pValue,
    test: paired ? "sign test on paired games" : "Fisher's exact test on win counts",
    verdict,
    verdictText,
    metrics,
    findings,
  };
}
