import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { createDeck, listDecks, nameProblem } from "@/lib/decks";
import { listSims } from "@/lib/forge";
import { saveVersion } from "@/lib/versions";

export const runtime = "nodejs";

/** All decks, each with its most recent simulation result where it played (any seat). */
export function GET() {
  const sims = listSims(undefined, 200);
  const decks = listDecks(getDb()).map((d) => {
    for (const s of sims) {
      const seat = s.seats.findIndex((x) => x.deckId === d.id);
      if (seat >= 0 && s.games.length) return { ...d, lastSim: { id: s.id, games: s.games.length, wins: s.wins[seat] ?? 0, players: s.seats.length, at: s.startedAt } };
    }
    return d;
  });
  return NextResponse.json({ decks });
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
