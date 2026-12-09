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
    expect(p).toMatch(/^- PRIMARY strategy: Sphinx's Approach engine: .*Key cards \(never cut\): Sphinx's Approach/);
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

describe("deck strategy", () => {
  const C = "Creature — ";
  const cards = [
    mk("Faerie Mastermind", `${C}Faerie Rogue`, "Flash\nFlying\nWhenever an opponent draws their second card each turn, you draw a card.\n{3}{U}: Each player draws a card.", { keywords: ["Flying"] }),
    mk("Bard, King of Dale", `Legendary ${C}Human Noble Archer`, "Reach, vigilance\nIf you would draw a card except the first one you draw in each of your draw steps, draw two cards instead.\nIf one or more tokens would be created under your control, twice that many of those tokens are created instead."),
    mk("Gleaming Splendor", "Enchantment", "Whenever an opponent draws their second card each turn, you create a Treasure token.\n{2}{W}: Two target players each draw a card."),
    mk("Notion Thief", `${C}Human Rogue`, "Flash\nIf an opponent would draw a card except the first one they draw in each of their draw steps, instead that player skips that draw and you draw a card."),
    mk("Smothering Tithe", "Enchantment", "Whenever an opponent draws a card, that player may pay {2}. If the player doesn't, you create a Treasure token."),
    mk("Mischievous Mystic", `${C}Human Wizard`, "Flying\nWhenever you draw your second card each turn, create a 1/1 blue Faerie creature token with flying.", { keywords: ["Flying"] }),
    mk("Daughter of the Deep", `${C}Merfolk Noble`, "Whenever you draw your second card each turn, create a 1/1 blue Merfolk creature token.\n{U}, {T}: Target Merfolk can't be blocked this turn."),
    mk("Emrakul's Messenger", `${C}Eldrazi Faerie Rogue`, "Devoid\nFlying\nWhenever you draw your second card each turn, create a 0/1 colorless Eldrazi Spawn creature token with \"Sacrifice this token: Add {C}.\"", { keywords: ["Flying"] }),
    mk("M.O.D.O.K., Evil Intellect", `Legendary Artifact ${C}Villain`, "Flying\nWhenever you draw your second card each turn, target opponent sacrifices a nontoken creature of their choice.", { keywords: ["Flying"] }),
    mk("Moonshaker Cavalry", `${C}Spirit Knight`, "Flying\nWhen this creature enters, creatures you control gain flying and get +X/+X until end of turn, where X is the number of creatures you control.", { keywords: ["Flying"], cmc: 8 }),
    mk("Kami of the Crescent Moon", `Legendary ${C}Spirit`, "At the beginning of each player's draw step, that player draws an additional card."),
    ...Array.from({ length: 12 }, (_, i) => mk(`Filler ${i}`, `${C}Human`, "Vigilance")),
  ];
  const combo = { id: "c1", cards: ["Faerie Mastermind", "Smothering Tithe", "Bard, King of Dale"], produces: ["Infinite card draw for all players"], requires: [], relevant: true } as unknown as import("../src/index").SpellbookCombo;
  const wins = suggestWinCons(cards.map((c) => entry(c)), [combo]);

  it("names the draw strategy first, with its payoffs, rewards and how it closes", () => {
    const s = wins[0]!;
    expect(s.kind).toBe("strategy");
    expect(s.id).toBe("strategy:draw");
    expect(s.how).toMatch(/Treasure/);
    expect(s.how).toMatch(/creature tokens/);
    expect(s.how).toMatch(/Makes it happen: .*Notion Thief/);
    expect(s.how).toMatch(/finish with Moonshaker Cavalry/);
    expect(s.how).toMatch(/Faerie Mastermind \+ Smothering Tithe \+ Bard/);
    expect(s.keyCards).toEqual(expect.arrayContaining(["Mischievous Mystic", "Kami of the Crescent Moon", "Moonshaker Cavalry"]));
    expect(s.finishers).toContain("Moonshaker Cavalry");
  });

  it("keeps combos as ways to close, after the strategy", () => {
    const i = wins.findIndex((w) => w.id === "combo:c1");
    expect(i).toBeGreaterThan(0);
    expect(wins[i]!.kind).toBe("finish");
  });
});
