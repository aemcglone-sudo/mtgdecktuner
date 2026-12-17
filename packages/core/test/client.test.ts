import { describe, expect, it } from "vitest";
import { MemoryCardCache, ScryfallClient, type ScryfallCardJson } from "../src/index";
import { card } from "./helpers";

const raw = (name: string, extra: Partial<ScryfallCardJson> = {}): ScryfallCardJson => ({
  object: "card",
  id: `id-${name}`,
  oracle_id: `oid-${name}`,
  name,
  layout: "normal",
  mana_cost: "{1}",
  cmc: 1,
  type_line: "Artifact",
  oracle_text: "",
  color_identity: [],
  legalities: { commander: "legal" },
  scryfall_uri: "https://scryfall.com/x",
  ...extra,
});

function mockFetch(handler: (url: string, body: any) => { status?: number; json: unknown; headers?: Record<string, string> }) {
  const calls: Array<{ url: string; init?: RequestInit; body: any; at: number }> = [];
  let clock = 0;
  const sleeps: number[] = [];
  const fetch = async (url: string, init?: RequestInit) => {
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ url, init, body, at: clock });
    const r = handler(url, body);
    return new Response(JSON.stringify(r.json), { status: r.status ?? 200, headers: r.headers });
  };
  const sleep = async (ms: number) => {
    sleeps.push(ms);
    clock += ms;
  };
  return { fetch, calls, sleeps, sleep };
}

const collection = (body: any) => ({
  json: {
    data: body.identifiers
      .filter((i: any) => !i.name.startsWith("Fake"))
      .map((i: any) => (i.name === "Delver of Secrets" ? raw("Delver of Secrets // Insectile Aberration", { card_faces: [{ name: "Delver of Secrets" }, { name: "Insectile Aberration" }] as any }) : raw(i.name))),
    not_found: body.identifiers.filter((i: any) => i.name.startsWith("Fake")),
  },
});

describe("ScryfallClient", () => {
  it("sends User-Agent and Accept headers", async () => {
    const m = mockFetch((_u, b) => collection(b));
    const c = new ScryfallClient({ userAgent: "CommanderTuner/test (me)", fetch: m.fetch, sleep: m.sleep });
    await c.resolveNames(["Sol Ring"]);
    const h = m.calls[0]!.init!.headers as Record<string, string>;
    expect(h["User-Agent"]).toBe("CommanderTuner/test (me)");
    expect(h["Accept"]).toBe("application/json");
  });

  it("requires a user agent", () => {
    expect(() => new ScryfallClient({ userAgent: "" })).toThrow();
  });

  it("batches 75 identifiers per POST /cards/collection and spaces those requests >= 500ms", async () => {
    const m = mockFetch((_u, b) => collection(b));
    const c = new ScryfallClient({ userAgent: "t", fetch: m.fetch, sleep: m.sleep });
    const names = Array.from({ length: 160 }, (_, i) => `Card ${i}`);
    const res = await c.resolveNames(names);
    expect(m.calls.map((x) => x.body.identifiers.length)).toEqual([75, 75, 10]);
    expect(m.calls.every((x) => x.url.endsWith("/cards/collection") && x.init?.method === "POST")).toBe(true);
    expect(res.found.size).toBe(160);
    // Collection is a rate-limited endpoint: each later request waits out the 500 ms window.
    expect(m.sleeps.length).toBeGreaterThanOrEqual(2);
    expect(m.sleeps.every((s) => s > 100 && s <= 500)).toBe(true);
  });

  it("uses the shorter 100 ms spacing for other endpoints", async () => {
    const m = mockFetch(() => ({ json: { data: ["Sol Ring"] } }));
    const c = new ScryfallClient({ userAgent: "t", fetch: m.fetch, sleep: m.sleep });
    await c.autocomplete("Sol");
    await c.autocomplete("Sol R");
    expect(m.sleeps.every((s) => s <= 100)).toBe(true);
  });

  it("matches double-faced cards by front-face or full name", async () => {
    const m = mockFetch((_u, b) => collection(b));
    const c = new ScryfallClient({ userAgent: "t", fetch: m.fetch, sleep: m.sleep });
    const res = await c.resolveNames(["Delver of Secrets", "Delver of Secrets // Insectile Aberration"]);
    expect(res.found.get("Delver of Secrets")?.name).toBe("Delver of Secrets // Insectile Aberration");
    expect(res.found.get("Delver of Secrets // Insectile Aberration")?.name).toBe("Delver of Secrets // Insectile Aberration");
  });

  it("reports not-found names", async () => {
    const m = mockFetch((_u, b) => collection(b));
    const c = new ScryfallClient({ userAgent: "t", fetch: m.fetch, sleep: m.sleep });
    const res = await c.resolveNames(["Sol Ring", "Fake Card"]);
    expect(res.notFound).toEqual(["Fake Card"]);
  });

  it("serves fresh cache hits without a request and refreshes stale ones", async () => {
    const m = mockFetch((_u, b) => collection(b));
    const fresh = { ...card("Sol Ring"), fetchedAt: new Date().toISOString() };
    const stale = { ...card("Arcane Signet"), fetchedAt: new Date(Date.now() - 8 * 86400_000).toISOString() };
    const c = new ScryfallClient({ userAgent: "t", fetch: m.fetch, sleep: m.sleep, cache: new MemoryCardCache([fresh, stale]) });
    await c.resolveNames(["Sol Ring"]);
    expect(m.calls).toHaveLength(0);
    await c.resolveNames(["Sol Ring", "Arcane Signet"]);
    expect(m.calls).toHaveLength(1);
    expect(m.calls[0]!.body.identifiers).toEqual([{ name: "Arcane Signet" }]);
  });

  it("falls back to stale cache with a warning when Scryfall is down", async () => {
    const m = mockFetch(() => ({ status: 503, json: { details: "down" } }));
    const stale = { ...card("Arcane Signet"), fetchedAt: new Date(Date.now() - 8 * 86400_000).toISOString() };
    const c = new ScryfallClient({ userAgent: "t", fetch: m.fetch, sleep: m.sleep, maxRetries: 1, cache: new MemoryCardCache([stale]) });
    const res = await c.resolveNames(["Arcane Signet", "Sol Ring"]);
    expect(res.found.get("Arcane Signet")?.name).toBe("Arcane Signet");
    expect(res.notFound).toEqual(["Sol Ring"]);
    expect(res.warnings.join(" ")).toMatch(/failed/);
  });

  it("retries 429 using Retry-After", async () => {
    let n = 0;
    const m = mockFetch((_u, b) => (n++ === 0 ? { status: 429, json: {}, headers: { "retry-after": "2" } } : collection(b)));
    const c = new ScryfallClient({ userAgent: "t", fetch: m.fetch, sleep: m.sleep });
    const res = await c.resolveNames(["Sol Ring"]);
    expect(res.found.size).toBe(1);
    expect(m.sleeps).toContain(2000);
  });

  it("search follows pagination and treats 404 as no results", async () => {
    const m = mockFetch((url) => {
      if (url.includes("nothing")) return { status: 404, json: { details: "no cards" } };
      if (url.includes("page=2")) return { json: { data: [raw("B")], has_more: false } };
      return { json: { data: [raw("A")], has_more: true, next_page: "https://api.scryfall.com/cards/search?page=2" } };
    });
    const c = new ScryfallClient({ userAgent: "t", fetch: m.fetch, sleep: m.sleep });
    expect((await c.search("is:gamechanger")).map((x) => x.name)).toEqual(["A", "B"]);
    expect(await c.search("nothing")).toEqual([]);
    // Cached on second call
    const before = m.calls.length;
    await c.search("is:gamechanger");
    expect(m.calls.length).toBe(before);
  });

  it("suggest() shortens the prefix for late typos and skips art-series names", async () => {
    const m = mockFetch((url) => {
      if (url.includes("/cards/named")) return { status: 404, json: { details: "No cards found" } };
      const q = decodeURIComponent(new URL(url).searchParams.get("q") ?? "");
      if (q === "Sol Rn" || q === "Sol R" || q === "Sol ") return { json: { data: ["Sol Ring", "Sol Ring // Sol Ring", "Sol Grail"] } };
      return { json: { data: [] } };
    });
    const c = new ScryfallClient({ userAgent: "t", fetch: m.fetch, sleep: m.sleep });
    expect(await c.suggest("Sol Rnig")).toEqual(["Sol Ring", "Sol Grail"]);
  });
});

import { normalizeScryfallCard } from "../src/index";
describe("normalizeScryfallCard images", () => {
  it("keeps one image for normal cards and every face for double-faced cards", () => {
    const single = normalizeScryfallCard(raw("Sol Ring", { image_uris: { normal: "sol.jpg" } }));
    expect(single.imageUri).toBe("sol.jpg");
    expect(single.faceImageUris).toBeUndefined();
    const dfc = normalizeScryfallCard(
      raw("A // B", { card_faces: [{ name: "A", image_uris: { normal: "a.jpg" } }, { name: "B", image_uris: { normal: "b.jpg" } }] }),
    );
    expect(dfc.imageUri).toBe("a.jpg");
    expect(dfc.faceImageUris).toEqual(["a.jpg", "b.jpg"]);
  });
});

describe("name index", () => {
  const real = { ...card("Sol Ring"), oracleId: "rg", name: "Rampant Growth", faces: [] } as any;
  const other = { ...card("Sol Ring"), oracleId: "sfy", name: "Studious First-Year // Rampant Growth", faces: [{ name: "Studious First-Year" }, { name: "Rampant Growth" }] } as any;
  it("a face name never shadows another card's full name, in either insert order", () => {
    for (const order of [[real, other], [other, real]]) {
      const c = new MemoryCardCache();
      for (const x of order) c.putMany([x]);
      expect(c.getByName("Rampant Growth")?.oracleId).toBe("rg");
      expect(c.getByName("Studious First-Year")?.oracleId).toBe("sfy");
    }
  });
});

describe("interactive lookups", () => {
  it("a name lookup doesn't wait behind an analysis that is backing off, and reports Scryfall being down", async () => {
    const calls: string[] = [];
    let resolveSleep: Array<() => void> = [];
    const fetch = async (url: string) => {
      calls.push(url);
      if (url.includes("/cards/search")) return new Response("down", { status: 503 });
      if (url.includes("q=hei")) return new Response("maintenance", { status: 503 });
      return new Response(JSON.stringify({ data: ["Krenko, Mob Boss"] }), { status: 200 });
    };
    // Backoff sleeps (1 s and up) never end in this test; spacing sleeps (≤ 500 ms) end at once.
    const sleep = (ms: number) => (ms >= 1000 ? new Promise<void>((r) => resolveSleep.push(r)) : Promise.resolve());
    const c = new ScryfallClient({ userAgent: "t", fetch, sleep });
    void c.request("/cards/search?q=x").catch(() => {});
    await new Promise((r) => setTimeout(r, 0));
    expect(await c.autocomplete("krenk")).toEqual(["Krenko, Mob Boss"]);
    await expect(c.autocomplete("hei b")).rejects.toThrow(/maintenance/i);
    // The search is still waiting to retry; it never blocked the lookups.
    expect(calls.filter((u) => u.includes("/cards/search"))).toHaveLength(1);
    resolveSleep = [];
  });

  it("a name lookup doesn't wait behind an analysis request that hangs", async () => {
    const fetch = (url: string) =>
      url.includes("/cards/search") ? new Promise<Response>(() => {}) : Promise.resolve(new Response(JSON.stringify({ data: ["Yuriko, the Tiger's Shadow"] }), { status: 200 }));
    const c = new ScryfallClient({ userAgent: "t", fetch, sleep: async () => {} });
    void c.request("/cards/search?q=x");
    await new Promise((r) => setTimeout(r, 0));
    expect(await c.autocomplete("yurik")).toEqual(["Yuriko, the Tiger's Shadow"]);
  });
});

describe("other printed names", () => {
  it("resolves a card known by another name and remembers it", async () => {
    const calls: string[] = [];
    const counterspell = { object: "card", id: "x", oracle_id: "o-cs", name: "Counterspell", flavor_name: "Wild Rose Rebellion", layout: "normal", mana_cost: "{U}{U}", cmc: 2, type_line: "Instant", oracle_text: "Counter target spell.", colors: ["U"], color_identity: ["U"], legalities: { commander: "legal" }, set: "fca", prices: { usd: "1.00" } };
    const fetch = async (url: string) => {
      calls.push(url);
      if (url.includes("/cards/collection")) return new Response(JSON.stringify({ data: [], not_found: [{ name: "Wild Rose Rebellion" }] }), { status: 200 });
      if (url.includes("named?exact=Wild%20Rose%20Rebellion")) return new Response(JSON.stringify(counterspell), { status: 200 });
      return new Response(JSON.stringify({ object: "error", details: "nope" }), { status: 404 });
    };
    const c = new ScryfallClient({ userAgent: "t", fetch, sleep: async () => {} });
    const r = await c.resolveNames(["Wild Rose Rebellion"]);
    expect(r.found.get("Wild Rose Rebellion")?.name).toBe("Counterspell");
    expect(r.notFound).toEqual([]);
    expect(r.warnings.join(" ")).toMatch(/another name for Counterspell/);
    const n = calls.length;
    const again = await c.resolveNames(["Wild Rose Rebellion"]);
    expect(again.found.get("Wild Rose Rebellion")?.name).toBe("Counterspell");
    expect(calls.length).toBe(n);
  });
});
