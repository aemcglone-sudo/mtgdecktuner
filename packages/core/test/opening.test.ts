import { describe, expect, it } from "vitest";
import { chanceToSee, judgeHand, openingHandStats, type HandCard } from "../src";

const land = (name: string, qty: number, colors: HandCard["colors"] = ["G"]): HandCard => ({ name, qty, land: true, mv: 0, roles: ["land"], colors });
const spell = (name: string, qty: number, mv: number, roles: HandCard["roles"] = [], colors: HandCard["colors"] = []): HandCard => ({ name, qty, land: false, mv, roles, colors });

const deck: HandCard[] = [
  land("Forest", 26),
  land("Island", 10, ["U"]),
  spell("Sol Ring", 1, 1, ["ramp"], []),
  spell("Llanowar Elves", 1, 1, ["ramp"], ["G"]),
  spell("Rampant Growth", 8, 2, ["ramp"], ["G"]),
  spell("Divination", 10, 3, ["draw"]),
  spell("Murder", 8, 3, ["removal"]),
  spell("Big Thing", 35, 6),
];

describe("opening hands", () => {
  it("the keep rule", () => {
    expect(judgeHand([land("F", 1), land("F", 1), land("F", 1), spell("X", 1, 5), spell("X", 1, 5), spell("X", 1, 5), spell("X", 1, 5)], 7).keep).toBe(true);
    expect(judgeHand([land("F", 1), spell("X", 1, 2), spell("X", 1, 2), spell("X", 1, 5), spell("X", 1, 5), spell("X", 1, 5), spell("X", 1, 5)], 7).keep).toBe(false);
    expect(judgeHand([land("F", 1), land("F", 1), spell("R", 1, 2, ["ramp"], ["G"]), spell("X", 1, 5), spell("X", 1, 5), spell("X", 1, 5), spell("X", 1, 5)], 7)).toMatchObject({ keep: true, why: "2 lands + cheap ramp" });
    expect(judgeHand([land("F", 1)], 5).keep).toBe(true);
  });

  it("matches the hypergeometric odds for lands in seven", () => {
    const s = openingHandStats(deck, { trials: 20000, seed: 7, commanderMv: [4], identity: ["G", "U"] });
    expect(s.library).toBe(99);
    expect(s.lands).toBe(36);
    // Exact: P(3 lands in 7 | 36 of 99) ≈ 0.296
    expect(s.landsInSeven[3]).toBeGreaterThan(0.27);
    expect(s.landsInSeven[3]).toBeLessThan(0.32);
    expect(s.landsInSeven.reduce((a, b) => a + b, 0)).toBeCloseTo(1);
    expect(s.keepSeven).toBeGreaterThan(0.6);
    expect(s.keptSize.reduce((a, b) => a + b.share, 0)).toBeCloseTo(1);
    // Being on the draw never hurts land drops.
    for (const d of s.landDrops) expect(d.draw).toBeGreaterThanOrEqual(d.play);
    const ramp = s.roles.find((r) => r.role === "ramp")!;
    expect(ramp.cards).toBe(10);
    expect(ramp.byTurn[3]!).toBeGreaterThan(ramp.byTurn[0]!);
    expect(s.colors.map((c) => c.color)).toEqual(["G", "U"]);
    expect(s.commanderOnCurve!.play).toBeGreaterThan(0.4);
    expect(s.samples).toHaveLength(8);
  });

  it("same seed, same numbers", () => {
    expect(openingHandStats(deck, { trials: 500, seed: 3 })).toEqual(openingHandStats(deck, { trials: 500, seed: 3 }));
  });

  it("chance to see a card", () => {
    expect(chanceToSee(1, 7, 99)).toBeCloseTo(7 / 99);
    expect(chanceToSee(2, 7, 99)).toBeCloseTo(1 - (97 * 96 * 95 * 94 * 93 * 92 * 91) / (99 * 98 * 97 * 96 * 95 * 94 * 93));
  });
});
