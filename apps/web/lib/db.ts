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
CREATE TABLE IF NOT EXISTS swap_ledger (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  deck_id    INTEGER NOT NULL REFERENCES decks(id) ON DELETE CASCADE,
  json       TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS version_tests (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  deck_id    INTEGER NOT NULL REFERENCES decks(id) ON DELETE CASCADE,
  json       TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS deck_autotune (
  deck_id    INTEGER PRIMARY KEY REFERENCES decks(id) ON DELETE CASCADE,
  json       TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS deck_autotest (
  deck_id    INTEGER PRIMARY KEY REFERENCES decks(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS deck_measures (
  deck_id    INTEGER PRIMARY KEY REFERENCES decks(id) ON DELETE CASCADE,
  updated_at TEXT NOT NULL,
  json       TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS sim_series (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  deck_id    INTEGER NOT NULL REFERENCES decks(id) ON DELETE CASCADE,
  json       TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS deck_benchmarks (
  deck_id    INTEGER PRIMARY KEY REFERENCES decks(id) ON DELETE CASCADE,
  json       TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS deck_printings (
  deck_id    INTEGER NOT NULL REFERENCES decks(id) ON DELETE CASCADE,
  card_name  TEXT NOT NULL,
  json       TEXT NOT NULL,
  PRIMARY KEY (deck_id, card_name)
);
CREATE TABLE IF NOT EXISTS deck_brackets (
  deck_id    INTEGER PRIMARY KEY REFERENCES decks(id) ON DELETE CASCADE,
  version    TEXT NOT NULL,
  json       TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS deck_summaries (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  deck_id    INTEGER NOT NULL REFERENCES decks(id) ON DELETE CASCADE,
  key        TEXT NOT NULL,
  json       TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS primers (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  deck_id    INTEGER NOT NULL REFERENCES decks(id) ON DELETE CASCADE,
  markdown   TEXT NOT NULL,
  meta       TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS builds (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  deck_id    INTEGER NOT NULL REFERENCES decks(id) ON DELETE CASCADE,
  json       TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS sims (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  deck_id    INTEGER NOT NULL REFERENCES decks(id) ON DELETE CASCADE,
  json       TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS sim_games (
  sim_id     INTEGER NOT NULL REFERENCES sims(id) ON DELETE CASCADE,
  game       INTEGER NOT NULL,
  json       TEXT NOT NULL,
  PRIMARY KEY (sim_id, game)
);
CREATE TABLE IF NOT EXISTS sim_win_styles (
  sim_id     INTEGER PRIMARY KEY REFERENCES sims(id) ON DELETE CASCADE,
  games      INTEGER NOT NULL,
  json       TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS played_games (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  deck_id    INTEGER NOT NULL REFERENCES decks(id) ON DELETE CASCADE,
  json       TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS app_settings (
  key        TEXT PRIMARY KEY,
  value      TEXT NOT NULL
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

/** Bump when migrate() changes. Schema changes are detected automatically (see SCHEMA_KEY). */
const MIGRATIONS_VERSION = 2;

/**
 * Identifies the schema + migrations this code expects. A live-reloaded dev server keeps its old
 * connection; when this key changes, getDb() reopens it so new tables are created and migrations run.
 */
export const DB_VERSION = `${MIGRATIONS_VERSION}:${hashString(SCHEMA)}`;

function hashString(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16);
}
const g = globalThis as unknown as { __ctDb?: DB; __ctDbVersion?: string | number };
/** One connection per server process (survives Next dev hot reloads). */
export function getDb(): DB {
  if (g.__ctDb && g.__ctDbVersion !== DB_VERSION) {
    g.__ctDb.close();
    g.__ctDb = undefined;
  }
  g.__ctDbVersion = DB_VERSION;
  return (g.__ctDb ??= openDb());
}

/** Small app-wide settings chosen in the UI (e.g. which Forge install to use). */
export function getSetting(key: string): string | undefined {
  return (getDb().prepare("SELECT value FROM app_settings WHERE key = ?").get(key) as { value: string } | undefined)?.value;
}
export function setSetting(key: string, value: string | null): void {
  if (value === null) getDb().prepare("DELETE FROM app_settings WHERE key = ?").run(key);
  else getDb().prepare("INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key, value);
}
