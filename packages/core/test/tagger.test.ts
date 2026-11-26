import { describe, expect, it } from "vitest";
import { MemoryCardCache, ScryfallClient, fetchCardTags } from "../src/index";
import { card } from "./helpers";

describe("fetchCardTags", () => {
  const deck = [card("Sol Ring"), card("Swords to Plowshares"), card("Wrath of God"), card("Serra Angel"), card("Fire // Ice")];
  const truth: Record<string, string[]> = { "Sol Ring": ["ramp"], "Swords to Plowshares": ["removal"], "Wrath of God": ["removal", "sweeper"], "Fire // Ice": ["removal", "draw"] };

  function fakeScryfall() {
    const queries: string[] = [];
    const fetch = async (url: string) => {
      const q = new URL(url).searchParams.get("q")!;
      queries.push(q);
      const names = [...q.matchAll(/!"([^"]+)"/g)].map((m) => m[1]!);
      const tagsInQuery = [...q.matchAll(/otag:([\w-]+)/g)].map((m) => m[1]!);
      const hits = deck.filter((c) => names.includes(c.name) && (truth[c.name] ?? []).some((t) => tagsInQuery.includes(t)));
      if (!hits.length) return new Response(JSON.stringify({ details: "none" }), { status: 404 });
      const data = hits.map((c) => ({ object: "card", id: c.id, oracle_id: c.oracleId, name: c.name, layout: c.layout, color_identity: [], legalities: {}, scryfall_uri: "" }));
      return new Response(JSON.stringify({ data, has_more: false }), { status: 200 });
    };
    return { queries, client: new ScryfallClient({ userAgent: "t", fetch, sleep: async () => {}, cache: new MemoryCardCache() }) };
  }

  it("finds each card's tags with a first pass, then per-tag queries only for tagged cards", async () => {
    const { client, queries } = fakeScryfall();
    const r = await fetchCardTags(client, deck);
    for (const c of deck) expect([...(r.tags.get(c.oracleId) ?? [])].sort(), c.name).toEqual((truth[c.name] ?? []).sort());
    expect(queries[0]).toMatch(/^\(otag:ramp or otag:draw/);
    expect(queries.slice(1).every((q) => !q.includes("Serra Angel"))).toBe(true); // untagged card skipped in pass 2
    expect(queries).toHaveLength(1 + 9);
  });

  it("reports progress that ends at done === total", async () => {
    const { client, queries } = fakeScryfall();
    const seen: Array<[number, number]> = [];
    await fetchCardTags(client, deck, undefined, undefined, (d, t) => seen.push([d, t]));
    const last = seen[seen.length - 1]!;
    expect(last[0]).toBe(queries.length);
    expect(last[1]).toBe(queries.length);
    expect(seen.every(([d, t]) => d <= t)).toBe(true);
  });

  it("serves the second lookup from the per-card cache", async () => {
    const { client, queries } = fakeScryfall();
    await fetchCardTags(client, deck);
    const n = queries.length;
    const r = await fetchCardTags(client, deck);
    expect(queries.length).toBe(n);
    expect([...r.tags.get(card("Sol Ring").oracleId)!]).toEqual(["ramp"]);
  });
});
