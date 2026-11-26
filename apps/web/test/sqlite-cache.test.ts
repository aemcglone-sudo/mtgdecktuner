import { describe, expect, it } from "vitest";
import type { Card } from "@commander-tuner/core";
import { openDb } from "../lib/db";
import { SqliteCardCache } from "../lib/sqlite-cache";

const c: Card = {
  id: "1", oracleId: "o1", name: "Delver of Secrets // Insectile Aberration", layout: "transform",
  manaCost: "{U}", cmc: 1, typeLine: "Creature — Human Wizard // Creature — Human Insect", oracleText: "",
  faces: [{ name: "Delver of Secrets", manaCost: "{U}", typeLine: "", oracleText: "" }, { name: "Insectile Aberration", manaCost: "", typeLine: "", oracleText: "" }],
  colors: ["U"], colorIdentity: ["U"], keywords: [], producedMana: [], commanderLegality: "legal",
  gameChanger: false, scryfallUri: "", fetchedAt: "2026-01-01T00:00:00.000Z",
};

describe("SqliteCardCache", () => {
  it("stores and finds cards by full and face names, preserving timestamps", () => {
    const cache = new SqliteCardCache(openDb(":memory:"));
    cache.putMany([c]);
    expect(cache.getByName("delver of secrets")?.oracleId).toBe("o1");
    expect(cache.getByName("Insectile Aberration")?.oracleId).toBe("o1");
    expect(cache.getByName("Delver of Secrets / Insectile Aberration")?.fetchedAt).toBe(c.fetchedAt);
    expect(cache.getByName("nope")).toBeUndefined();
  });
  it("upserts and caches queries", () => {
    const cache = new SqliteCardCache(openDb(":memory:"));
    cache.putMany([c]);
    cache.putMany([{ ...c, fetchedAt: "2026-02-01T00:00:00.000Z" }]);
    expect(cache.getByName("Delver of Secrets")?.fetchedAt).toBe("2026-02-01T00:00:00.000Z");
    cache.putQuery("k", ["a"]);
    expect(cache.getQuery("k")?.value).toEqual(["a"]);
  });
});
