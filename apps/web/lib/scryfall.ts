import { EdhrecClient, ScryfallClient, SpellbookClient } from "@commander-tuner/core";
import { DB_VERSION, getDb } from "./db";
import { SqliteCardCache } from "./sqlite-cache";

/** Bump when client behavior changes so a live-reloaded dev server builds a fresh client. */
/** Includes the DB version: clients hold a cache bound to the current connection. */
const CLIENT_VERSION = `3:${DB_VERSION}`;
const g = globalThis as unknown as { __ctScryfall?: ScryfallClient; __ctScryfallVersion?: string | number };

/** Shared client so the 100 ms request spacing holds across concurrent API calls. */
export function getScryfall(): ScryfallClient {
  if (g.__ctScryfallVersion !== CLIENT_VERSION) {
    g.__ctScryfall = undefined;
    g.__ctScryfallVersion = CLIENT_VERSION;
  }
  return (g.__ctScryfall ??= new ScryfallClient({
    userAgent: process.env.SCRYFALL_USER_AGENT || "CommanderTuner/0.1 (personal deck tool)",
    cache: new SqliteCardCache(getDb()),
  }));
}

const gs = globalThis as unknown as { __ctSpellbook?: SpellbookClient; __ctSpellbookVersion?: string | number };

/** Shared Commander Spellbook client (same User-Agent policy and SQLite cache). */
export function getSpellbook(): SpellbookClient {
  if (gs.__ctSpellbookVersion !== CLIENT_VERSION) {
    gs.__ctSpellbook = undefined;
    gs.__ctSpellbookVersion = CLIENT_VERSION;
  }
  return (gs.__ctSpellbook ??= new SpellbookClient({
    userAgent: process.env.SCRYFALL_USER_AGENT || "CommanderTuner/0.1 (personal deck tool)",
    cache: new SqliteCardCache(getDb()),
  }));
}

const ge = globalThis as unknown as { __ctEdhrec?: EdhrecClient; __ctEdhrecVersion?: string };

/**
 * Optional EDHREC adapter (cached 7 days, 1 request per second). On by default; set EDHREC_DISABLED=true
 * to build from Scryfall only. (The older EDHREC_ENABLED setting is ignored.)
 */
export function getEdhrec(): EdhrecClient | undefined {
  if (process.env.EDHREC_DISABLED === "true") return undefined;
  if (ge.__ctEdhrecVersion !== CLIENT_VERSION) {
    ge.__ctEdhrec = undefined;
    ge.__ctEdhrecVersion = CLIENT_VERSION;
  }
  return (ge.__ctEdhrec ??= new EdhrecClient({
    userAgent: process.env.SCRYFALL_USER_AGENT || "CommanderTuner/0.1 (personal deck tool)",
    cache: new SqliteCardCache(getDb()),
  }));
}
