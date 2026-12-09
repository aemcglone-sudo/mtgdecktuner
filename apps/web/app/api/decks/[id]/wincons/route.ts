import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { getDeck } from "@/lib/decks";
import { appWinCons, claudeWinCons } from "@/lib/wincons";
import { ClaudeSetupError } from "@/lib/claude";

export const runtime = "nodejs";
export const maxDuration = 600;
type Ctx = { params: Promise<{ id: string }> };

/** The app's suggestions for how this deck wins, from its cards' rules text. */
export async function GET(_req: Request, { params }: Ctx) {
  const deck = getDeck(getDb(), Number((await params).id));
  if (!deck) return NextResponse.json({ error: "Deck not found" }, { status: 404 });
  try {
    return NextResponse.json({ suggestions: await appWinCons(deck) });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 500 });
  }
}

/** Body {model?}: Claude reads the whole list and suggests win conditions (key cards checked against the deck). */
export async function POST(req: Request, { params }: Ctx) {
  const deck = getDeck(getDb(), Number((await params).id));
  if (!deck) return NextResponse.json({ error: "Deck not found" }, { status: 404 });
  const body = (await req.json().catch(() => ({}))) as { model?: string };
  try {
    return NextResponse.json({ suggestions: await claudeWinCons(deck, { model: body.model }) });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: e instanceof ClaudeSetupError ? 400 : 500 });
  }
}
