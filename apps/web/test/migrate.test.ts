import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import { expect, it } from "vitest";
import { openDb } from "../lib/db";
import { SqliteCardCache } from "../lib/sqlite-cache";

it("upgrades an old database and repairs a shadowed name on open", () => {
  const file = join(mkdtempSync(join(tmpdir(), "ct-")), "old.db");
  const old = new Database(file);
  old.exec(`CREATE TABLE cards (oracle_id TEXT PRIMARY KEY, name TEXT NOT NULL, json TEXT NOT NULL, fetched_at TEXT NOT NULL);
            CREATE TABLE card_names (name_key TEXT PRIMARY KEY, oracle_id TEXT NOT NULL);`);
  const card = (oracleId: string, name: string, faces: string[]) =>
    JSON.stringify({ oracleId, name, faces: faces.map((n) => ({ name: n, manaCost: "", typeLine: "", oracleText: "" })), fetchedAt: "2026-11-01T00:00:00Z" });
  old.prepare("INSERT INTO cards VALUES (?, ?, ?, ?)").run("rg", "Rampant Growth", card("rg", "Rampant Growth", []), "2026-11-01T00:00:00Z");
  old.prepare("INSERT INTO cards VALUES (?, ?, ?, ?)").run("sfy", "Studious First-Year // Rampant Growth", card("sfy", "Studious First-Year // Rampant Growth", ["Studious First-Year", "Rampant Growth"]), "2026-11-01T00:00:00Z");
  old.prepare("INSERT INTO card_names VALUES ('rampant growth', 'sfy')").run(); // the bug
  old.close();

  const cache = new SqliteCardCache(openDb(file));
  expect(cache.getByName("Rampant Growth")?.oracleId).toBe("rg");
  expect(cache.getByName("Studious First-Year")?.oracleId).toBe("sfy");
  expect(cache.getByName("Studious First-Year // Rampant Growth")?.oracleId).toBe("sfy");
});
