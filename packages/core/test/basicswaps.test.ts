import { describe, expect, it } from "vitest";
import { applySwapToText, planBasicSwaps } from "../src";

describe("basic land swaps for a short splash", () => {
  const colors = [
    { color: "W" as const, allSources: 39, recommended: 15 },
    { color: "B" as const, splash: true, allSources: 10, recommended: 15, basics: 4 },
    { color: "R" as const, splash: true, allSources: 12, recommended: 8, basics: 5 },
  ];

  it("turns spare Plains into Swamps until black reaches its target or the cap", () => {
    const plans = planBasicSwaps(colors, { W: 28, U: 0, B: 4, R: 5, G: 0 }, 3);
    expect(plans).toHaveLength(3);
    expect(plans.every((p) => p.cut === "Plains" && p.add === "Swamp")).toBe(true);
    expect(plans[0]!.reason).toMatch(/B has 10 sources \(needs about 15\)/);
  });

  it("takes from a splash color with spare sources before leaving a short one short", () => {
    const plans = planBasicSwaps([{ ...colors[0]!, allSources: 16 }, colors[1]!, colors[2]!], { W: 10, U: 0, B: 4, R: 5, G: 0 }, 2);
    // White is near its own target (needs 15 + 3 spare), so red's spare Mountains pay.
    expect(plans[0]).toMatchObject({ cut: "Mountain", add: "Swamp" });
  });

  it("does nothing when every splash color has enough", () => {
    expect(planBasicSwaps([colors[0]!, { ...colors[1]!, allSources: 16 }], { W: 28, U: 0, B: 6, R: 0, G: 0 })).toEqual([]);
  });

  it("uses the deck's own basic names", () => {
    const plans = planBasicSwaps(colors, { W: 28, U: 0, B: 4, R: 5, G: 0 }, 1, { W: "Snow-Covered Plains" });
    expect(plans[0]).toMatchObject({ cut: "Snow-Covered Plains", add: "Swamp" });
  });

  it("applying a basic swap adjusts the counts instead of adding a second line", () => {
    const text = "1 Seluma, Light of Aysen\n\n28 Plains\n4 Swamp\n1 Sol Ring\n";
    const after = applySwapToText(text, "Plains", "Swamp");
    expect(after).toContain("27 Plains");
    expect(after).toContain("5 Swamp");
    expect(after.match(/Swamp/g)).toHaveLength(1);
    // Undo restores it.
    const back = applySwapToText(after, "Swamp", "Plains");
    expect(back).toContain("28 Plains");
    expect(back).toContain("4 Swamp");
  });
});
