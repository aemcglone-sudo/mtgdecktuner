import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { getDeck } from "@/lib/decks";
import { nearCombos } from "@/lib/nearCombos";

export const runtime = "nodejs";
export const maxDuration = 300;
type Ctx = { params: Promise<{ id: string }> };

/** Combos this deck is one card away from (Commander Spellbook), each checked against the deck's rules. */
export async function GET(_req: Request, { params }: Ctx) {
  const deck = getDeck(getDb(), Number((await params).id));
  if (!deck) return NextResponse.json({ error: "Deck not found" }, { status: 404 });
  try {
    return NextResponse.json({ nearCombos: await nearCombos(deck) });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 502 });
  }
}
