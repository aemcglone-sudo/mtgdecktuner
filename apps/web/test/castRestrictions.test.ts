import { describe, expect, it } from "vitest";
import { castRestriction } from "../lib/castRestrictions";

const ctx = (table: Array<{ name: string; mine: boolean }>, more: Partial<Parameters<typeof castRestriction>[1]> = {}) => ({ table, myTurn: true, sorcerySpeed: true, fromHand: true, ...more });
const bear = { name: "Grizzly Bears", cmc: 2, typeLine: "Creature — Bear" };
const bolt = { name: "Lightning Bolt", cmc: 1, typeLine: "Instant" };

describe("castRestriction", () => {
  it("names an opponent's Void Winnower for an even spell, not an odd one", () => {
    expect(castRestriction(bear, ctx([{ name: "Void Winnower", mine: false }]))?.short).toBe("Void Winnower");
    expect(castRestriction(bolt, ctx([{ name: "Void Winnower", mine: false }]))).toBeUndefined();
  });
  it("ignores your own Void Winnower (it only stops opponents)", () => {
    expect(castRestriction(bear, ctx([{ name: "Void Winnower", mine: true }]))).toBeUndefined();
  });
  it("Rule of Law applies to everyone, yours too", () => {
    expect(castRestriction(bolt, ctx([{ name: "Rule of Law", mine: true }]))?.why).toMatch(/only one spell/);
  });
  it("Drannith Magistrate stops casting from the command zone", () => {
    expect(castRestriction(bear, ctx([{ name: "Drannith Magistrate", mine: false }], { fromHand: false }))?.short).toBe("Drannith Magistrate");
    expect(castRestriction(bear, ctx([{ name: "Drannith Magistrate", mine: false }]))).toBeUndefined();
  });
  it("Teferi stops instants outside your main phase, and shortens the label", () => {
    const r = castRestriction(bolt, ctx([{ name: "Teferi, Time Raveler", mine: false }], { sorcerySpeed: false, myTurn: false }));
    expect(r?.short).toBe("Teferi");
    expect(castRestriction(bolt, ctx([{ name: "Teferi, Time Raveler", mine: false }]))).toBeUndefined();
  });
  it("finds nothing on an empty table", () => {
    expect(castRestriction(bear, ctx([]))).toBeUndefined();
  });
});
