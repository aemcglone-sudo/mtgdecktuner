import { NextResponse } from "next/server";
import { moxfieldDeckId, moxfieldToDeck } from "@commander-tuner/core";

export const runtime = "nodejs";

/**
 * A public Moxfield deck from its share link. Moxfield has no public API: this reads the same deck
 * data its website loads, once, when you paste a link. Moxfield refuses requests from cloud servers
 * and VPNs, so this works from your own computer's connection; the error says what to do otherwise.
 */
export async function GET(req: Request) {
  const url = new URL(req.url).searchParams.get("url") ?? "";
  const id = moxfieldDeckId(url);
  if (!id) return NextResponse.json({ error: "That doesn't look like a Moxfield deck link (moxfield.com/decks/…)." }, { status: 400 });
  const fallback = "Instead, open the deck on Moxfield, choose More → Export → Copy as plain text, and paste it here.";
  try {
    const res = await fetch(`https://api2.moxfield.com/v3/decks/all/${id}`, {
      headers: { "User-Agent": process.env.MOXFIELD_USER_AGENT || "CommanderTuner/0.1 (personal deck tool)", Accept: "application/json" },
      signal: AbortSignal.timeout(15_000),
    });
    if (res.status === 404) return NextResponse.json({ error: `Moxfield has no public deck at that link. If it's private or unlisted-only, make it public first. ${fallback}` }, { status: 404 });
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
      return NextResponse.json({ error: `Moxfield refused the request (HTTP ${res.status}: ${why}). ${fallback}` }, { status: 502 });
    }
    if (!res.ok) return NextResponse.json({ error: `Moxfield returned an error (HTTP ${res.status}). ${fallback}` }, { status: 502 });
    const deck = moxfieldToDeck(await res.json());
    if (!deck.main.length) return NextResponse.json({ error: `That Moxfield deck has no cards. ${fallback}` }, { status: 422 });
    return NextResponse.json({ deck: { ...deck, id, url: `https://moxfield.com/decks/${id}` } });
  } catch (err) {
    return NextResponse.json({ error: `Couldn't reach Moxfield: ${(err as Error).message}. ${fallback}` }, { status: 502 });
  }
}
