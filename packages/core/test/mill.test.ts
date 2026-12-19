import { describe, expect, it } from "vitest";
import { type AdviceCard, adviseArrange, adviseMill, cardTypes } from "../src";

const card = (name: string, typeLine: string, mv = 0, oracleText = "", roles: AdviceCard["roles"] = []): AdviceCard => ({ name, manaCost: "", mv, typeLine, oracleText, producedMana: [], roles });
const cards = new Map(
  [
    card("Muad'Dib, Prophet Foretold", "Legendary Creature — Human Noble Warrior", 3, "Delirium — As long as there are four or more card types among cards in your graveyard, you may play the top card of your library."),
    card("Forest", "Basic Land — Forest"),
    card("Island", "Basic Land — Island"),
    card("Craterhoof Behemoth", "Creature — Beast", 8, "Haste", ["wincon"]),
    card("Divination", "Sorcery", 3, "Draw two cards.", ["draw"]),
    card("Deep Analysis", "Sorcery", 4, "Target player draws two cards. Flashback—{1}{U}, Pay 3 life."),
    card("Ornithopter", "Artifact Creature — Thopter", 0, "Flying"),
    card("Big Dumb Thing", "Creature — Giant", 9, ""),
  ].map((c) => [c.name, c]),
);
const base = { library: 60, graveyardTypes: [] as string[], hand: ["Forest", "Island", "Divination"], battlefield: ["Forest", "Island", "Forest"], deck: ["Muad'Dib, Prophet Foretold"], turn: 4 };

describe("adviseMill", () => {
  it("reads Forge's core types", () => {
    expect(cardTypes("Artifact Creature — Thopter")).toEqual(["Artifact", "Creature"]);
    expect(cardTypes("Kindred Instant — Elf")).toEqual(["Instant", "Kindred"]);
  });

  it("keeps a win condition on top", () => {
    const a = adviseMill({ ...base, cards: ["Craterhoof Behemoth"], count: 1, graveyardTypes: ["Creature", "Land", "Sorcery"] }, cards);
    expect(a.mill).toBe(false);
    expect(a.reasons.some((r) => /key card/.test(r.text))).toBe(true);
  });

  it("mills a land you don't need", () => {
    const a = adviseMill({ ...base, cards: ["Forest"], count: 1, graveyardTypes: ["Land"] }, cards);
    expect(a.mill).toBe(true);
  });

  it("keeps a land when you have none", () => {
    const a = adviseMill({ ...base, hand: ["Divination"], battlefield: ["Forest", "Island"], cards: ["Forest"], count: 1, graveyardTypes: ["Land"] }, cards);
    expect(a.mill).toBe(false);
  });

  it("mills to turn on delirium", () => {
    const a = adviseMill({ ...base, cards: ["Ornithopter"], count: 1, graveyardTypes: ["Land", "Sorcery"] }, cards);
    expect(a.mill).toBe(true);
    expect(a.reasons.some((r) => /turns on delirium \(4\/4/.test(r.text))).toBe(true);
  });

  it("values flashback in the graveyard", () => {
    const a = adviseMill({ ...base, deck: [], cards: ["Deep Analysis"], count: 1, graveyardTypes: ["Sorcery"] }, cards);
    expect(a.reasons.some((r) => /flashback/.test(r.text))).toBe(true);
  });

  it("won't mill a near-empty library", () => {
    const a = adviseMill({ ...base, library: 3, cards: [], count: 1 }, cards);
    expect(a.mill).toBe(false);
  });

  it("calls a blind mill with no upside a toss-up", () => {
    const a = adviseMill({ ...base, deck: [], cards: [], count: 1 }, cards);
    expect(a.close).toBe(true);
  });

  it("leans to milling blind when chasing delirium", () => {
    expect(adviseMill({ ...base, cards: [], count: 1, graveyardTypes: ["Land"] }, cards).mill).toBe(true);
  });
});

describe("adviseArrange", () => {
  it("surveils away what isn't needed and keeps the best on top", () => {
    const a = adviseArrange({ ...base, cards: ["Big Dumb Thing", "Divination", "Craterhoof Behemoth"], away: "graveyard" }, cards);
    expect(a.top).toEqual(["Craterhoof Behemoth", "Divination"]);
    expect(a.away).toEqual(["Big Dumb Thing"]);
  });
});
