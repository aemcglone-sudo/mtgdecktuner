import type { CardCache } from "../scryfall/cache";
import { isStale } from "../scryfall/cache";
import type { FetchLike } from "../scryfall/client";

/**
 * Optional EDHREC adapter. EDHREC has no official API; this reads the public JSON that its commander
 * pages load, one page per build, cached for 7 days and spaced at least 1 s apart. Everything it
 * returns is a hint: every card is still verified on Scryfall, and the app works without it.
 */

export interface EdhrecCard {
  name: string;
  /** Share of this commander's decks that play the card (0-1). */
  inclusion: number;
  /** EDHREC synergy score (how much more often than in other decks of these colors). */
  synergy: number;
  decks: number;
  /** EDHREC list it came from, e.g. "Top Cards", "Mana Artifacts", "Utility Lands". */
  list: string;
}

export interface EdhrecTheme {
  slug: string;
  label: string;
  decks: number;
}

export interface EdhrecPage {
  url: string;
  commander: string;
  decks: number;
  themes: EdhrecTheme[];
  cards: EdhrecCard[];
  fetchedAt: string;
}

/** EDHREC's bracket page slugs. */
export const EDHREC_BRACKET_SLUGS: Record<number, string> = { 1: "exhibition", 2: "core", 3: "upgraded", 4: "optimized", 5: "cedh" };

/** EDHREC slug for a commander name: lowercase, accents and punctuation removed, spaces to dashes. */
export function edhrecSlug(name: string): string {
  return name
    .split(" // ")[0]!
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/['’,.!?:"]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

/** Partner pairs are one page; EDHREC redirects the other order to the canonical one. */
export const commanderPath = (names: string[]) => names.map(edhrecSlug).join("-");

/* eslint-disable @typescript-eslint/no-explicit-any */
export function parseEdhrecPage(raw: any, url: string, fetchedAt = new Date().toISOString()): EdhrecPage {
  const jd = raw?.container?.json_dict ?? {};
  const cards = new Map<string, EdhrecCard>();
  for (const list of jd.cardlists ?? []) {
    for (const cv of list.cardviews ?? []) {
      if (!cv?.name || cards.has(cv.name)) continue;
      const decks = Number(cv.num_decks ?? 0);
      const potential = Number(cv.potential_decks ?? 0);
      cards.set(cv.name, {
        name: cv.name,
        inclusion: potential > 0 ? decks / potential : 0,
        synergy: Number(cv.synergy ?? 0),
        decks,
        list: String(list.header ?? ""),
      });
    }
  }
  return {
    url,
    commander: String(raw?.header ?? "").replace(/ \(Commander\)$/, ""),
    decks: Number(jd.card?.num_decks ?? 0),
    themes: (raw?.panels?.taglinks ?? []).map((t: any) => ({ slug: String(t.slug), label: String(t.value), decks: Number(t.count ?? 0) })),
    cards: [...cards.values()],
    fetchedAt,
  };
}
/* eslint-enable @typescript-eslint/no-explicit-any */

export interface EdhrecClientOptions {
  userAgent: string;
  cache?: CardCache;
  fetch?: FetchLike;
  baseUrl?: string;
  minIntervalMs?: number;
  maxAgeMs?: number;
  sleep?: (ms: number) => Promise<void>;
}

export class EdhrecClient {
  private readonly o: Required<Omit<EdhrecClientOptions, "cache">> & { cache?: CardCache };
  private last = 0;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(opts: EdhrecClientOptions) {
    this.o = {
      fetch: (u, i) => fetch(u, i),
      baseUrl: "https://json.edhrec.com/pages/commanders",
      minIntervalMs: 1000,
      maxAgeMs: 7 * 24 * 60 * 60 * 1000,
      sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
      ...opts,
    };
  }

  /**
   * A commander's page, optionally for a theme ("shrines") or bracket ("upgraded"). Returns undefined
   * if EDHREC has no such page or no data on it.
   */
  async page(commanders: string[], sub?: string): Promise<EdhrecPage | undefined> {
    const path = `/${commanderPath(commanders)}${sub ? `/${sub}` : ""}.json`;
    const key = `edhrec:v1:${path}`;
    const hit = await this.o.cache?.getQuery?.(key);
    if (hit && !isStale(hit.fetchedAt, this.o.maxAgeMs)) return (hit.value as EdhrecPage | null) ?? undefined;

    let raw = await this.get(`${this.o.baseUrl}${path}`);
    // Partner pairs in the "wrong" order come back as {redirect: "/commanders/a-b"}.
    if (raw?.redirect && typeof raw.redirect === "string") {
      raw = await this.get(`${this.o.baseUrl}${raw.redirect.replace(/^\/commanders/, "")}${sub ? `/${sub}` : ""}.json`);
    }
    const page = raw ? parseEdhrecPage(raw, `https://edhrec.com/commanders/${commanderPath(commanders)}${sub ? `/${sub}` : ""}`) : undefined;
    const usable = page && page.cards.length ? page : undefined;
    await this.o.cache?.putQuery?.(key, usable ?? null);
    return usable;
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private async get(url: string): Promise<any> {
    const run = async () => {
      const wait = this.last + this.o.minIntervalMs - Date.now();
      if (wait > 0) await this.o.sleep(wait);
      this.last = Date.now();
      const res = await this.o.fetch(url, { headers: { "User-Agent": this.o.userAgent, Accept: "application/json" } });
      if (res.status === 404) return undefined;
      if (!res.ok) throw new Error(`EDHREC HTTP ${res.status}`);
      return res.json();
    };
    const p = this.queue.then(run, run);
    this.queue = p.catch(() => undefined);
    return p;
  }
}
