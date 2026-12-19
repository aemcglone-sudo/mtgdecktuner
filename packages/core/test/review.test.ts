import { describe, expect, it } from "vitest";
import { type GameRecord, reviewGame } from "../src/advice/review";

const base: GameRecord = { won: false, turns: 6, keeps: [], plays: [], attacks: [], blocks: [], mills: [], cast: [], drawn: [], life: [] };

describe("reviewGame", () => {
  it("counts agreement and flags a missed land drop", () => {
    const r = reviewGame({
      ...base,
      keeps: [{ mulligans: 0, coach: "keep", close: false, why: "3 lands", you: "keep" }],
      plays: [
        { turn: 1, suggested: ["Mountain"], summary: "", played: ["Mountain"], landInHand: true, landPlayed: true },
        { turn: 2, suggested: ["Mountain", "Goblin Guide"], summary: "", played: ["Goblin Guide"], landInHand: true, landPlayed: false },
      ],
    });
    expect(r.total).toBe(3);
    expect(r.agreed).toBe(2);
    expect(r.landDrops.missed).toEqual([2]);
    expect(r.lessons[0]).toMatch(/missed 1 land drop/);
    expect(r.items.find((i) => i.turn === 2)?.outcome).toMatch(/Not played: Mountain/);
  });

  it("puts a missed lethal first and notes creatures lost attacking", () => {
    const r = reviewGame({
      ...base,
      attacks: [
        { turn: 4, coach: { names: ["Bear"], ids: [1], headline: "Attack with Bear", lethal: false }, you: { names: ["Bear", "Elf"], ids: [1, 2] }, died: ["Elf"] },
        { turn: 5, coach: { names: ["Bear", "Elf"], ids: [1, 3], headline: "All in", lethal: true }, you: { names: [], ids: [] }, died: [] },
      ],
    });
    expect(r.lessons[0]).toMatch(/turn 5 you had lethal/);
    expect(r.lessons.some((l) => /Elf died attacking/.test(l))).toBe(true);
    expect(r.items[0]!.outcome).toMatch(/lost Elf/);
  });

  it("checks the plan's key cards and the commander's turn", () => {
    const r = reviewGame({
      ...base,
      turns: 8,
      cast: [{ turn: 7, name: "Krenko, Mob Boss" }, { turn: 3, name: "Skullclamp" }],
      drawn: ["Skullclamp", "Goblin Bombardment"],
      plan: { title: "Goblin tribal", keyCards: ["Skullclamp", "Goblin Bombardment", "Impact Tremors"], finishers: ["Impact Tremors"], commanders: [{ name: "Krenko, Mob Boss", mv: 4 }] },
    });
    expect(r.plan?.cards.map((c) => c.status)).toEqual(["cast", "drawn", "unseen"]);
    expect(r.lessons.some((l) => /Krenko came down on turn 7/.test(l))).toBe(true);
    expect(r.lessons.some((l) => /Goblin Bombardment was in your hand/.test(l))).toBe(true);
  });
});
