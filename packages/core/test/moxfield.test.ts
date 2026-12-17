import { describe, expect, it } from "vitest";
import { moxfieldDeckId, moxfieldToDeck } from "../src";

describe("moxfield", () => {
  it("finds the deck id in a share link", () => {
    expect(moxfieldDeckId("https://moxfield.com/decks/K1JOBXUJCEK8OYPkMBiIrw")).toBe("K1JOBXUJCEK8OYPkMBiIrw");
    expect(moxfieldDeckId("  www.moxfield.com/decks/K1JOBXUJCEK8OYPkMBiIrw/primer?x=1 ")).toBe("K1JOBXUJCEK8OYPkMBiIrw");
    expect(moxfieldDeckId("https://archidekt.com/decks/123")).toBeUndefined();
    expect(moxfieldDeckId("1 Sol Ring")).toBeUndefined();
  });

  it("reads the v3 shape", () => {
    const d = moxfieldToDeck({
      name: "Shrines",
      format: "commander",
      boards: {
        commanders: { cards: { a: { quantity: 1, card: { name: "Hei Bai, Forest Guardian" } } } },
        mainboard: { cards: { b: { quantity: 28, card: { name: "Plains" } }, c: { quantity: 1, card: { name: "Sol Ring" } } } },
        companions: { cards: { d: { quantity: 1, card: { name: "Jegantha, the Wellspring" } } } },
        sideboard: { cards: {} },
        maybeboard: { cards: { e: { quantity: 2, card: { name: "Counterspell" } } } },
      },
    });
    expect(d).toEqual({
      name: "Shrines",
      format: "commander",
      commanders: ["Hei Bai, Forest Guardian"],
      main: ["28 Plains", "1 Sol Ring"],
      skipped: { companions: ["Jegantha, the Wellspring"], sideboard: 0, maybeboard: 2 },
    });
  });

  it("reads the older v2 shape", () => {
    const d = moxfieldToDeck({ name: "Old", commanders: { "Atraxa, Praetors' Voice": { quantity: 1, card: { name: "Atraxa, Praetors' Voice" } } }, mainboard: { "Sol Ring": { quantity: 1, card: { name: "Sol Ring" } } } });
    expect(d.commanders).toEqual(["Atraxa, Praetors' Voice"]);
    expect(d.main).toEqual(["1 Sol Ring"]);
  });
});
