import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { type SimSeatInfo, compareMetric, metricsForFix, parseGameLog, perGameMetrics, summarizeMetric } from "../src";

const fx = (f: string) => readFileSync(join(__dirname, "fixtures", f), "utf8");
const info = (label: string): SimSeatInfo => {
  const t = fx(`forge-${label}.dck`);
  const sec = (n: string) => (t.split(`[${n}]`)[1] ?? "").split(/\n\[/)[0]!.split("\n").map((l) => /^\d+ (.+)$/.exec(l.trim())?.[1]).filter((x): x is string => !!x);
  return { label, commanders: sec("Commander"), cards: sec("Main").map((name) => ({ name, mv: 2, land: false })) };
};
const seats = ["HeiBai-User", "Seluma-Built", "HeiBai-Built", "Seluma-Sample"].map(info);
const log = parseGameLog(fx("forge-game1.log"), seats)!;

describe("per-game measurements", () => {
  it("reads one value per game from the logs", () => {
    const m = perGameMetrics([log, { ...log, game: 2 }], 1, seats[0]!);
    expect(m.win).toEqual([1, 1]);
    expect(m.roundsSurvived).toEqual([log.rounds, log.rounds]);
    expect(m.commanderCasts.length).toBe(2);
    expect(m.landsRound3[0]).toBeGreaterThan(0);
    const loser = perGameMetrics([log], 2, seats[1]!);
    expect(loser.win).toEqual([0]);
    expect(loser.roundsSurvived[0]).toBeLessThanOrEqual(log.rounds);
  });
});

describe("comparing versions", () => {
  it("says better only when the difference is beyond luck", () => {
    const before = Array.from({ length: 32 }, (_, i) => 2 + (i % 3)); // mean 2.97
    const after = Array.from({ length: 32 }, (_, i) => 1 + (i % 2)); // mean 1.5
    const c = compareMetric("commanderCasts", before, after); // lower is better
    expect(c.verdict).toBe("better");
    expect(c.p).toBeLessThan(0.05);
    const same = compareMetric("commanderCasts", before, [...before].reverse());
    expect(same.verdict).toBe("no-clear-change");
    expect(compareMetric("commanderCasts", [1, 2], [3, 4]).verdict).toBe("too-few-games");
  });
  it("uses win counts for win rate", () => {
    const w = (k: number, n: number) => Array.from({ length: n }, (_, i) => (i < k ? 1 : 0));
    expect(compareMetric("win", w(8, 32), w(9, 32)).verdict).toBe("no-clear-change");
    expect(compareMetric("win", w(4, 40), w(20, 40)).verdict).toBe("better");
    const s = summarizeMetric("win", w(8, 32));
    expect(s.mean).toBeCloseTo(0.25);
    expect(s.low).toBeLessThan(0.25);
    expect(s.high).toBeGreaterThan(0.25);
  });
  it("maps a swap's fix to the measurement that shows it", () => {
    const titles = { "commander-removed": "Commander keeps getting removed", "dies-to-combat": "Dies to creature attacks" };
    expect(metricsForFix("Commander keeps getting removed", titles)).toEqual(["commanderCasts"]);
    expect(metricsForFix("Dies to creature attacks", titles)).toContain("combatShareTaken");
    expect(metricsForFix("Lands", titles)).toContain("landsRound3");
    expect(metricsForFix("none", titles)).toEqual([]);
  });
});
