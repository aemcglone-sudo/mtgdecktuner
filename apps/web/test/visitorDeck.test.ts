import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, it, vi } from "vitest";

beforeAll(() => {
  process.env.DB_PATH = join(mkdtempSync(join(tmpdir(), "visitor-")), "t.db");
});
afterAll(() => vi.unstubAllGlobals());

it("loads a Moxfield link as a hidden opponent deck and reuses it for the same link", async () => {
  let calls = 0;
  vi.stubGlobal("fetch", async () => {
    calls++;
    return new Response(JSON.stringify({
      name: "Shrines",
      boards: {
        commanders: { cards: { a: { quantity: 1, card: { name: "Hei Bai, Forest Guardian" } } } },
        mainboard: { cards: { b: { quantity: 98, card: { name: "Plains" } }, c: { quantity: 1, card: { name: "Sol Ring" } } } },
      },
    }), { status: 200 });
  });
  const { visitorDeck } = await import("../lib/moxfield");
  const { listDecks } = await import("../lib/decks");
  const { getDb } = await import("../lib/db");
  const d = await visitorDeck("https://moxfield.com/decks/AbCdEf123");
  expect(d.name).toBe("Shrines (Moxfield)");
  expect(d.text.split("\n")[0]).toBe("1 Hei Bai, Forest Guardian");
  expect(d.settings.visitor?.id).toBe("AbCdEf123");
  expect(listDecks(getDb()).some((x) => x.id === d.id)).toBe(false);
  const again = await visitorDeck("https://www.moxfield.com/decks/AbCdEf123");
  expect(again.id).toBe(d.id);
  expect(calls).toBe(1);
  await expect(visitorDeck("https://example.com/x")).rejects.toThrow(/isn't a Moxfield deck link/);
});
