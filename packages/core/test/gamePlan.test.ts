import { describe, expect, it } from "vitest";
import { type AdviceCard, commanderAbilities, gamePlan, winProfile } from "../src";

const card = (name: string, typeLine: string, mv = 0, oracleText = "", roles: AdviceCard["roles"] = []): AdviceCard => ({ name, manaCost: "", mv, typeLine, oracleText, producedMana: [], roles });
const MUAD =
  "You may look at the top card of your library any time.\nLandfall — Whenever a land you control enters, you may mill a card.\nDelirium — As long as there are four or more card types among cards in your graveyard, you may play the top card of your library.";
const cards = new Map(
  [
    card("Muad'Dib, Prophet Foretold", "Legendary Creature — Human Noble Warrior", 3, MUAD),
    card("Forest", "Basic Land — Forest"),
    card("Sol Ring", "Artifact", 1, "{T}: Add {C}{C}.", ["ramp"]),
    card("Divination", "Sorcery", 3, "Draw two cards.", ["draw"]),
    card("Lightning Bolt", "Instant", 1, "Lightning Bolt deals 3 damage to any target.", ["removal"]),
    card("Craterhoof Behemoth", "Creature — Beast", 8, "Haste", ["wincon"]),
    card("Demonic Tutor", "Sorcery", 2, "Search your library for a card.", ["tutor"]),
  ].map((c) => [c.name, c]),
);

describe("gamePlan", () => {
  it("tags the commander's abilities", () => {
    expect(commanderAbilities(MUAD).map((a) => a.kind)).toEqual(["Static", "Trigger", "Condition"]);
  });

  it("builds a plan from the deck and its win plans", () => {
    const g = gamePlan(
      {
        commanders: ["Muad'Dib, Prophet Foretold"],
        cards: [{ name: "Muad'Dib, Prophet Foretold", quantity: 1 }, { name: "Forest", quantity: 36 }, { name: "Sol Ring", quantity: 1 }, { name: "Divination", quantity: 1 }, { name: "Lightning Bolt", quantity: 1 }, { name: "Craterhoof Behemoth", quantity: 1 }, { name: "Demonic Tutor", quantity: 1 }],
        winCons: [{ id: "a", title: "Go wide and stomp", how: "Make creatures, then Craterhoof.", keyCards: ["Craterhoof Behemoth"], finishers: ["Craterhoof Behemoth"], kind: "strategy", strength: "strong", source: "you" }],
        chosen: true,
        record: { profile: winProfile([]), games: 10 },
      },
      cards,
    );
    expect(g.headline).toBe("Go wide and stomp");
    expect(g.source).toBe("chosen");
    const text = g.phases.flatMap((p) => p.steps).join(" ");
    expect(text).toMatch(/Sol Ring/);
    expect(text).toMatch(/Cast Muad'Dib on turn 3 \(turn 2 with ramp\)/);
    expect(text).toMatch(/Close with Craterhoof Behemoth/);
    expect(text).toMatch(/Tutors \(Demonic Tutor\)/);
    expect(g.mulligan[0]).toMatch(/deck has 36/);
    expect(g.record).toMatch(/No wins in 10/);
  });
});
