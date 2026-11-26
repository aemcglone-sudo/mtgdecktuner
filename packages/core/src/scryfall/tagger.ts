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

/** Exact-name clauses are ~3x shorter than oracle ids; fall back to the id for names with quotes. */
const clause = (c: Card) => (c.name.includes('"') ? `oracleid:${c.oracleId}` : `!"${c.name}"`);

function chunkByLength(cards: Card[], prefixLen: number): Card[][] {
  const chunks: Card[][] = [];
  let cur: Card[] = [];
  let len = prefixLen;
  for (const c of cards) {
    const add = clause(c).length + 4; // " or "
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
 * Look up which of `tags` each card has. Two passes keep the request count low
 * (Scryfall rate-limits search bursts):
 *  1. one `(otag:a or otag:b ...) (cards)` query per chunk finds cards with any tag;
 *  2. one `otag:X (cards)` query per tag, only over the cards found in pass 1.
 * Results are matched by oracle id and cached per card for the client's refresh window.
 */
export async function fetchCardTags(
  client: ScryfallClient,
  cards: Card[],
  tags: readonly string[] = ROLE_OTAGS,
  maxAgeMs?: number,
  /** Called after each Scryfall request with requests done and the current total. */
  onProgress?: (done: number, total: number) => void,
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
  if (!need.length) return { tags: result, unavailable, warnings };

  const longestTag = Math.max(...tags.map((t) => t.length));
  const anyTag = `(${tags.map((t) => `otag:${t}`).join(" or ")})`;
  const pass1 = chunkByLength(need, anyTag.length + 3);
  // Until pass 1 finishes, assume every card is tagged (an upper bound); the total shrinks after.
  let total = pass1.length + chunkByLength(need, `otag:${"x".repeat(longestTag)} ()`.length).length * tags.length;
  let done = 0;
  onProgress?.(done, total);
  const search = async (q: string, n: number) => {
    try {
      return await client.search(q, { maxResults: n + 25, order: "name", noQueryCache: true });
    } finally {
      onProgress?.(++done, total);
    }
  };
  const has = new Map<string, Set<string>>(need.map((c) => [c.oracleId, new Set()]));
  const failed = new Set<string>();

  // Pass 1: which cards have any of the tags?
  const tagged: Card[] = [];
  for (const chunk of pass1) {
    try {
      const hits = new Set((await search(`${anyTag} (${chunk.map(clause).join(" or ")})`, chunk.length)).map((h) => h.oracleId));
      for (const c of chunk) if (hits.has(c.oracleId)) tagged.push(c);
    } catch (err) {
      for (const c of chunk) failed.add(c.oracleId);
      warnings.push(`Tagger lookup failed for ${chunk.length} card(s): ${(err as Error).message}`);
    }
  }

  // Pass 2: which tags exactly, only for cards that have some.
  const pass2 = chunkByLength(tagged, `otag:${"x".repeat(longestTag)} ()`.length);
  total = pass1.length + pass2.length * tags.length;
  onProgress?.(done, total);
  for (const chunk of pass2) {
    const ids = chunk.map(clause).join(" or ");
    for (const tag of tags) {
      try {
        for (const h of await search(`otag:${tag} (${ids})`, chunk.length)) has.get(h.oracleId)?.add(tag);
      } catch (err) {
        for (const c of chunk) failed.add(c.oracleId);
        warnings.push(`Tagger lookup otag:${tag} failed for ${chunk.length} card(s): ${(err as Error).message}`);
      }
    }
  }

  for (const c of need) {
    if (failed.has(c.oracleId)) {
      unavailable.add(c.oracleId);
      continue;
    }
    const set = has.get(c.oracleId)!;
    result.set(c.oracleId, set);
    await client.cache.putQuery?.(cacheKey(c.oracleId), { checked: [...tags], has: [...set] } satisfies CachedTags);
  }
  return { tags: result, unavailable, warnings };
}
