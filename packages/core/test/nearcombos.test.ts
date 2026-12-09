import { describe, expect, it } from "vitest";
import { normalizeFound, rankNearCombos } from "../src/index";

const v = (id: string, cards: string[], popularity: number, bracketTag = "P") => ({
  id, bracketTag, popularity, manaNeeded: "", uses: cards.map((name) => ({ card: { name } })), requires: [], produces: [{ feature: { name: "Infinite card draw" } }],
});
const raw = {
  results: {
    included: [v("in", ["A", "B"], 5)],
    almostIncluded: [
      v("staple", ["Sol Ring", "Hullbreaker Horror"], 300000),
      v("plan", ["Faerie Mastermind", "Smothering Tithe", "Mirrormade"], 18000),
      v("banned", ["Faerie Mastermind", "Smothering Tithe", "Black Lotus"], 99, "B"),
    ],
  },
};

describe("near combos", () => {
  const found = normalizeFound(raw, ["Sol Ring", "Faerie Mastermind", "Smothering Tithe", "A", "B"]);
  it("reads what is missing and links to Spellbook", () => {
    const plan = found.almost.find((c) => c.id === "plan")!;
    expect(plan.missing).toEqual(["Mirrormade"]);
    expect(plan.url).toBe("https://commanderspellbook.com/combo/plan/");
    expect(found.included[0]!.cards).toEqual(["A", "B"]);
  });
  it("ranks combos that use more of the deck (and the plan's cards) above popular staple pairs, and drops banned ones", () => {
    const ranked = rankNearCombos(found.almost, ["Smothering Tithe"]);
    expect(ranked.map((c) => c.id)).toEqual(["plan", "staple"]);
  });
});
