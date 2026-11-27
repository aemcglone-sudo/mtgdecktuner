import Database from "better-sqlite3";
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";

export type DB = Database.Database;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS cards (
  oracle_id  TEXT PRIMARY KEY,
  name       TEXT NOT NULL,
  json       TEXT NOT NULL,
  fetched_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS card_names (
  name_key  TEXT PRIMARY KEY,
  oracle_id TEXT NOT NULL REFERENCES cards(oracle_id) ON DELETE CASCADE,
  is_full   INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS decks (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  name       TEXT NOT NULL,
  text       TEXT NOT NULL,
  settings   TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS suggestions (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  deck_id    INTEGER NOT NULL REFERENCES decks(id) ON DELETE CASCADE,
  json       TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS deck_versions (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  deck_id    INTEGER NOT NULL REFERENCES decks(id) ON DELETE CASCADE,
  number     INTEGER NOT NULL,
  label      TEXT NOT NULL,
  text       TEXT NOT NULL,
  settings   TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS primers (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  deck_id    INTEGER NOT NULL REFERENCES decks(id) ON DELETE CASCADE,
  markdown   TEXT NOT NULL,
  meta       TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS query_cache (
  key        TEXT PRIMARY KEY,
  json       TEXT NOT NULL,
  fetched_at TEXT NOT NULL
);
`;

export function openDb(path = process.env.DB_PATH ?? "./data/commander-tuner.db"): DB {
  if (path !== ":memory:") mkdirSync(dirname(resolve(/* turbopackIgnore: true */ path)), { recursive: true });
  const db = new Database(path);
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");
  db.exec(SCHEMA);
  migrate(db);
  return db;
}

/**
 * v2: card_names gained is_full, and the index is rebuilt so a face name ("Rampant Growth" on
 * "Studious First-Year // Rampant Growth") no longer shadows the real card with that full name.
 */
function migrate(db: DB) {
  const cols = db.prepare("PRAGMA table_info(card_names)").all() as Array<{ name: string }>;
  if (cols.some((c) => c.name === "is_full")) return;
  db.exec("ALTER TABLE card_names ADD COLUMN is_full INTEGER NOT NULL DEFAULT 0");
  rebuildNameIndex(db);
}

export function rebuildNameIndex(db: DB) {
  const rows = db.prepare("SELECT oracle_id, name, json FROM cards").all() as Array<{ oracle_id: string; name: string; json: string }>;
  const norm = (s: string) =>
    s.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[\u2018\u2019\u02bc]/g, "'").replace(/\s*\/\/?\s*/g, " // ").replace(/\s+/g, " ").trim().toLowerCase();
  const put = db.prepare("INSERT OR REPLACE INTO card_names (name_key, oracle_id, is_full) VALUES (?, ?, ?)");
  db.transaction(() => {
    db.exec("DELETE FROM card_names");
    // Faces first, then full names, so a full name always ends up winning its key.
    for (const r of rows) for (const f of (JSON.parse(r.json) as { faces: Array<{ name: string }> }).faces) put.run(norm(f.name), r.oracle_id, 0);
    for (const r of rows) put.run(norm(r.name), r.oracle_id, 1);
  })();
}

/** Bump when the schema or migrations change, so a live-reloaded dev server reopens (and migrates). */
export const DB_VERSION = 2;
const g = globalThis as unknown as { __ctDb?: DB; __ctDbVersion?: number };
/** One connection per server process (survives Next dev hot reloads). */
export function getDb(): DB {
  if (g.__ctDb && g.__ctDbVersion !== DB_VERSION) {
    g.__ctDb.close();
    g.__ctDb = undefined;
  }
  g.__ctDbVersion = DB_VERSION;
  return (g.__ctDb ??= openDb());
}
