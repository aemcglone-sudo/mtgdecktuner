import type { CardCache } from "../scryfall/cache";
import { isStale } from "../scryfall/cache";
import type { FetchLike } from "../scryfall/client";

/** Commander Spellbook's bracket tags (from its API schema). These are Spellbook's labels, not Bracket numbers. */
export const SPELLBOOK_BRACKET_LABELS: Record<string, string> = {
  R: "Ruthless",
  S: "Spicy",
  P: "Powerful",
  O: "Oddball",
  C: "Core",
  E: "Exhibition",
  B: "Banned",
};

export interface SpellbookCombo {
  id: string;
  url: string;
  /** Deck cards the combo uses (Spellbook's card names). */
  cards: string[];
  /** Other requirements, e.g. "a way to gain life" or a template like "an untapper". */
  requires: string[];
  produces: string[];
  description: string;
  prerequisites: string;
  manaNeeded: string;
  bracketTag: string;
  bracketLabel: string;
  /** Spellbook's classification of how this combo counts for brackets. */
  twoCard: "definitely" | "arguably" | "no";
  relevant: boolean;
  borderlineRelevant: boolean;
  extraTurn: boolean;
  massLandDenial: boolean;
  lock: boolean;
}

export interface SpellbookCardFlags {
  name: string;
  gameChanger: boolean;
  massLandDenial: boolean;
  extraTurn: boolean;
  banned: boolean;
}

export interface SpellbookEstimate {
  /** Spellbook's own estimate for the whole deck. */
  bracketTag: string;
  bracketLabel: string;
  combos: SpellbookCombo[];
  cards: SpellbookCardFlags[];
  fetchedAt: string;
}

/* eslint-disable @typescript-eslint/no-explicit-any */
export function normalizeEstimate(raw: any, fetchedAt = new Date().toISOString()): SpellbookEstimate {
  const combos: SpellbookCombo[] = (raw.combos ?? []).map((cv: any) => {
    const v = cv.combo ?? {};
    const tag = String(v.bracketTag ?? "");
    return {
      id: String(v.id),
      url: `https://commanderspellbook.com/combo/${v.id}/`,
      cards: (v.uses ?? []).map((u: any) => u.card?.name).filter(Boolean),
      requires: (v.requires ?? []).map((r: any) => r.template?.name).filter(Boolean),
      produces: (v.produces ?? []).map((p: any) => p.feature?.name).filter(Boolean),
      description: v.description ?? "",
      prerequisites: [v.easyPrerequisites, v.notablePrerequisites].filter(Boolean).join("\n"),
      manaNeeded: v.manaNeeded ?? "",
      bracketTag: tag,
      bracketLabel: SPELLBOOK_BRACKET_LABELS[tag] ?? tag,
      twoCard: cv.definitelyTwoCard ? "definitely" : cv.arguablyTwoCard ? "arguably" : "no",
      relevant: !!cv.relevant,
      borderlineRelevant: !!cv.borderlineRelevant,
      extraTurn: !!cv.extraTurn,
      massLandDenial: !!cv.massLandDenial,
      lock: !!cv.lock,
    };
  });
  const cards: SpellbookCardFlags[] = (raw.cards ?? []).map((c: any) => ({
    name: c.card?.name,
    gameChanger: !!c.gameChanger,
    massLandDenial: !!c.massLandDenial,
    extraTurn: !!c.extraTurn,
    banned: !!c.banned,
  }));
  const tag = String(raw.bracketTag ?? "");
  return { bracketTag: tag, bracketLabel: SPELLBOOK_BRACKET_LABELS[tag] ?? tag, combos, cards, fetchedAt };
}
/* eslint-enable @typescript-eslint/no-explicit-any */

/** A combo the deck is one card away from (Commander Spellbook's "almost included"). */
export interface NearCombo {
  id: string;
  url: string;
  cards: string[];
  /** The card(s) the deck lacks. */
  missing: string[];
  requires: string[];
  produces: string[];
  manaNeeded: string;
  bracketTag: string;
  bracketLabel: string;
  /** How many decks on EDHREC run this combo (Spellbook's popularity figure). */
  popularity: number;
}

export interface FoundCombos {
  /** Combos fully in the deck (only their ids and cards; the bracket estimate has the details). */
  included: Array<{ id: string; cards: string[] }>;
  /** Combos one card away, within the deck's colors. */
  almost: NearCombo[];
  fetchedAt: string;
}

/* eslint-disable @typescript-eslint/no-explicit-any */
export function normalizeFound(raw: any, deckNames: string[], fetchedAt = new Date().toISOString()): FoundCombos {
  const r = raw?.results ?? raw ?? {};
  const have = new Set(deckNames);
  const cardsOf = (v: any): string[] => (v.uses ?? []).map((u: any) => u.card?.name).filter(Boolean);
  return {
    included: (r.included ?? []).map((v: any) => ({ id: String(v.id), cards: cardsOf(v) })),
    almost: (r.almostIncluded ?? []).map((v: any) => {
      const cards = cardsOf(v);
      const tag = String(v.bracketTag ?? "");
      return {
        id: String(v.id),
        url: `https://commanderspellbook.com/combo/${v.id}/`,
        cards,
        missing: cards.filter((n) => !have.has(n)),
        requires: (v.requires ?? []).map((x: any) => x.template?.name).filter(Boolean),
        produces: (v.produces ?? []).map((x: any) => x.feature?.name).filter(Boolean),
        manaNeeded: v.manaNeeded ?? "",
        bracketTag: tag,
        bracketLabel: SPELLBOOK_BRACKET_LABELS[tag] ?? tag,
        popularity: Number(v.popularity) || 0,
      };
    }),
    fetchedAt,
  };
}
/* eslint-enable @typescript-eslint/no-explicit-any */

/**
 * The near-miss combos worth showing, best first: ones that use more of the deck (especially the
 * cards your plan is built on) rank above generic two-card pairs with a staple like Sol Ring.
 */
export function rankNearCombos(almost: NearCombo[], focus: Iterable<string> = [], max = 8): NearCombo[] {
  const f = new Set(focus);
  const score = (c: NearCombo) => {
    const used = c.cards.filter((n) => !c.missing.includes(n));
    return used.length * 3 + used.filter((n) => f.has(n)).length * 4 + Math.log10(c.popularity + 1);
  };
  return almost
    .filter((c) => c.missing.length === 1 && c.bracketTag !== "B" && c.cards.length > c.missing.length)
    .sort((a, b) => score(b) - score(a))
    .slice(0, max);
}

/** Small stable hash (FNV-1a) for cache keys; no crypto dependency so the core stays portable. */
export function hashKey(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, "0") + s.length.toString(16);
}

export interface SpellbookClientOptions {
  userAgent: string;
  cache?: CardCache;
  fetch?: FetchLike;
  baseUrl?: string;
  minIntervalMs?: number;
  /** Combo data changes slowly; default 1 day. */
  maxAgeMs?: number;
  sleep?: (ms: number) => Promise<void>;
}

/** Client for Commander Spellbook's public API (combo detection and bracket classification). */
export class SpellbookClient {
  private readonly opts: Required<Omit<SpellbookClientOptions, "cache">> & { cache?: CardCache };
  private queue: Promise<unknown> = Promise.resolve();
  private last = 0;

  constructor(opts: SpellbookClientOptions) {
    if (!opts.userAgent?.trim()) throw new Error("SpellbookClient requires a descriptive userAgent");
    this.opts = {
      fetch: (u, i) => fetch(u, i),
      baseUrl: "https://backend.commanderspellbook.com",
      minIntervalMs: 500,
      maxAgeMs: 24 * 60 * 60 * 1000,
      sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
      ...opts,
    };
  }

  /**
   * Classify a deck: combos it contains, per-card bracket flags, and Spellbook's deck estimate.
   * Send Scryfall's canonical names (full "A // B" names for multi-face cards).
   */
  async estimateBracket(commanders: string[], main: Array<{ name: string; quantity: number }>): Promise<SpellbookEstimate> {
    const body = {
      commanders: commanders.map((card) => ({ card })),
      main: main.map((c) => ({ card: c.name, quantity: c.quantity })),
    };
    const sorted = JSON.stringify({ c: [...commanders].sort(), m: main.map((c) => `${c.quantity} ${c.name}`).sort() });
    const key = `spellbook:estimate:v1:${hashKey(sorted)}`;
    const hit = await this.opts.cache?.getQuery?.(key);
    if (hit && !isStale(hit.fetchedAt, this.opts.maxAgeMs)) return hit.value as SpellbookEstimate;

    const raw = await this.post("/estimate-bracket", body);
    const result = normalizeEstimate(raw);
    await this.opts.cache?.putQuery?.(key, result);
    return result;
  }

  /** Combos in the deck and combos one card away (Spellbook's "find my combos"). */
  async findMyCombos(commanders: string[], main: Array<{ name: string; quantity: number }>): Promise<FoundCombos> {
    const body = {
      commanders: commanders.map((card) => ({ card })),
      main: main.map((c) => ({ card: c.name, quantity: c.quantity })),
    };
    const sorted = JSON.stringify({ c: [...commanders].sort(), m: main.map((c) => `${c.quantity} ${c.name}`).sort() });
    const key = `spellbook:find:v1:${hashKey(sorted)}`;
    const hit = await this.opts.cache?.getQuery?.(key);
    if (hit && !isStale(hit.fetchedAt, this.opts.maxAgeMs)) return hit.value as FoundCombos;
    const raw = await this.post("/find-my-combos", body);
    const result = normalizeFound(raw, [...commanders, ...main.map((c) => c.name)]);
    await this.opts.cache?.putQuery?.(key, result);
    return result;
  }

  private async post(path: string, body: unknown): Promise<unknown> {
    const run = async () => {
      for (let attempt = 0; ; attempt++) {
        const wait = this.last + this.opts.minIntervalMs - Date.now();
        if (wait > 0) await this.opts.sleep(wait);
        this.last = Date.now();
        let res: Response;
        try {
          res = await this.opts.fetch(`${this.opts.baseUrl}${path}`, {
            method: "POST",
            headers: { "User-Agent": this.opts.userAgent, Accept: "application/json", "Content-Type": "application/json" },
            body: JSON.stringify(body),
            // A stalled connection would otherwise hold the whole analysis for minutes.
            signal: AbortSignal.timeout(30_000),
          });
        } catch (err) {
          if (attempt < 2) {
            await this.opts.sleep(1000 * 2 ** attempt);
            continue;
          }
          throw new Error(`Commander Spellbook unreachable: ${(err as Error).message}`);
        }
        if ((res.status === 429 || res.status >= 500) && attempt < 2) {
          const ra = Number(res.headers.get("retry-after"));
          await this.opts.sleep(Number.isFinite(ra) && ra > 0 ? Math.min(ra, 30) * 1000 : 1000 * 2 ** attempt);
          continue;
        }
        if (!res.ok) throw new Error(`Commander Spellbook HTTP ${res.status}`);
        return res.json();
      }
    };
    const p = this.queue.then(run, run);
    this.queue = p.catch(() => undefined);
    return p;
  }
}
