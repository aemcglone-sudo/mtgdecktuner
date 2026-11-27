import { expect, it } from "vitest";
import Database from "better-sqlite3";
import { DB_VERSION, getDb } from "../lib/db";

it("reopens a connection left over from older code, so new tables exist after a live reload", () => {
  process.env.DB_PATH = ":memory:";
  const g = globalThis as unknown as { __ctDb?: Database.Database; __ctDbVersion?: string | number };
  // A connection opened by older code: no deck_versions/primers tables, old version key.
  const stale = new Database(":memory:");
  stale.exec("CREATE TABLE decks (id INTEGER PRIMARY KEY)");
  g.__ctDb = stale;
  g.__ctDbVersion = 2;
  const db = getDb();
  expect(db).not.toBe(stale);
  expect(g.__ctDbVersion).toBe(DB_VERSION);
  const tables = (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as Array<{ name: string }>).map((t) => t.name);
  expect(tables).toEqual(expect.arrayContaining(["deck_versions", "primers", "suggestions", "cards"]));
  expect(getDb()).toBe(db); // stable once current
});
