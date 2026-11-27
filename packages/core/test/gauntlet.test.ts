import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  EdhrecDecks,
  MemoryCardCache,
  TopdeckClient,
  externalDeckToText,
  parseDecklist,
  parseEdhrecAverageDeck,
  parseTopCommanders,
  parseTopdeckDecklist,
  parseTopdeckTournaments,
} from "../src/index";
import { validateText } from "./helpers";

const avg = JSON.parse(readFileSync(join(import.meta.dirname, "fixtures/edhrec-average-heibai.json"), "utf8"));
const top = JSON.parse(readFileSync(join(import.meta.dirname, "fixtures/edhrec-top-commanders.json"), "utf8"));

describe("EDHREC average decks", () => {
  it("parses the commander and exactly 99 other cards", () => {
    const d = parseEdhrecAverageDeck(avg)!;
    expect(d.commanders).toEqual(["Hei Bai, Forest Guardian"]);
    expect(d.cards.reduce((s, c) => s + c.qty, 0)).toBe(99);
    const text = externalDeckToText(d);
    expect(parseDecklist(text).commanders).toEqual(["Hei Bai, Forest Guardian"]);
  });
  it("lists popular commanders with slugs", () => {
    const p = parseTopCommanders(top);
    expect(p[0]).toMatchObject({ name: "Y'shtola, Night's Blessed", slug: "yshtola-nights-blessed" });
    expect(p.length).toBeGreaterThan(10);
  });
  it("falls back from a missing bracket page to the main average deck", async () => {
    const urls: string[] = [];
    const c = new EdhrecDecks({
      userAgent: "t",
      cache: new MemoryCardCache(),
      sleep: async () => {},
      fetch: async (u) => {
        urls.push(u);
        return u.endsWith("/upgraded.json") ? new Response("", { status: 404 }) : new Response(JSON.stringify(avg));
      },
    });
    const d = await c.averageDeck(["Hei Bai, Forest Guardian"], "upgraded");
    expect(d?.url).toBe("https://edhrec.com/average-decks/hei-bai-forest-guardian");
    expect(urls).toEqual([
      "https://json.edhrec.com/pages/average-decks/hei-bai-forest-guardian/upgraded.json",
      "https://json.edhrec.com/pages/average-decks/hei-bai-forest-guardian.json",
    ]);
  });
});

// Shapes from TopDeck.gg's API documentation (tournaments-v2).
const TEXT = "~~Commanders~~\n1 Hei Bai, Forest Guardian\n~~Mainboard~~\n1 Sol Ring\n1x Arcane Signet\n~~Sideboard~~\n1 Counterspell";
const TOURNAMENTS = [
  {
    TID: "abc123",
    tournamentName: "Weekly EDH",
    startDate: 1793725200,
    standings: [
      { name: "Alice", decklist: TEXT, wins: 4, draws: 1, losses: 0 },
      { name: "Bob", decklist: "https://moxfield.com/decks/xyz", wins: 4, draws: 0, losses: 1 },
      ...Array.from({ length: 18 }, (_, i) => ({ name: `P${i}`, decklist: TEXT, wins: 1, draws: 0, losses: 4 })),
    ],
  },
  { TID: "small", tournamentName: "Tiny", startDate: 1793725200, standings: [{ name: "X", decklist: TEXT, wins: 3, draws: 0, losses: 0 }] },
];

describe("TopDeck.gg tournament decks", () => {
  it("parses decklist text and structured deckObj", () => {
    expect(parseTopdeckDecklist(TEXT)).toEqual({ commanders: ["Hei Bai, Forest Guardian"], cards: [{ name: "Sol Ring", qty: 1 }, { name: "Arcane Signet", qty: 1 }] });
    expect(parseTopdeckDecklist("https://moxfield.com/decks/x")).toBeUndefined();
    expect(parseTopdeckDecklist(null, { Commanders: { "Tymna the Weaver": { count: 1 } }, Mainboard: { "Sol Ring": { count: 1 } } })).toEqual({
      commanders: ["Tymna the Weaver"],
      cards: [{ name: "Sol Ring", qty: 1 }],
    });
  });
  it("keeps top finishers with real lists from events of 16+ players", () => {
    const d = parseTopdeckTournaments(TOURNAMENTS, 4, 16);
    expect(d.map((x) => [x.player, x.standing, x.record])).toEqual([
      ["Alice", 1, "4-1-0"],
      ["P0", 3, "1-0-4"],
      ["P1", 4, "1-0-4"],
    ]);
    expect(d[0]).toMatchObject({ event: "Weekly EDH", players: 20, url: "https://topdeck.gg/bracket/abc123", date: "2026-11-03" });
  });
  it("client sends the key, asks for EDH with decklists, explains a bad key", async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const ok = new TopdeckClient({ apiKey: "KEY", cache: new MemoryCardCache(), fetch: async (url, init) => (calls.push({ url, init }), new Response(JSON.stringify(TOURNAMENTS))) });
    await ok.recentDecks(30);
    expect((calls[0]!.init!.headers as Record<string, string>).Authorization).toBe("KEY");
    expect(JSON.parse(String(calls[0]!.init!.body))).toMatchObject({ format: "EDH", columns: ["name", "decklist", "wins", "draws", "losses"] });
    await ok.recentDecks(30);
    expect(calls).toHaveLength(1); // cached
    const bad = new TopdeckClient({ apiKey: "x", fetch: async () => new Response("{}", { status: 401 }) });
    await expect(bad.recentDecks()).rejects.toThrow(/rejected the API key/);
  });
});

it("an imported average deck validates as a legal 100-card deck", async () => {
  const { result } = await validateText(externalDeckToText(parseEdhrecAverageDeck(avg)!));
  expect(result.totalCards).toBe(100);
  expect(result.issues.filter((i) => i.code !== "unverified")).toEqual([]);
});
