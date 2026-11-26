import type { Card } from "../types";
import { isFullNameKey, nameKeys, normalizeName } from "../names";

export const DEFAULT_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * Storage for fetched cards. The core ships an in-memory implementation;
 * the web app provides a SQLite one. Implementations index each card under
 * every key from `nameKeys` so "Front" and "Front // Back" both hit.
 */
export interface CardCache {
  getByName(name: string): Card | undefined | Promise<Card | undefined>;
  putMany(cards: Card[]): void | Promise<void>;
  /** Generic JSON cache for search results (e.g. the Game Changer list). */
  getQuery?(key: string): { value: unknown; fetchedAt: string } | undefined | Promise<{ value: unknown; fetchedAt: string } | undefined>;
  putQuery?(key: string, value: unknown): void | Promise<void>;
}

export function isStale(fetchedAt: string, maxAgeMs = DEFAULT_MAX_AGE_MS, now = Date.now()): boolean {
  const t = Date.parse(fetchedAt);
  return Number.isNaN(t) || now - t > maxAgeMs;
}

export class MemoryCardCache implements CardCache {
  private byName = new Map<string, Card>();
  private queries = new Map<string, { value: unknown; fetchedAt: string }>();

  constructor(cards: Card[] = []) {
    this.putMany(cards);
  }
  getByName(name: string) {
    return this.byName.get(normalizeName(name));
  }
  putMany(cards: Card[]) {
    for (const c of cards) {
      for (const k of nameKeys(c)) {
        const existing = this.byName.get(k);
        // A face name never replaces another card that has this exact full name.
        if (existing && existing.oracleId !== c.oracleId && isFullNameKey(existing, k) && !isFullNameKey(c, k)) continue;
        this.byName.set(k, c);
      }
    }
  }
  getQuery(key: string) {
    return this.queries.get(key);
  }
  putQuery(key: string, value: unknown) {
    this.queries.set(key, { value, fetchedAt: new Date().toISOString() });
  }
  all(): Card[] {
    return [...new Map([...this.byName.values()].map((c) => [c.oracleId, c])).values()];
  }
}
