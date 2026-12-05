import type { Card } from "../types";
import { nameKeys, normalizeName } from "../names";
import { type CardCache, DEFAULT_MAX_AGE_MS, isStale, MemoryCardCache } from "./cache";
import { normalizeScryfallCard, type ScryfallCardJson } from "./normalize";

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

export interface ScryfallClientOptions {
  /** Descriptive User-Agent, required by Scryfall's API policy. */
  userAgent: string;
  cache?: CardCache;
  fetch?: FetchLike;
  baseUrl?: string;
  /** Minimum gap between requests. Scryfall asks for 50-100 ms; we default to 100. */
  minIntervalMs?: number;
  /**
   * Minimum gap for Scryfall's more expensive endpoints (search, named, collection, random),
   * which answer bursts with HTTP 429 and a 60 s Retry-After. Default 500 ms (2 per second).
   */
  slowIntervalMs?: number;
  maxAgeMs?: number;
  maxRetries?: number;
  sleep?: (ms: number) => Promise<void>;
}

export class ScryfallError extends Error {
  constructor(message: string, readonly status?: number, readonly details?: unknown) {
    super(message);
    this.name = "ScryfallError";
  }
}

export interface ResolveResult {
  /** Keyed by the name exactly as passed in. */
  found: Map<string, Card>;
  notFound: string[];
  /** Non-fatal problems (network errors, stale data served). Results are partial when non-empty. */
  warnings: string[];
}

const BATCH = 75;
const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export class ScryfallClient {
  readonly cache: CardCache;
  private readonly fetchImpl: FetchLike;
  private readonly baseUrl: string;
  private readonly minIntervalMs: number;
  private readonly maxAgeMs: number;
  private readonly maxRetries: number;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly userAgent: string;
  /** Serializes requests so the spacing rule holds even under concurrent callers. */
  private queue: Promise<unknown> = Promise.resolve();
  private lastRequestAt = 0;
  private lastSlowRequestAt = 0;
  private readonly slowIntervalMs: number;

  constructor(opts: ScryfallClientOptions) {
    if (!opts.userAgent?.trim()) throw new Error("ScryfallClient requires a descriptive userAgent");
    this.userAgent = opts.userAgent;
    this.cache = opts.cache ?? new MemoryCardCache();
    this.fetchImpl = opts.fetch ?? ((u, i) => fetch(u, i));
    this.baseUrl = (opts.baseUrl ?? "https://api.scryfall.com").replace(/\/$/, "");
    this.minIntervalMs = Math.max(100, opts.minIntervalMs ?? 100);
    this.slowIntervalMs = Math.max(this.minIntervalMs, opts.slowIntervalMs ?? 500);
    this.maxAgeMs = opts.maxAgeMs ?? DEFAULT_MAX_AGE_MS;
    this.maxRetries = opts.maxRetries ?? 3;
    this.sleep = opts.sleep ?? defaultSleep;
  }

  /** Low-level request with spacing, headers and retry on 429/5xx. */
  async request<T>(pathOrUrl: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
    const url = pathOrUrl.startsWith("http") ? pathOrUrl : `${this.baseUrl}${pathOrUrl}`;
    const slow = /\/cards\/(search|named|collection|random)\b/.test(url);
    const run = async (): Promise<T> => {
      for (let attempt = 0; ; attempt++) {
        const due = Math.max(this.lastRequestAt + this.minIntervalMs, slow ? this.lastSlowRequestAt + this.slowIntervalMs : 0);
        const wait = due - Date.now();
        if (wait > 0) await this.sleep(wait);
        this.lastRequestAt = Date.now();
        if (slow) this.lastSlowRequestAt = this.lastRequestAt;
        let res: Response;
        try {
          res = await this.fetchImpl(url, {
            method: init.method ?? "GET",
            headers: {
              "User-Agent": this.userAgent,
              Accept: "application/json",
              ...(init.body !== undefined ? { "Content-Type": "application/json" } : {}),
            },
            body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
            // A stalled connection would otherwise hold the whole analysis for minutes.
            signal: AbortSignal.timeout(30_000),
          });
        } catch (err) {
          if (attempt < this.maxRetries) {
            await this.sleep(500 * 2 ** attempt);
            continue;
          }
          throw new ScryfallError(`Network error calling Scryfall: ${(err as Error).message}`);
        }
        if (res.status === 429 || res.status >= 500) {
          if (attempt < this.maxRetries) {
            const retryAfter = Number(res.headers.get("retry-after"));
            await this.sleep(Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : 1000 * 2 ** attempt);
            continue;
          }
        }
        const json = (await res.json().catch(() => undefined)) as any;
        if (!res.ok) {
          throw new ScryfallError(json?.details ?? `Scryfall HTTP ${res.status}`, res.status, json);
        }
        return json as T;
      }
    };
    const p = this.queue.then(run, run);
    this.queue = p.catch(() => undefined);
    return p;
  }

  /**
   * Resolve card names via the cache, then POST /cards/collection in batches of 75.
   * Stale cache entries are refreshed; if the refresh fails the stale copy is used
   * and a warning is returned.
   */
  async resolveNames(names: string[]): Promise<ResolveResult> {
    const found = new Map<string, Card>();
    const warnings: string[] = [];
    const stale = new Map<string, Card>();
    const toFetch: string[] = [];

    for (const name of new Set(names)) {
      const cached = await this.cache.getByName(name);
      // Cards cached before prices were stored are refreshed once.
      if (cached && !isStale(cached.fetchedAt, this.maxAgeMs) && "priceUsd" in cached) found.set(name, cached);
      else {
        if (cached) stale.set(name, cached);
        toFetch.push(name);
      }
    }

    const notFoundSet = new Set<string>();
    for (let i = 0; i < toFetch.length; i += BATCH) {
      const batch = toFetch.slice(i, i + BATCH);
      try {
        const res = await this.request<{ data: ScryfallCardJson[]; not_found: Array<{ name?: string }> }>(
          "/cards/collection",
          // Scryfall's collection endpoint matches front-face names; send the
          // front face of "A // B" so split and double-faced cards always resolve.
          { method: "POST", body: { identifiers: batch.map((n) => ({ name: frontFace(n) })) } },
        );
        const now = new Date().toISOString();
        const cards = res.data.map((j) => normalizeScryfallCard(j, now));
        await this.cache.putMany(cards);
        const index = new Map<string, Card>();
        for (const c of cards) for (const k of nameKeys(c)) index.set(k, c);
        for (const n of batch) {
          const c = index.get(normalizeName(n)) ?? index.get(normalizeName(frontFace(n)));
          if (c) found.set(n, c);
          else notFoundSet.add(n);
        }
      } catch (err) {
        warnings.push(`Scryfall lookup failed for ${batch.length} card(s): ${(err as Error).message}`);
        for (const n of batch) {
          const s = stale.get(n);
          if (s) {
            found.set(n, s);
            warnings.push(`Using cached data older than the refresh window for "${n}".`);
          } else notFoundSet.add(n);
        }
      }
    }
    return { found, notFound: names.filter((n) => notFoundSet.has(n)), warnings };
  }

  /** Fuzzy suggestions for an unresolved name: Scryfall's fuzzy match first, then autocomplete. */
  async suggest(name: string, limit = 5): Promise<string[]> {
    const out: string[] = [];
    try {
      const c = await this.request<ScryfallCardJson>(`/cards/named?fuzzy=${encodeURIComponent(name)}`);
      out.push(c.name);
    } catch {
      /* ambiguous or not found; fall through to autocomplete */
    }
    // Autocomplete is prefix-based, so typos late in the name (swapped letters)
    // need a shorter prefix. Try the full name, then progressively shorter ones.
    const trimmed = name.trim();
    const prefixes = [trimmed, trimmed.slice(0, Math.max(3, trimmed.length - 2)), trimmed.slice(0, Math.max(3, Math.ceil(trimmed.length / 2)))];
    const candidates: string[] = [];
    for (const q of [...new Set(prefixes)]) {
      if (out.length + candidates.length >= limit * 2) break;
      try {
        const ac = await this.request<{ data: string[] }>(`/cards/autocomplete?q=${encodeURIComponent(q)}`);
        for (const n of ac.data) if (!isArtSeriesName(n) && !candidates.includes(n)) candidates.push(n);
      } catch {
        /* ignore */
      }
    }
    const target = normalizeName(name);
    candidates.sort((a, b) => editDistance(normalizeName(a), target) - editDistance(normalizeName(b), target));
    for (const n of candidates) if (!out.includes(n)) out.push(n);
    return out.slice(0, limit);
  }

  /** Card-name autocomplete (prefix match), with art-series duplicates removed. */
  async autocomplete(q: string): Promise<string[]> {
    if (q.trim().length < 2) return [];
    const res = await this.request<{ data: string[] }>(`/cards/autocomplete?q=${encodeURIComponent(q.trim())}`);
    return res.data.filter((n) => !isArtSeriesName(n));
  }

  /** Run a Scryfall search query, following pagination up to `maxResults`. Results are cached. */
  async search(
    query: string,
    opts: { maxResults?: number; order?: string; cacheKey?: string; noQueryCache?: boolean } = {},
  ): Promise<Card[]> {
    const maxResults = opts.maxResults ?? 175;
    const key = opts.cacheKey ?? `search:${opts.order ?? ""}:${maxResults}:${query}`;
    const hit = opts.noQueryCache ? undefined : await this.cache.getQuery?.(key);
    if (hit && !isStale(hit.fetchedAt, this.maxAgeMs)) return hit.value as Card[];

    const params = new URLSearchParams({ q: query, unique: "cards", order: opts.order ?? "edhrec" });
    let url: string | undefined = `/cards/search?${params}`;
    const cards: Card[] = [];
    try {
      while (url && cards.length < maxResults) {
        const page: { data: ScryfallCardJson[]; has_more: boolean; next_page?: string } =
          await this.request(url);
        const now = new Date().toISOString();
        cards.push(...page.data.map((j) => normalizeScryfallCard(j, now)));
        url = page.has_more ? page.next_page : undefined;
      }
    } catch (err) {
      // Scryfall returns 404 for a query with zero matches.
      if (err instanceof ScryfallError && err.status === 404) return [];
      if (hit) return hit.value as Card[];
      throw err;
    }
    const result = cards.slice(0, maxResults);
    await this.cache.putMany(result);
    if (!opts.noQueryCache) await this.cache.putQuery?.(key, result);
    return result;
  }

  /**
   * Every card on MTG Arena that also exists in paper (Arena-only digital cards are left out: the
   * simulator doesn't know them), as normalized names, including each face of double-faced cards.
   * About 80 pages of results, so it's cached for the usual week.
   */
  async arenaNames(onPage?: (done: number, total: number) => void): Promise<Set<string>> {
    const key = "arena-names";
    const hit = await this.cache.getQuery?.(key);
    if (hit && !isStale(hit.fetchedAt, this.maxAgeMs)) return new Set(hit.value as string[]);
    const params = new URLSearchParams({ q: "game:arena game:paper", unique: "cards", order: "name" });
    let url: string | undefined = `/cards/search?${params}`;
    const names = new Set<string>();
    let total = 0;
    let seen = 0;
    try {
      while (url) {
        const page: { data: ScryfallCardJson[]; has_more: boolean; next_page?: string; total_cards?: number } = await this.request(url);
        total = page.total_cards ?? total;
        for (const j of page.data) {
          names.add(normalizeName(j.name));
          for (const f of j.card_faces ?? []) names.add(normalizeName(f.name));
        }
        seen += page.data.length;
        onPage?.(seen, total);
        url = page.has_more ? page.next_page : undefined;
      }
    } catch (err) {
      if (hit) return new Set(hit.value as string[]);
      throw err;
    }
    await this.cache.putQuery?.(key, [...names]);
    return names;
  }

  /** The current Game Changer list, fetched from Scryfall (never hard-coded). */
  async gameChangers(): Promise<Card[]> {
    return this.search("is:gamechanger", { maxResults: 500, order: "name", cacheKey: "gamechangers" });
  }
}

export function frontFace(name: string): string {
  const i = name.indexOf("/");
  return i === -1 ? name.trim() : name.slice(0, i).trim();
}

/** Art-series cards are named "X // X"; they are never deck cards. */
const isArtSeriesName = (n: string) => {
  const parts = n.split(" // ");
  return parts.length === 2 && parts[0] === parts[1];
};

export function editDistance(a: string, b: string): number {
  const dp = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let prev = dp[0]!;
    dp[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = dp[j]!;
      dp[j] = Math.min(dp[j]! + 1, dp[j - 1]! + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = tmp;
    }
  }
  return dp[b.length]!;
}
