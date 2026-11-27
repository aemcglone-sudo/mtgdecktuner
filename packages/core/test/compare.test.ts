import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { type GameLog, type SimSeatInfo, compareRuns, fisherExact, parseGameLog, signTest } from "../src";

const fx = (f: string) => readFileSync(join(__dirname, "fixtures", f), "utf8");
const info = (label: string): SimSeatInfo => {
  const t = fx(`forge-${label}.dck`);
  const sec = (n: string) => (t.split(`[${n}]`)[1] ?? "").split(/\n\[/)[0]!.split("\n").map((l) => /^\d+ (.+)$/.exec(l.trim())?.[1]).filter((x): x is string => !!x);
  return { label, commanders: sec("Commander"), cards: sec("Main").map((name) => ({ name, mv: 2, land: false })) };
};
const seats = ["HeiBai-User", "Seluma-Built", "HeiBai-Built", "Seluma-Sample"].map(info);
const base = parseGameLog(fx("forge-game1.log"), seats)!; // seat 1 won, seat 3 decked

/** n copies of the game where `seat` won or lost. */
function games(results: Array<"won" | "lost">, seat: number): GameLog[] {
  return results.map((r, i) => ({
    ...base,
    game: i + 1,
    stats: base.stats.map((s) => (s.seat === seat ? { ...s, result: r, eliminatedRound: r === "lost" ? 6 : undefined } : s)),
  }));
}

describe("statistics", () => {
  it("sign test matches the binomial", () => {
    expect(signTest(0, 0)).toBe(1);
    expect(signTest(8, 0)).toBeCloseTo(2 / 256, 6); // 0.0078
    expect(signTest(5, 3)).toBeCloseTo(0.7266, 3);
  });
  it("Fisher's exact test on small win counts", () => {
    expect(fisherExact(1, 8, 2, 8)).toBeCloseTo(1, 5);
    expect(fisherExact(0, 10, 7, 10)).toBeLessThan(0.01);
  });
});

describe("compareRuns", () => {
  const seatA = seats[0]!;
  const seatB: SimSeatInfo = { ...seatA, cards: [...seatA.cards.slice(1), { name: "Mind Stone", mv: 2, land: false }] };

  it("pairs games with the same seed and opponents, and lists deck changes", () => {
    const before = games(["lost", "lost", "lost", "lost", "lost", "lost", "lost", "lost"], 1);
    const after = games(["won", "won", "won", "won", "won", "won", "won", "won"], 1);
    const c = compareRuns({ runId: 1, seat: 1, info: seatA, games: before, seed: 5 }, { runId: 2, seat: 1, info: seatB, games: after, seed: 5 }, { sameOpponents: true });
    expect(c.paired).toBe(true);
    expect(c.pairs).toMatchObject({ better: 8, worse: 0, same: 0 });
    expect(c.verdict).toBe("better");
    expect(c.deckChanges).toEqual({ removed: [seatA.cards[0]!.name], added: ["Mind Stone"] });
    expect(c.metrics.find((m) => m.label === "Win rate")).toMatchObject({ before: 0, after: 100, change: "better" });
  });

  it("says it can't tell from a small, mixed sample", () => {
    const before = games(["won", "lost", "lost", "lost"], 1);
    const after = games(["lost", "won", "won", "lost"], 1);
    const c = compareRuns({ runId: 1, seat: 1, info: seatA, games: before, seed: 5 }, { runId: 2, seat: 1, info: seatA, games: after, seed: 5 }, { sameOpponents: true });
    expect(c.verdict).toBe("cant-tell");
    expect(c.verdictText).toMatch(/Can't tell yet/);
  });

  it("falls back to comparing win rates when seeds differ", () => {
    const c = compareRuns(
      { runId: 1, seat: 1, info: seatA, games: games(["lost", "lost"], 1), seed: 1 },
      { runId: 2, seat: 1, info: seatA, games: games(["won", "won"], 1), seed: 2 },
      { sameOpponents: true },
    );
    expect(c.paired).toBe(false);
    expect(c.unpairedReason).toMatch(/different seeds/);
    expect(c.test).toMatch(/Fisher/);
  });
});
