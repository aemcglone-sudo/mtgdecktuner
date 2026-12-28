import { describe, expect, it } from "vitest";
import { deckStyle } from "../src/audit/style";
import type { Card, ResolvedEntry } from "../src/types";

const C = (name: string, typeLine: string, oracleText = ""): Card => ({ id: name, oracleId: name, name, layout: "normal", manaCost: "", cmc: 0, typeLine, oracleText, faces: [], colors: [], colorIdentity: [], keywords: [], producedMana: [], commanderLegality: "legal", gameChanger: false, scryfallUri: "", fetchedAt: "" }) as Card;
const E = (card: Card, isCommander = false, quantity = 1): ResolvedEntry => ({ inputName: card.name, quantity, isCommander, card });
const filler = (n: number) => Array.from({ length: n }, (_, i) => E(C(`Bear ${i}`, "Creature — Bear Warrior")));

describe("deckStyle", () => {
  it("names the theme the commander and the deck share", () => {
    const deck = [
      E(C("Omnath, Locus of Creation", "Legendary Creature — Elemental", "Landfall — Whenever a land you control enters, you gain 4 life..."), true),
      ...Array.from({ length: 8 }, (_, i) => E(C(`Landfall ${i}`, "Creature — Plant", "Landfall — Whenever a land you control enters, draw a card."))),
      E(C("Forest", "Basic Land — Forest"), false, 30),
    ];
    expect(deckStyle(deck).label).toBe("Landfall");
    expect(deckStyle(deck).cards[0]).toBe("Omnath, Locus of Creation");
  });

  it("calls it tribal when the commander cares about a type the deck is full of", () => {
    const elves = Array.from({ length: 20 }, (_, i) => E(C(`Elf ${i}`, "Creature — Elf Druid", "{T}: Add {G}.")));
    const deck = [E(C("Lathril, Blade of the Elves", "Legendary Creature — Elf Noble", "Other Elves you control get +1/+1."), true), ...elves];
    expect(deckStyle(deck).label).toBe("Elves tribal");
  });

  it("falls back to Goodstuff when nothing stands out", () => {
    expect(deckStyle([E(C("Vanilla", "Legendary Creature — Bear"), true), ...filler(5)]).label).toBe("Goodstuff");
  });
});
