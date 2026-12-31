import { moxfieldDeckId, moxfieldToDeck, type MoxfieldDeck } from "@commander-tuner/core";
import { getDb } from "./db";
import { createDeck, getDeck, uniqueName, updateDeck, type DeckRow, type StoredSettings } from "./decks";

/** A Moxfield problem worded for the user. */
export class MoxfieldError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

const FALLBACK = "Instead, open the deck on Moxfield, choose More → Export → Copy as plain text, and paste it here.";

/**
 * A public Moxfield deck from its share link. Moxfield has no public API: this reads the same deck data its website
 * loads. Moxfield refuses requests from cloud servers and VPNs, so this works from your own computer's connection.
 */
export async function fetchMoxfield(url: string, fallback = FALLBACK): Promise<MoxfieldDeck & { id: string; url: string }> {
  const id = moxfieldDeckId(url);
  if (!id) throw new MoxfieldError("That doesn't look like a Moxfield deck link (moxfield.com/decks/…).", 400);
  let res: Response;
  try {
    res = await fetch(`https://api2.moxfield.com/v3/decks/all/${id}`, {
      headers: { "User-Agent": process.env.MOXFIELD_USER_AGENT || "PodLab/0.1 (personal deck tool)", Accept: "application/json" },
      signal: AbortSignal.timeout(15_000),
    });
  } catch (err) {
    throw new MoxfieldError(`Couldn't reach Moxfield: ${(err as Error).message}. ${fallback}`, 502);
  }
  if (res.status === 404) throw new MoxfieldError(`Moxfield has no public deck at that link. If it's private or unlisted-only, make it public first. ${fallback}`, 404);
  if (res.status === 403 || res.status === 429) {
    const text = (await res.text()).slice(0, 400);
    const why = /hosting network|VPN/i.test(text)
      ? "it blocks VPNs and cloud servers without an API key"
      : /cloudflare|challenge|just a moment|<html/i.test(text)
        ? "its bot protection blocked the app; Moxfield only lets apps it has approved read decks"
        : res.status === 429
          ? "too many requests; wait a minute"
          : text.replace(/\s+/g, " ").trim().slice(0, 120) || "no reason given";
    console.warn(`[moxfield] HTTP ${res.status} for deck ${id}: ${text.replace(/\s+/g, " ").slice(0, 200)}`);
    throw new MoxfieldError(`Moxfield refused the request (HTTP ${res.status}: ${why}). ${fallback}`, 502);
  }
  if (!res.ok) throw new MoxfieldError(`Moxfield returned an error (HTTP ${res.status}). ${fallback}`, 502);
  const deck = moxfieldToDeck(await res.json());
  if (!deck.main.length) throw new MoxfieldError(`That Moxfield deck has no cards. ${fallback}`, 422);
  return { ...deck, id, url: `https://moxfield.com/decks/${id}` };
}

/**
 * A Moxfield deck as a temporary opponent: stored hidden (not in My decks, Rankings or the gauntlet), so a table can
 * seat it. The same link reuses its deck, fetched again after a day so changes on Moxfield show up.
 */
export async function visitorDeck(url: string): Promise<DeckRow> {
  const id = moxfieldDeckId(url);
  if (!id) throw new MoxfieldError(`“${url.slice(0, 80)}” isn't a Moxfield deck link (moxfield.com/decks/…).`, 400);
  const db = getDb();
  const rows = db.prepare("SELECT id, settings FROM decks WHERE settings LIKE ?").all(`%"visitor"%${id}%`) as Array<{ id: number; settings: string }>;
  const old = rows.map((r) => ({ id: r.id, v: (JSON.parse(r.settings) as StoredSettings).visitor })).find((r) => r.v?.id === id);
  if (old?.v && Date.now() - Date.parse(old.v.fetchedAt) < 24 * 3600_000) return getDeck(db, old.id)!;
  const m = await fetchMoxfield(url, "Make the deck public on Moxfield, or import it into PodLab with its exported text.");
  const text = [...m.commanders.map((c) => `1 ${c}`), ...m.main].join("\n");
  const visitor = { source: "moxfield" as const, id, url: m.url, fetchedAt: new Date().toISOString() };
  if (old) return updateDeck(db, old.id, { text, settings: { commanders: m.commanders, visitor } })!;
  return createDeck(db, uniqueName(db, `${m.name || "Moxfield deck"} (Moxfield)`), text, { commanders: m.commanders, visitor });
}
