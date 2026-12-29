import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  type Card,
  EdhrecClient,
  MemoryCardCache,
  assembleBuild,
  auditDeck,
  buildBuildPrompt,
  buildPool,
  buildToText,
  commanderPath,
  computeSlots,
  edhrecSlug,
  getPreset,
  parseDecklist,
  parseEdhrecPage,
  repairRoles,
  splitBasics,
  validateDeck,
} from "../src/index";
import { card, fixtureCards } from "./helpers";

const raw = JSON.parse(readFileSync(join(import.meta.dirname, "fixtures/edhrec-heibai.json"), "utf8"));
const page = parseEdhrecPage(raw, "https://edhrec.com/commanders/hei-bai-forest-guardian");
const preset = getPreset("bracket-3");
const heibai = card("Hei Bai, Forest Guardian");
const ALL: Card["colorIdentity"] = ["W", "U", "B", "R", "G"];
const basicCards = Object.fromEntries(["Plains", "Island", "Swamp", "Mountain", "Forest", "Wastes"].map((n) => [n, card(n)]));
const byName = new Map(fixtureCards.flatMap((c) => [[c.name, c], ...c.faces.map((f) => [f.name, c] as const)]));

function pool(maxPrice?: number) {
  const cards = page.cards.map((e) => byName.get(e.name)).filter((c): c is Card => !!c);
  return buildPool({ commanders: [heibai], cards, edhrec: page.cards, ctx: { deck: [], preset, identity: ALL, gameChangers: 0 }, maxPrice });
}

describe("EDHREC adapter", () => {
  it("makes EDHREC slugs", () => {
    expect(edhrecSlug("Hei Bai, Forest Guardian")).toBe("hei-bai-forest-guardian");
    expect(edhrecSlug("Atraxa, Praetors' Voice")).toBe("atraxa-praetors-voice");
    expect(edhrecSlug("Delver of Secrets // Insectile Aberration")).toBe("delver-of-secrets");
    expect(edhrecSlug("Lim-Dûl the Necromancer")).toBe("lim-dul-the-necromancer");
    expect(commanderPath(["Thrasios, Triton Hero", "Tymna the Weaver"])).toBe("thrasios-triton-hero-tymna-the-weaver");
  });
  it("parses themes, deck count and cards with inclusion and synergy", () => {
    expect(page.commander).toBe("Hei Bai, Forest Guardian");
    expect(page.decks).toBe(8051);
    expect(page.themes.find((t) => t.slug === "shrines")).toMatchObject({ label: "Shrines" });
    expect(page.cards.length).toBe(241);
    const c = page.cards[0]!;
    expect(c.inclusion).toBeGreaterThan(0);
    expect(c.inclusion).toBeLessThanOrEqual(1);
  });
  it("follows partner redirects, caches, spaces requests and treats 404 as no page", async () => {
    const calls: string[] = [];
    const sleeps: number[] = [];
    const client = new EdhrecClient({
      userAgent: "t",
      cache: new MemoryCardCache(),
      sleep: async (ms) => void sleeps.push(ms),
      fetch: async (url) => {
        calls.push(url);
        if (url.includes("tymna-the-weaver-thrasios")) return new Response(JSON.stringify({ redirect: "/commanders/thrasios-triton-hero-tymna-the-weaver" }));
        if (url.includes("nobody")) return new Response("", { status: 404 });
        return new Response(JSON.stringify(raw));
      },
    });
    const p = await client.page(["Tymna the Weaver", "Thrasios, Triton Hero"]);
    expect(p?.cards.length).toBe(241);
    expect(calls[1]).toBe("https://json.edhrec.com/pages/commanders/thrasios-triton-hero-tymna-the-weaver.json");
    await client.page(["Tymna the Weaver", "Thrasios, Triton Hero"]);
    expect(calls).toHaveLength(2);
    expect(await client.page(["Nobody"])).toBeUndefined();
    expect(sleeps.length).toBeGreaterThan(0);
  });
});

describe("build slots", () => {
  it("Bracket 3 uses the middle of each range; the theme gets the rest of the 99", () => {
    const s = computeSlots(preset);
    expect(s).toEqual({ lands: 37, ramp: 11, draw: 9, removal: 6, wipes: 3, protection: 3, theme: 30 });
    expect(Object.values(s).reduce((a, b) => a + b, 0)).toBe(99);
    expect(Object.values(computeSlots(preset, 2)).reduce((a, b) => a + b, 0)).toBe(98);
  });
});

describe("pool", () => {
  it("keeps EDHREC cards that are legal and in identity, with roles and scores", () => {
    const { pool: p } = pool();
    expect(p.length).toBeGreaterThan(150);
    expect(p.every((x) => x.card.commanderLegality === "legal")).toBe(true);
    expect(p.some((x) => x.card.name === "Hei Bai, Forest Guardian")).toBe(false);
    expect(p[0]!.score).toBeGreaterThanOrEqual(p[p.length - 1]!.score);
  });
  it("drops cards over the price cap, with the reason", () => {
    const all = pool().pool.length;
    const { pool: cheap, excluded } = pool(1);
    expect(cheap.length).toBeLessThan(all);
    expect(cheap.every((x) => x.card.priceUsd === null || x.card.priceUsd === undefined || x.card.priceUsd <= 1)).toBe(true);
    expect(excluded.some((e) => /Over your price cap/.test(e.reason))).toBe(true);
  });
});

describe("assembleBuild", () => {
  const slots = computeSlots(preset);
  const check = (entries: ReturnType<typeof assembleBuild>["entries"]) => {
    const v = validateDeck(entries, { expectedSize: 100 });
    const a = auditDeck({ entries, preset, validation: v });
    return { v, a };
  };

  it("basic build (no AI): exactly 100 legal cards within the Game Changer cap", () => {
    const r = assembleBuild({ commanders: [heibai], pool: pool().pool, slots, preset, identity: ALL, basicCards });
    const { v, a } = check(r.entries);
    expect(v.totalCards).toBe(100);
    expect(v.issues.filter((i) => i.severity === "error")).toEqual([]);
    expect(a.metrics.gameChangers!.value).toBeLessThanOrEqual(3);
    expect(r.basics.reduce((s, b) => s + b.qty, 0) + r.chosen.filter((c) => c.slot === "lands").length).toBe(slots.lands);
    expect(r.chosen.filter((c) => c.slot === "lands").length).toBeLessThanOrEqual(22);
  });

  it("honors model picks from the pool and ignores the rest with reasons", () => {
    const p = pool().pool;
    const first = p.find((x) => !x.card.typeLine.includes("Land"))!;
    const r = assembleBuild({
      commanders: [heibai],
      pool: p,
      slots,
      preset,
      identity: ALL,
      basicCards,
      picks: [
        { name: first.card.name, slot: "theme", reason: "Core of the plan." },
        { name: "Black Lotus", slot: "ramp" },
        { name: first.card.name, slot: "theme" },
      ],
    });
    expect(r.chosen.find((c) => c.card.name === first.card.name)).toMatchObject({ source: "claude", reason: "Core of the plan." });
    expect(r.ignored).toEqual([
      { name: "Black Lotus", reason: "Not in the candidate pool" },
      { name: first.card.name, reason: "Already chosen" },
    ]);
    expect(check(r.entries).v.totalCards).toBe(100);
  });

  it("never exceeds the Game Changer cap even when every pick is one", () => {
    const p = pool().pool;
    const gcs = p.filter((x) => x.card.gameChanger);
    const r = assembleBuild({ commanders: [heibai], pool: p, slots, preset, identity: ALL, basicCards, picks: gcs.map((x) => ({ name: x.card.name, slot: "theme" as const })) });
    expect(r.chosen.filter((c) => c.card.gameChanger).length).toBeLessThanOrEqual(3);
    if (gcs.length > 3) expect(r.ignored.some((i) => /Game Changer cap/.test(i.reason))).toBe(true);
  });

  it("role repair keeps 100 cards and does not lower any role count", () => {
    const p = pool().pool;
    const r0 = assembleBuild({ commanders: [heibai], pool: p, slots, preset, identity: ALL, basicCards });
    const r1 = repairRoles(r0, p, preset);
    const a0 = check(r0.entries).a;
    const { v, a } = check(r1.entries);
    expect(v.totalCards).toBe(100);
    for (const m of ["ramp", "draw", "interaction"]) expect(a.metrics[m]!.value).toBeGreaterThanOrEqual(a0.metrics[m]!.value);
  });

  it("text round-trips to 100 cards with the commander first", () => {
    const r = assembleBuild({ commanders: [heibai], pool: pool().pool, slots, preset, identity: ALL, basicCards });
    const parsed = parseDecklist(buildToText(r));
    expect(parsed.commanders).toEqual(["Hei Bai, Forest Guardian"]);
    expect(parsed.cards.reduce((s, c) => s + c.quantity, 0)).toBe(100);
  });
});

describe("splitBasics", () => {
  it("splits by pips with at least one per color", () => {
    const b = splitBasics(10, ["W", "U"], [card("Swords to Plowshares"), card("Wrath of God"), card("Counterspell")]);
    expect(b.reduce((s, x) => s + x.qty, 0)).toBe(10);
    expect(b.find((x) => x.name === "Plains")!.qty).toBeGreaterThan(b.find((x) => x.name === "Island")!.qty);
    expect(splitBasics(5, [], [])).toEqual([{ name: "Wastes", qty: 5 }]);
  });
});

it("build prompt lists slot counts and the pool, nothing else to choose from", () => {
  const p = pool().pool.slice(0, 5);
  const { system, user } = buildBuildPrompt({ commanders: [heibai], preset, slots: computeSlots(preset), pool: p, nonbasicLands: 22, theme: "Shrines" });
  expect(system).toMatch(/ramp 11, draw 9, removal 6, wipes 3, protection 3, theme 30/);
  expect(system).toMatch(/Choose only cards from POOL/);
  expect(user).toContain("THEME\nShrines");
  expect(user).toContain(`POOL (the only cards you may choose)\n${p[0]!.card.name} |`);
});

it("build prompt marks the cards found for the plan (e.g. 'superfriends with Chandras')", () => {
  const p = pool().pool.slice(0, 5);
  const { system, user } = buildBuildPrompt({ commanders: [heibai], preset, slots: computeSlots(preset), pool: p, nonbasicLands: 22, plan: "Superfriends with Chandras", planCards: [p[1]!.card.name] });
  expect(system).toMatch(/FOR YOUR PLAN/);
  expect(user).toContain(`${p[1]!.card.name} |`);
  expect(user.split("\n").filter((l) => l.includes("| FOR YOUR PLAN"))).toHaveLength(1);
  expect(user.split("\n").find((l) => l.includes("| FOR YOUR PLAN"))).toContain(p[1]!.card.name);
});
