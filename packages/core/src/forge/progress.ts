import type { GameLog, SimSeatInfo } from "./gamelog";
import { fisherExact } from "./compare";
import { winRateInterval } from "./forge";

/**
 * Measuring whether a deck got better between versions. Win rate needs hundreds of games to show a
 * small change, so each problem a swap targets also gets a direct per-game measurement (commander
 * casts, lands by round 3, combat damage taken…) that moves with much less luck. Every number is
 * counted from the game logs.
 */

export type MetricId =
  | "win"
  | "roundsSurvived"
  | "landsRound3"
  | "missedLandDrops"
  | "firstSpellRound"
  | "commanderFirstCast"
  | "commanderCasts"
  | "discards"
  | "damageDealt"
  | "damageTaken"
  | "combatShareTaken"
  | "permanentsLost";

export interface MetricDef {
  label: string;
  goodWhen: "higher" | "lower";
  /** How a value reads, e.g. "2.4 per game". */
  unit: "%" | "round" | "per game" | "lands";
}

export const METRICS: Record<MetricId, MetricDef> = {
  win: { label: "Win rate", goodWhen: "higher", unit: "%" },
  roundsSurvived: { label: "Rounds survived", goodWhen: "higher", unit: "round" },
  landsRound3: { label: "Lands by round 3", goodWhen: "higher", unit: "lands" },
  missedLandDrops: { label: "Missed land drops (rounds 1–5)", goodWhen: "lower", unit: "per game" },
  firstSpellRound: { label: "First spell, round", goodWhen: "lower", unit: "round" },
  commanderFirstCast: { label: "Commander first cast, round", goodWhen: "lower", unit: "round" },
  commanderCasts: { label: "Commander casts per game", goodWhen: "lower", unit: "per game" },
  discards: { label: "Cards discarded per game", goodWhen: "lower", unit: "per game" },
  damageDealt: { label: "Damage dealt per game", goodWhen: "higher", unit: "per game" },
  damageTaken: { label: "Damage taken per game", goodWhen: "lower", unit: "per game" },
  combatShareTaken: { label: "Share of damage taken from attacks", goodWhen: "lower", unit: "%" },
  permanentsLost: { label: "Permanents lost per game", goodWhen: "lower", unit: "per game" },
};

/** Which measurement shows whether each simulation finding (by id) got better. */
export const FINDING_METRICS: Record<string, MetricId[]> = {
  losing: ["win"],
  "missed-lands": ["landsRound3", "missedLandDrops"],
  "slow-start": ["firstSpellRound"],
  "no-commander": ["commanderFirstCast"],
  "late-commander": ["commanderFirstCast"],
  "commander-removed": ["commanderCasts"],
  flood: ["discards"],
  "stuck-cards": ["discards"],
  "dies-to-combat": ["combatShareTaken", "damageTaken"],
  "dies-early": ["roundsSurvived"],
  "board-lost": ["permanentsLost"],
};

/** Which measurement shows a deck-check fix, by words in the check's name. */
const CHECK_METRICS: Array<[RegExp, MetricId[]]> = [
  [/\blands?\b/i, ["landsRound3", "missedLandDrops"]],
  [/\bramp\b|mana value|curve/i, ["firstSpellRound", "commanderFirstCast"]],
  [/card draw|\bdraw\b/i, ["discards"]],
  [/removal|interaction|wipe/i, ["damageTaken"]],
  [/protection/i, ["commanderCasts", "permanentsLost"]],
];

/** The measurements a swap's "fixes" text points at: a finding title (from `titles`, id → title) or a deck check. */
export function metricsForFix(fix: string, titles: Record<string, string>): MetricId[] {
  const f = fix.trim().toLowerCase();
  if (!f || f === "none") return [];
  for (const [id, title] of Object.entries(titles)) if (title.toLowerCase() === f || f.includes(title.toLowerCase())) return FINDING_METRICS[id] ?? [];
  for (const [re, ids] of CHECK_METRICS) if (re.test(f)) return ids;
  return [];
}

/** Each measurement for one seat, one value per game (games where it doesn't apply are left out). */
export function perGameMetrics(games: GameLog[], seat: number, info: SimSeatInfo): Record<MetricId, number[]> {
  const out = Object.fromEntries((Object.keys(METRICS) as MetricId[]).map((k) => [k, [] as number[]])) as Record<MetricId, number[]>;
  const commanders = new Set(info.commanders);
  for (const g of games) {
    const me = g.stats.find((s) => s.seat === seat);
    if (!me) continue;
    out.win.push(g.winnerSeat === seat ? 1 : 0);
    out.roundsSurvived.push(me.result === "lost" ? (me.eliminatedRound ?? g.rounds) : g.rounds);
    if (me.landsByRound.length >= 3) out.landsRound3.push(me.landsByRound[2]!);
    out.missedLandDrops.push(me.missedLandDrops);
    const spells = me.casts.filter((c) => !commanders.has(c.card)).map((c) => c.round);
    if (spells.length) out.firstSpellRound.push(Math.min(...spells));
    if (me.commanderCasts.length) out.commanderFirstCast.push(me.commanderCasts[0]!);
    out.commanderCasts.push(me.commanderCasts.length);
    out.discards.push(me.discards.length);
    out.damageDealt.push(me.damageDealt);
    out.damageTaken.push(me.damageTaken);
    if (me.damageTaken > 0) out.combatShareTaken.push(me.combatDamageTaken / me.damageTaken);
    out.permanentsLost.push(me.permanentsLost);
  }
  return out;
}

export interface MetricSummary {
  n: number;
  mean: number;
  /** Likely range for the true mean (95%). */
  low: number;
  high: number;
}

export function summarizeMetric(id: MetricId, xs: number[]): MetricSummary {
  const n = xs.length;
  if (!n) return { n: 0, mean: 0, low: 0, high: 0 };
  if (id === "win") {
    const w = winRateInterval(xs.reduce((a, b) => a + b, 0), n);
    return { n, mean: w.rate, low: w.low, high: w.high };
  }
  const mean = xs.reduce((a, b) => a + b, 0) / n;
  const sd = n > 1 ? Math.sqrt(xs.reduce((a, b) => a + (b - mean) ** 2, 0) / (n - 1)) : 0;
  const half = n > 1 ? (1.96 * sd) / Math.sqrt(n) : 0;
  return { n, mean, low: mean - half, high: mean + half };
}

/** Standard normal CDF (Abramowitz–Stegun 7.1.26). */
function phi(z: number): number {
  const t = 1 / (1 + 0.3275911 * Math.abs(z) / Math.SQRT2);
  const y = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-(z * z) / 2);
  return z >= 0 ? (1 + y) / 2 : (1 - y) / 2;
}

export type ChangeVerdict = "better" | "leaning-better" | "no-clear-change" | "leaning-worse" | "worse" | "too-few-games";

export interface MetricComparison {
  metric: MetricId;
  before: MetricSummary;
  after: MetricSummary;
  /** Two-sided p-value: how often luck alone gives a difference at least this big. */
  p: number;
  verdict: ChangeVerdict;
}

/** Minimum games per side before a comparison says anything. */
export const MIN_COMPARE_GAMES = 8;

/** Compare one measurement between two versions: Fisher's exact test for wins, Welch's z-test for the rest. */
export function compareMetric(id: MetricId, before: number[], after: number[]): MetricComparison {
  const b = summarizeMetric(id, before);
  const a = summarizeMetric(id, after);
  let p = 1;
  if (b.n && a.n) {
    if (id === "win") p = fisherExact(before.reduce((x, y) => x + y, 0), b.n, after.reduce((x, y) => x + y, 0), a.n);
    else {
      const v = (xs: number[], m: number) => (xs.length > 1 ? xs.reduce((s, x) => s + (x - m) ** 2, 0) / (xs.length - 1) : 0);
      const se = Math.sqrt(v(before, b.mean) / b.n + v(after, a.mean) / a.n);
      p = se > 0 ? 2 * (1 - phi(Math.abs(a.mean - b.mean) / se)) : a.mean === b.mean ? 1 : 0;
    }
  }
  const improved = METRICS[id].goodWhen === "higher" ? a.mean > b.mean : a.mean < b.mean;
  const verdict: ChangeVerdict =
    b.n < MIN_COMPARE_GAMES || a.n < MIN_COMPARE_GAMES ? "too-few-games" : p < 0.05 ? (improved ? "better" : "worse") : p < 0.2 ? (improved ? "leaning-better" : "leaning-worse") : "no-clear-change";
  return { metric: id, before: b, after: a, p, verdict };
}
