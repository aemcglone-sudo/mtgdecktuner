import type { CardCache } from "../scryfall/cache";
import { isStale } from "../scryfall/cache";
import type { FetchLike } from "../scryfall/client";
import { commanderPath } from "../edhrec/client";

/** A decklist from an outside source, before it is verified on Scryfall. */
export interface ExternalDeck {
  commanders: string[];
  cards: Array<{ name: string; qty: number }>;
}

/* eslint-disable @typescript-eslint/no-explicit-any */

// ---------- EDHREC: average decks and popular commanders ----------

/** EDHREC average deck page → decklist. `deck.cards` is grouped by card type as [name, qty] pairs. */
export function parseEdhrecAverageDeck(raw: any): ExternalDeck | undefined {
  const deck = raw?.deck;
  if (!deck?.cards) return undefined;
  const commanders: string[] = (deck.commander ?? []).filter(Boolean);
  const cards: ExternalDeck["cards"] = [];
  for (const group of Object.values(deck.cards as Record<string, Array<[string, number]>>)) {
    for (const [name, qty] of group) if (name && !commanders.includes(name)) cards.push({ name, qty: Number(qty) || 1 });
  }
  return commanders.length && cards.length ? { commanders, cards } : undefined;
}

export interface PopularCommander {
  name: string;
  slug: string;
  decks: number;
}

export function parseTopCommanders(raw: any): PopularCommander[] {
  const list = raw?.container?.json_dict?.cardlists?.[0]?.cardviews ?? [];
  return list.map((c: any) => ({ name: String(c.name), slug: String(c.sanitized ?? ""), decks: Number(c.num_decks ?? 0) }));
}

/** Reads EDHREC average decks and the popular-commander list (public JSON, cached, 1 request/second). */
export class EdhrecDecks {
  private last = 0;
  constructor(
    private o: { userAgent: string; cache?: CardCache; fetch?: FetchLike; maxAgeMs?: number; sleep?: (ms: number) => Promise<void> },
  ) {}

  private async json(path: string): Promise<any> {
    const key = `edhrec:v1:${path}`;
    const hit = await this.o.cache?.getQuery?.(key);
    if (hit && !isStale(hit.fetchedAt, this.o.maxAgeMs ?? 7 * 86400000)) return hit.value;
    const wait = this.last + 1000 - Date.now();
    if (wait > 0) await (this.o.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms))))(wait);
    this.last = Date.now();
    const res = await (this.o.fetch ?? fetch)(`https://json.edhrec.com/pages${path}`, { headers: { "User-Agent": this.o.userAgent, Accept: "application/json" } });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`EDHREC HTTP ${res.status}`);
    const v = await res.json();
    await this.o.cache?.putQuery?.(key, v);
    return v;
  }

  /** Average deck for a commander, optionally for an EDHREC bracket slug ("upgraded"...). */
  /** `allBrackets` is true when EDHREC had no deck for the requested bracket and its overall average was used. */
  async averageDeck(commanders: string[], bracketSlug?: string): Promise<(ExternalDeck & { url: string; allBrackets: boolean }) | undefined> {
    const base = `/average-decks/${commanderPath(commanders)}`;
    let raw = bracketSlug ? await this.json(`${base}/${bracketSlug}.json`) : null;
    let path = bracketSlug ? `${base}/${bracketSlug}` : base;
    if (!parseEdhrecAverageDeck(raw)) {
      raw = await this.json(`${base}.json`);
      path = base;
    }
    const deck = parseEdhrecAverageDeck(raw);
    return deck ? { ...deck, url: `https://edhrec.com${path}`, allBrackets: path === base } : undefined;
  }

  async popularCommanders(): Promise<PopularCommander[]> {
    return parseTopCommanders(await this.json("/commanders/year.json"));
  }
}

// ---------- TopDeck.gg: tournament decklists ----------

/**
 * TopDeck.gg decklist text: "~~Commanders~~\n1 Name\n~~Mainboard~~\n1 Name...". Returns undefined when
 * the field is a link to another site (those are not fetched).
 */
export function parseTopdeckDecklist(text: string | undefined | null, deckObj?: any): ExternalDeck | undefined {
  if (deckObj?.Commanders && deckObj?.Mainboard && Object.keys(deckObj.Mainboard).length) {
    const fromObj = (o: Record<string, any>) => Object.entries(o).map(([name, v]) => ({ name, qty: Number(v?.count ?? v ?? 1) || 1 }));
    return { commanders: Object.keys(deckObj.Commanders), cards: fromObj(deckObj.Mainboard) };
  }
  if (!text || /^\s*https?:\/\//.test(text)) return undefined;
  let section = "";
  const commanders: string[] = [];
  const cards: ExternalDeck["cards"] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    const head = /^~~(.+)~~$/.exec(line);
    if (head) {
      section = head[1]!.toLowerCase();
      continue;
    }
    const m = /^(\d+)\s*x?\s+(.+)$/i.exec(line);
    if (!m) continue;
    if (section.startsWith("commander")) commanders.push(m[2]!.trim());
    else if (!section.startsWith("side") && !section.startsWith("maybe")) cards.push({ name: m[2]!.trim(), qty: Number(m[1]) });
  }
  return commanders.length && cards.length ? { commanders, cards } : undefined;
}

export interface TournamentDeck extends ExternalDeck {
  tid: string;
  event: string;
  date: string;
  players: number;
  standing: number;
  player: string;
  record: string;
  url: string;
}

/** Top finishers with usable decklists from a /v2/tournaments response. */
export function parseTopdeckTournaments(raw: any, topN = 4, minPlayers = 16): TournamentDeck[] {
  const out: TournamentDeck[] = [];
  for (const t of Array.isArray(raw) ? raw : []) {
    const standings: any[] = t.standings ?? [];
    if (standings.length < minPlayers) continue;
    standings.slice(0, topN).forEach((s, i) => {
      const deck = parseTopdeckDecklist(s.decklist, s.deckObj);
      if (!deck) return;
      out.push({
        ...deck,
        tid: String(t.TID ?? t.tid),
        event: String(t.tournamentName ?? t.name ?? "Tournament"),
        date: new Date(Number(t.startDate) * 1000).toISOString().slice(0, 10),
        players: standings.length,
        standing: Number(s.standing ?? i + 1),
        player: String(s.name ?? ""),
        record: `${s.wins ?? 0}-${s.draws ?? 0}-${s.losses ?? 0}`,
        url: `https://topdeck.gg/bracket/${t.TID ?? t.tid}`,
      });
    });
  }
  return out;
}

/** TopDeck.gg API client (free key from their developer portal; 5 requests/minute; cached 12 h). */
export class TopdeckClient {
  constructor(private o: { apiKey: string; cache?: CardCache; fetch?: FetchLike }) {}

  async recentDecks(days = 30, topN = 4, minPlayers = 16): Promise<TournamentDeck[]> {
    const start = Math.floor(Date.now() / 1000 / 3600) * 3600 - days * 86400;
    const key = `topdeck:v1:${days}:${topN}:${minPlayers}`;
    const hit = await this.o.cache?.getQuery?.(key);
    if (hit && !isStale(hit.fetchedAt, 12 * 3600000)) return hit.value as TournamentDeck[];
    const res = await (this.o.fetch ?? fetch)("https://topdeck.gg/api/v2/tournaments", {
      method: "POST",
      headers: { Authorization: this.o.apiKey, "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ game: "Magic: The Gathering", format: "EDH", start, columns: ["name", "decklist", "wins", "draws", "losses"] }),
    });
    if (res.status === 401 || res.status === 403) throw new Error("TopDeck.gg rejected the API key. Check TOPDECK_API_KEY in apps/web/.env.local.");
    if (res.status === 429) throw new Error("TopDeck.gg rate limit reached (5 requests per minute). Try again in a minute.");
    if (!res.ok) throw new Error(`TopDeck.gg HTTP ${res.status}`);
    const decks = parseTopdeckTournaments(await res.json(), topN, minPlayers);
    await this.o.cache?.putQuery?.(key, decks);
    return decks;
  }
}

/** Decklist text (commander block first) for importing an external deck. */
export function externalDeckToText(d: ExternalDeck): string {
  return [...d.commanders.map((c) => `1 ${c}`), "", ...d.cards.map((c) => `${c.qty} ${c.name}`)].join("\n") + "\n";
}
