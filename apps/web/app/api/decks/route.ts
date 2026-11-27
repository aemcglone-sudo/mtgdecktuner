import { NextResponse } from "next/server";
import { parseDecklist, withFirstLineCommander } from "@commander-tuner/core";
import { getDb } from "@/lib/db";
import { createDeck, listDecks } from "@/lib/decks";
import { saveVersion } from "@/lib/versions";

export const runtime = "nodejs";

export function GET() {
  return NextResponse.json({ decks: listDecks(getDb()) });
}

export async function POST(req: Request) {
  const body = (await req.json()) as { text?: string; name?: string; commanders?: string[]; bracketId?: string };
  if (!body.text?.trim()) return NextResponse.json({ error: "Paste a decklist first." }, { status: 400 });
  const parsed = withFirstLineCommander(parseDecklist(body.text));
  const name = body.name?.trim() || parsed.commanders.join(" + ") || "Untitled deck";
  const deck = createDeck(getDb(), name, body.text, { commanders: body.commanders, bracketId: body.bracketId });
  saveVersion(deck, "Imported");
  return NextResponse.json({ deck }, { status: 201 });
}
