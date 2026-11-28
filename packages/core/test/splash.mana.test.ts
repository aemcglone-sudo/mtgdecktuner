import { describe, expect, it } from "vitest";
import { basicLandColors, effectiveSource } from "../src";
import type { Card } from "../src";

const card = (name: string, oracleText: string, producedMana: string[] = []): Card =>
  ({ name, oracleText, producedMana, colorIdentity: [], typeLine: "Land", manaCost: "", cmc: 0, layout: "normal", faces: [] }) as unknown as Card;

describe("effective mana sources for a Rulebreaker splash", () => {
  const ctx = { identity: ["W" as const], basicColors: basicLandColors(["Plains", "Swamp", "Snow-Covered Mountain"]) };

  it("commander-identity rocks and lands make only the commander's colors", () => {
    const tower = card("Command Tower", "{T}: Add one mana of any color in your commander's color identity.", ["W", "U", "B", "R", "G"]);
    expect(effectiveSource(tower, ctx).colors).toEqual(["W"]);
    const signet = card("Arcane Signet", "{T}: Add one mana of any color in your commander's color identity.", ["W", "U", "B", "R", "G"]);
    expect(effectiveSource(signet, ctx).note).toMatch(/only your commander's colors/);
  });

  it("opponent-dependent sources only count for the commander's colors", () => {
    const orchard = card("Exotic Orchard", "{T}: Add one mana of any color that a land an opponent controls could produce.", ["W", "U", "B", "R", "G"]);
    expect(effectiveSource(orchard, ctx)).toMatchObject({ colors: ["W"], uncertain: true });
  });

  it("basic-land fetchers provide every basic the deck runs", () => {
    const wilds = card("Evolving Wilds", "{T}, Sacrifice Evolving Wilds: Search your library for a basic land card, put it onto the battlefield tapped, then shuffle.");
    expect(effectiveSource(wilds, ctx).colors.sort()).toEqual(["B", "R", "W"]);
    const vista = card("Prismatic Vista", "{T}, Pay 1 life: Add {C}... Search your library for a basic land card");
    expect(effectiveSource(vista, ctx).colors).toContain("B");
  });

  it("typed fetches give only the types the deck has as basics", () => {
    const strand = card("Flooded Strand", "{T}, Pay 1 life, Sacrifice Flooded Strand: Search your library for a Plains or Island card, put it onto the battlefield, then shuffle.");
    expect(effectiveSource(strand, ctx).colors).toEqual(["W"]);
    const marsh = card("Marsh Flats", "{T}, Pay 1 life, Sacrifice Marsh Flats: Search your library for a Plains or Swamp card, put it onto the battlefield, then shuffle.");
    expect(effectiveSource(marsh, ctx).colors.sort()).toEqual(["B", "W"]);
  });

  it("any-color lands outside the identity rule still count", () => {
    const confluence = card("Mana Confluence", "{T}, Pay 1 life: Add one mana of any color.", ["W", "U", "B", "R", "G"]);
    expect(effectiveSource(confluence, ctx).colors).toHaveLength(5);
  });
});

describe("fetch lands count only as often as there are basics to find", () => {
  it("three basic-land fetchers and one Swamp are one black source, not three", async () => {
    const { auditDeck, getPreset } = await import("../src");
    const mk = (name: string, typeLine: string, oracleText = "", producedMana: string[] = [], manaCost = "", colorIdentity: string[] = []) =>
      ({ id: name, oracleId: name, name, typeLine, oracleText, producedMana, manaCost, cmc: 0, colors: [], colorIdentity, layout: "normal", faces: [], keywords: [], legalities: { commander: "legal" }, commanderLegality: "legal" }) as unknown as Card;
    const fetch = (n: string) => mk(n, "Land", "{T}, Sacrifice this: Search your library for a basic land card, put it onto the battlefield tapped, then shuffle.");
    const entries = [
      { inputName: "Seluma", quantity: 1, isCommander: true, card: mk("Seluma", "Legendary Creature — Angel", "", [], "{2}{W}{W}", ["W"]) },
      { inputName: "Plains", quantity: 30, isCommander: false, card: mk("Plains", "Basic Land — Plains", "({T}: Add {W}.)", ["W"]) },
      { inputName: "Swamp", quantity: 1, isCommander: false, card: mk("Swamp", "Basic Land — Swamp", "({T}: Add {B}.)", ["B"]) },
      { inputName: "Evolving Wilds", quantity: 1, isCommander: false, card: fetch("Evolving Wilds") },
      { inputName: "Terramorphic Expanse", quantity: 1, isCommander: false, card: fetch("Terramorphic Expanse") },
      { inputName: "Fabled Passage", quantity: 1, isCommander: false, card: fetch("Fabled Passage") },
      { inputName: "Liesa", quantity: 1, isCommander: false, card: mk("Liesa", "Legendary Creature — Angel", "Flying", [], "{2}{W}{W}{B}", ["W", "B"]) },
    ];
    const a = auditDeck({ entries, preset: getPreset("bracket-3") });
    const b = a.colors.find((c) => c.color === "B")!;
    expect(b.splash).toBe(true);
    expect(b.allSources).toBe(2); // the Swamp and one fetcher
    expect(b.fetchers).toBe(3);
    expect(b.sourceCards.filter((r) => /not counted/.test(r.detail ?? ""))).toHaveLength(2);
    expect(a.checks.find((c) => c.id === "splashBasics")!.status).toBe("warn");
  });
});
