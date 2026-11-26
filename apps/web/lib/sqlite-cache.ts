import { type Card, type CardCache, nameKeys, normalizeName } from "@commander-tuner/core";
import type { DB } from "./db";

/** SQLite-backed card cache. Every card is indexed under its full and face names. */
export class SqliteCardCache implements CardCache {
  constructor(private db: DB) {}

  getByName(name: string): Card | undefined {
    const row = this.db
      .prepare("SELECT c.json FROM card_names n JOIN cards c ON c.oracle_id = n.oracle_id WHERE n.name_key = ?")
      .get(normalizeName(name)) as { json: string } | undefined;
    return row ? (JSON.parse(row.json) as Card) : undefined;
  }

  putMany(cards: Card[]): void {
    const upsert = this.db.prepare(
      "INSERT INTO cards (oracle_id, name, json, fetched_at) VALUES (?, ?, ?, ?) ON CONFLICT(oracle_id) DO UPDATE SET name=excluded.name, json=excluded.json, fetched_at=excluded.fetched_at",
    );
    const index = this.db.prepare("INSERT OR REPLACE INTO card_names (name_key, oracle_id) VALUES (?, ?)");
    this.db.transaction((cs: Card[]) => {
      for (const c of cs) {
        upsert.run(c.oracleId, c.name, JSON.stringify(c), c.fetchedAt);
        for (const k of nameKeys(c)) index.run(k, c.oracleId);
      }
    })(cards);
  }

  getQuery(key: string) {
    const row = this.db.prepare("SELECT json, fetched_at FROM query_cache WHERE key = ?").get(key) as
      | { json: string; fetched_at: string }
      | undefined;
    return row ? { value: JSON.parse(row.json) as unknown, fetchedAt: row.fetched_at } : undefined;
  }

  putQuery(key: string, value: unknown) {
    this.db
      .prepare("INSERT OR REPLACE INTO query_cache (key, json, fetched_at) VALUES (?, ?, ?)")
      .run(key, JSON.stringify(value), new Date().toISOString());
  }
}
