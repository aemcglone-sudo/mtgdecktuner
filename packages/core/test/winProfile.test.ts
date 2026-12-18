import { describe, expect, it } from "vitest";
import { type GameExplanation, winProfile } from "../src";

const g = (method: GameExplanation["method"], dealt = { total: 0, combat: 0, drain: 0 }, result: GameExplanation["result"] = "won") =>
  ({ game: 1, result, round: 8, method, dealt: { ...dealt, top: [] }, knockedOut: [], taken: { total: 0, combat: 0, drain: 0, bySeat: [] } }) as unknown as GameExplanation;

describe("winProfile", () => {
  it("shares wins across routes and ignores losses", () => {
    const p = winProfile([g("combat damage"), g("combat damage"), g("combo"), g("poison"), g(undefined, undefined, "lost")]);
    expect(p.wins).toBe(4);
    expect(p.share.combat).toBe(0.5);
    expect(p.share.combo).toBe(0.25);
    expect(p.share.inevitable).toBe(0.25);
  });

  it("splits mixed damage by what it dealt", () => {
    const p = winProfile([g("mixed damage", { total: 40, combat: 20, drain: 10 })]);
    expect(p.share.combat).toBeCloseTo(0.5);
    expect(p.share.burn).toBeCloseTo(0.25);
    expect(p.share.drain).toBeCloseTo(0.25);
    expect(Object.values(p.share).reduce((a, b) => a + b, 0)).toBeCloseTo(1);
  });

  it("counts wins handed to it as survived", () => {
    const p = winProfile([g("knocked each other out"), g("finished the table")]);
    expect(p.share.survived).toBe(1);
  });

  it("is all zero with no wins", () => {
    expect(winProfile([g(undefined, undefined, "lost")]).wins).toBe(0);
  });
});
