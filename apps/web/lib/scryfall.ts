import { ScryfallClient } from "@commander-tuner/core";
import { getDb } from "./db";
import { SqliteCardCache } from "./sqlite-cache";

const g = globalThis as unknown as { __ctScryfall?: ScryfallClient };

/** Shared client so the 100 ms request spacing holds across concurrent API calls. */
export function getScryfall(): ScryfallClient {
  return (g.__ctScryfall ??= new ScryfallClient({
    userAgent: process.env.SCRYFALL_USER_AGENT || "CommanderTuner/0.1 (personal deck tool)",
    cache: new SqliteCardCache(getDb()),
  }));
}
