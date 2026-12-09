import { describe, expect, it } from "vitest";
import { type Card, type ResolvedEntry, cardsNamedIn, suggestWinCons, winConLines, winConProtection } from "../src/index";
import { resolveText, sampleDeck } from "./helpers";

const mk = (name: string, typeLine: string, oracleText: string, extra: Partial<Card> = {}): Card => ({
  id: name, oracleId: name, name, layout: "normal", manaCost: "", cmc: 3, typeLine, oracleText, faces: [], colors: ["U"], colorIdentity: ["U"],
  keywords: [], producedMana: [], commanderLegality: "legal", gameChanger: false, scryfallUri: "", fetchedAt: "", ...extra,
});
const entry = (card: Card, quantity = 1, isCommander = false): ResolvedEntry => ({ inputName: card.name, quantity, isCommander, card });

const approach = mk("Sphinx's Approach", "Instant", "Draw two cards. Then you may exile this spell and four cards named Sphinx's Approach from your graveyard. If you do, search your library for a Sphinx creature card, put it onto the battlefield, then shuffle.\nA deck can have any number of cards named Sphinx's Approach.");
const unesh = mk("Unesh, Criosphinx Sovereign", "Legendary Creature — Sphinx", "Flying\nWhenever Unesh or another Sphinx you control enters, reveal the top four cards of your library. An opponent separates those cards into two piles. Put one pile into your hand and the other into your graveyard.", { keywords: ["Flying"], cmc: 6 });
const oracle = mk("Thassa's Oracle", "Creature — Merfolk Wizard", "When Thassa's Oracle enters, look at the top X cards of your library, where X is your devotion to blue. Put up to one of them on top of your library and the rest on the bottom of your library in a random order. If X is greater than or equal to the number of cards in your library, you win the game.");
const sphinxes = Array.from({ length: 16 }, (_, i) => mk(`Test Sphinx ${i}`, "Creature — Sphinx", "Flying", { keywords: ["Flying"], cmc: 5 }));

describe("suggestWinCons", () => {
  const deck = [entry(unesh, 1, true), entry(approach, 19), entry(oracle), ...sphinxes.map((c) => entry(c))];
  const wins = suggestWinCons(deck);

  it("finds an 'any number of' engine and what it fetches", () => {
    const e = wins.find((w) => w.id === "engine:Sphinx's Approach")!;
    expect(e.strength).toBe("strong");
    expect(e.how).toMatch(/19 in the deck/);
    expect(e.how).toMatch(/graveyard/);
    expect(e.keyCards).toContain("Test Sphinx 3");
    expect(e.keyCards).toContain("Unesh, Criosphinx Sovereign");
  });

  it("treats Thassa's Oracle as an empty-library win, with self-mill as helpers", () => {
    const e = wins.find((w) => w.id === "empty-library")!;
    expect(e.title).toMatch(/Thassa's Oracle/);
    expect(e.keyCards).toEqual(expect.arrayContaining(["Thassa's Oracle", "Unesh, Criosphinx Sovereign"]));
    expect(wins.some((w) => w.id === "alt-win:Thassa's Oracle")).toBe(false);
  });

  it("offers combat for a creature deck, strongest plans first", () => {
    expect(wins.some((w) => w.id === "combat")).toBe(true);
    expect(wins[0]!.strength).toBe("strong");
  });

  it("primary protects every key card; a backup only its finishers", () => {
    const engine = wins.find((w) => w.id === "engine:Sphinx's Approach")!;
    const empty = wins.find((w) => w.id === "empty-library")!;
    const combat = wins.find((w) => w.id === "combat")!;
    const prot = new Map(winConProtection([engine, empty, combat]));
    expect(prot.get("Test Sphinx 3")).toBe("primary win condition: Sphinx's Approach engine");
    expect(prot.get("Thassa's Oracle")).toMatch(/^backup win condition: Empty your library/);
    expect(prot.has("Unesh, Criosphinx Sovereign")).toBe(true); // a Sphinx: primary key card
    // Swap the order: now the engine is a backup, so only Sphinx's Approach itself stays protected.
    const swapped = new Map(winConProtection([empty, engine]));
    expect(swapped.get("Sphinx's Approach")).toMatch(/^backup/);
    expect(swapped.has("Test Sphinx 3")).toBe(false);
  });

  it("turns choices into prompt lines, primary first", () => {
    const engine = wins.find((w) => w.id === "engine:Sphinx's Approach")!;
    const empty = wins.find((w) => w.id === "empty-library")!;
    const [p, b] = winConLines([engine, empty]);
    expect(p).toMatch(/^- PRIMARY: Sphinx's Approach engine: .*Key cards \(never cut\): Sphinx's Approach/);
    expect(b).toMatch(/^- BACKUP: .*Never cut: Thassa's Oracle\..*may be trimmed.*Unesh/);
  });

  it("finds deck cards named in your own words", () => {
    expect(cardsNamedIn("Mill myself with Unesh, then Thassa's Oracle", ["Unesh, Criosphinx Sovereign", "Thassa's Oracle", "Island"])).toEqual(["Unesh, Criosphinx Sovereign", "Thassa's Oracle"]);
  });

  it("works on real decklists", async () => {
    for (const n of ["seluma", "heibai"]) {
      const out = suggestWinCons(await resolveText(sampleDeck(n)));
      expect(out.length).toBeGreaterThan(0);
      for (const w of out) expect(w.keyCards.length).toBeGreaterThan(0);
    }
  });
});
