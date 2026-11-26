import type { Card } from "../types";
import { isStale } from "./cache";
import type { ScryfallClient } from "./client";

/**
 * Scryfall Tagger functional tags (`otag:`) used for role classification.
 * Names verified against the live API; nonexistent tags return zero results.
 */
export const ROLE_OTAGS = [
  "ramp",
  "draw",
  "removal",
  "counterspell",
  "sweeper",
  "protection",
  "tutor",
  "extra-turn",
  "win-condition",
] as const;

export type TagMap = Map<string, Set<string>>;

export interface TagLookupResult {
  /** oracleId -> tags the card has (among the tags checked). */
  tags: TagMap;
  /** Cards whose tags could not be fetched; classify them by text only. */
  unavailable: Set<string>;
  warnings: string[];
}

interface CachedTags {
  checked: string[];
  has: string[];
}

const cacheKey = (oracleId: string) => `otags:v1:${oracleId}`;
/** Scryfall truncates queries past ~1000 characters (measured), so chunk by length. */
const MAX_QUERY_CHARS = 950;

function chunkByLength(cards: Card[], prefixLen: number): Card[][] {
  const chunks: Card[][] = [];
  let cur: Card[] = [];
  let len = prefixLen;
  for (const c of cards) {
    const add = `oracleid:${c.oracleId}`.length + 4; // " or "
    if (cur.length && len + add > MAX_QUERY_CHARS) {
      chunks.push(cur);
      cur = [];
      len = prefixLen;
    }
    cur.push(c);
    len += add;
  }
  if (cur.length) chunks.push(cur);
  return chunks;
}

/**
 * Look up which of `tags` each card has, one `otag:X (oracleid:a or ...)` search
 * per tag per chunk. Results are cached per card for the client's refresh window.
 */
export async function fetchCardTags(
  client: ScryfallClient,
  cards: Card[],
  tags: readonly string[] = ROLE_OTAGS,
  maxAgeMs?: number,
): Promise<TagLookupResult> {
  const result: TagMap = new Map();
  const unavailable = new Set<string>();
  const warnings: string[] = [];
  const unique = [...new Map(cards.map((c) => [c.oracleId, c])).values()];
  const need: Card[] = [];

  for (const c of unique) {
    const hit = await client.cache.getQuery?.(cacheKey(c.oracleId));
    const v = hit?.value as CachedTags | undefined;
    if (hit && v && !isStale(hit.fetchedAt, maxAgeMs) && tags.every((t) => v.checked.includes(t))) {
      result.set(c.oracleId, new Set(v.has.filter((t) => tags.includes(t))));
    } else need.push(c);
  }

  const longestTag = Math.max(...tags.map((t) => t.length));
  for (const chunk of chunkByLength(need, `otag:${"x".repeat(longestTag)} ()`.length)) {
    const ids = chunk.map((c) => `oracleid:${c.oracleId}`).join(" or ");
    const has = new Map<string, Set<string>>(chunk.map((c) => [c.oracleId, new Set()]));
    let ok = true;
    for (const tag of tags) {
      try {
        const hits = await client.search(`otag:${tag} (${ids})`, { maxResults: chunk.length + 10, order: "name", noQueryCache: true });
        for (const h of hits) has.get(h.oracleId)?.add(tag);
      } catch (err) {
        ok = false;
        warnings.push(`Tagger lookup otag:${tag} failed for ${chunk.length} card(s): ${(err as Error).message}`);
      }
    }
    for (const c of chunk) {
      if (!ok) {
        unavailable.add(c.oracleId);
        continue;
      }
      const set = has.get(c.oracleId)!;
      result.set(c.oracleId, set);
      await client.cache.putQuery?.(cacheKey(c.oracleId), { checked: [...tags], has: [...set] } satisfies CachedTags);
    }
  }
  return { tags: result, unavailable, warnings };
}
