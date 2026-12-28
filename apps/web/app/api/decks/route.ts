import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { createDeck, listDecks, nameProblem } from "@/lib/decks";
import { listSims } from "@/lib/forge";
import { saveVersion } from "@/lib/versions";
import { getScryfall } from "@/lib/scryfall";
import { latestSuggestion } from "@/lib/tune";
import type { Card } from "@commander-tuner/core";
import { cachedMeasure, measureFailed, measureInBackground } from "@/lib/deckMeasure";

export const runtime = "nodejs";

/** All decks, each with its most recent simulation result where it played (any seat). */
export function GET() {
  const sims = listSims(undefined, 200);
  const cache = getScryfall().cache;
  const missing: number[] = [];
  const decks = listDecks(getDb()).map((d) => {
    // Measured bracket and play style for your decks' tiles; unmeasured ones are measured in the background.
    const m = d.gauntlet ? undefined : cachedMeasure(d.id, d.updatedAt);
    if (!d.gauntlet && !m?.style && !measureFailed(d.id, d.updatedAt)) missing.push(d.id);
    // Commander art and colors for the deck tile, from cached Scryfall data.
    const cmd = (d.commanders ?? []).map((n) => {
      try {
        return cache.getByName(n) as Card | undefined;
      } catch {
        return undefined;
      }
    });
    const first = cmd.find(Boolean);
    const art = first ? (first.faceImageUris?.[0] ?? first.imageUri)?.replace("/normal/", "/art_crop/") : undefined;
    const colors = [...new Set(cmd.flatMap((c) => c?.colorIdentity ?? []))];
    const sug = d.gauntlet ? undefined : latestSuggestion(d.id);
    const pendingSwaps = sug ? sug.swaps.filter((x) => x.status === "ok" && x.decision === "pending").length : 0;
    let lastSim: { id: number; games: number; wins: number; players: number; at: string } | undefined;
    for (const s of sims) {
      const seat = s.seats.findIndex((x) => x.deckId === d.id);
      if (seat >= 0 && s.games.length) {
        lastSim = { id: s.id, games: s.games.length, wins: s.wins[seat] ?? 0, players: s.seats.length, at: s.startedAt };
        break;
      }
    }
    return { ...d, art, colors, pendingSwaps, ...(lastSim ? { lastSim } : {}), ...(m?.style ? { measured: { bracket: m.bracket, style: m.style } } : {}) };
  });
  if (missing.length) measureInBackground(missing);
  return NextResponse.json({ decks, measuring: missing.length });
}

export async function POST(req: Request) {
  const body = (await req.json()) as { text?: string; name?: string; commanders?: string[]; bracketId?: string };
  if (!body.text?.trim()) return NextResponse.json({ error: "Paste a decklist first." }, { status: 400 });
  const problem = nameProblem(getDb(), body.name);
  if (problem) return NextResponse.json({ error: problem, field: "name" }, { status: 409 });
  const name = body.name!.trim();
  const deck = createDeck(getDb(), name, body.text, { commanders: body.commanders, bracketId: body.bracketId });
  saveVersion(deck, "Imported");
  return NextResponse.json({ deck }, { status: 201 });
}
