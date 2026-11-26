import { ScryfallClient, SpellbookClient } from "@commander-tuner/core";
import { getDb } from "./db";
import { SqliteCardCache } from "./sqlite-cache";

/** Bump when client behavior changes so a live-reloaded dev server builds a fresh client. */
const CLIENT_VERSION = 2;
const g = globalThis as unknown as { __ctScryfall?: ScryfallClient; __ctScryfallVersion?: number };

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

const gs = globalThis as unknown as { __ctSpellbook?: SpellbookClient };

/** Shared Commander Spellbook client (same User-Agent policy and SQLite cache). */
export function getSpellbook(): SpellbookClient {
  return (gs.__ctSpellbook ??= new SpellbookClient({
    userAgent: process.env.SCRYFALL_USER_AGENT || "CommanderTuner/0.1 (personal deck tool)",
    cache: new SqliteCardCache(getDb()),
  }));
}
