import { describe, expect, it } from "vitest";
import type { Card } from "@commander-tuner/core";
import { openDb, rebuildNameIndex } from "../lib/db";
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

describe("SqliteCardCache name priority", () => {
  const real: Card = { ...c, oracleId: "rg", name: "Rampant Growth", faces: [] };
  const other: Card = { ...c, oracleId: "sfy", name: "Studious First-Year // Rampant Growth", faces: [{ ...c.faces[0]!, name: "Studious First-Year" }, { ...c.faces[1]!, name: "Rampant Growth" }] };
  it("a face name never shadows another card's full name, in either order", () => {
    for (const order of [[real, other], [other, real]]) {
      const cache = new SqliteCardCache(openDb(":memory:"));
      for (const x of order) cache.putMany([x]);
      expect(cache.getByName("Rampant Growth")?.oracleId).toBe("rg");
      expect(cache.getByName("Studious First-Year")?.oracleId).toBe("sfy");
    }
  });
  it("repairs an old index where a face name had overwritten the real card", () => {
    const db = openDb(":memory:");
    const cache = new SqliteCardCache(db);
    cache.putMany([real, other]);
    db.prepare("UPDATE card_names SET oracle_id = 'sfy', is_full = 0 WHERE name_key = 'rampant growth'").run(); // the old bug
    expect(cache.getByName("Rampant Growth")?.oracleId).toBe("sfy");
    rebuildNameIndex(db);
    expect(cache.getByName("Rampant Growth")?.oracleId).toBe("rg");
  });
});
