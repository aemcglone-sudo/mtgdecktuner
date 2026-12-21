import { describe, expect, it } from "vitest";
import { type AdviceCard, adviseSylvan, adviseSylvanDraw } from "../src";

const C = (name: string, mv: number, typeLine: string, extra: Partial<AdviceCard> = {}): AdviceCard => ({ name, manaCost: "", mv, typeLine, oracleText: "", producedMana: [], roles: [], ...extra });
const cards = new Map(
  [
    C("Forest", 0, "Basic Land — Forest", { producedMana: ["G"], roles: ["land"] }),
    C("Island", 0, "Basic Land — Island", { producedMana: ["U"], roles: ["land"] }),
    C("Swords to Plowshares", 1, "Instant", { roles: ["removal"] }),
    C("Craterhoof Behemoth", 8, "Creature — Beast", { roles: ["wincon"] }),
    C("Grizzly Bears", 2, "Creature — Bear"),
    C("Ten Drop", 10, "Creature — Giant"),
  ].map((c) => [c.name, c]),
);
const base = { library: 80, graveyardTypes: [], battlefield: ["Forest", "Forest", "Island", "Forest"], deck: [], turn: 5, threat: 0 };

describe("Sylvan Library", () => {
  it("always draws the extra two unless the library is nearly empty", () => {
    expect(adviseSylvanDraw({ library: 60, life: 40 }).draw).toBe(true);
    expect(adviseSylvanDraw({ library: 3, life: 40 }).draw).toBe(false);
  });
  it("keeps the best card free, pays for a good one at high life, puts back the weak one", () => {
    const a = adviseSylvan({ ...base, life: 40, hand: ["Island", "Forest", "Swords to Plowshares", "Craterhoof Behemoth", "Ten Drop"], drawn: ["Swords to Plowshares", "Craterhoof Behemoth", "Ten Drop"] }, cards);
    expect(a.keep).toBe("Craterhoof Behemoth");
    expect(a.choose.sort()).toEqual(["Swords to Plowshares", "Ten Drop"]);
    expect(a.pay).toEqual(["Swords to Plowshares"]);
    expect(a.back).toEqual(["Ten Drop"]);
  });
  it("puts both back at low life, the better one last (on top)", () => {
    const a = adviseSylvan({ ...base, life: 18, threat: 6, hand: ["Craterhoof Behemoth", "Swords to Plowshares", "Grizzly Bears"], drawn: ["Craterhoof Behemoth", "Swords to Plowshares", "Grizzly Bears"] }, cards);
    expect(a.keep).toBe("Craterhoof Behemoth");
    expect(a.pay).toEqual([]);
    expect(a.back).toEqual(["Grizzly Bears", "Swords to Plowshares"]);
  });
});
