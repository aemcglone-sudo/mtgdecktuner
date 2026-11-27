import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { getDeck } from "@/lib/decks";
import { ndjsonStream } from "@/lib/jobs";
import { generateSuggestion, latestSuggestion } from "@/lib/tune";

export const runtime = "nodejs";
export const maxDuration = 600;

type Ctx = { params: Promise<{ id: string }> };

/** The most recent suggestion for this deck, if any. */
export async function GET(_req: Request, { params }: Ctx) {
  return NextResponse.json({ suggestion: latestSuggestion(Number((await params).id)) ?? null });
}

/** Generate new suggestions; streams progress (NDJSON), then {"type":"result","suggestion":...}. */
export async function POST(req: Request, { params }: Ctx) {
  const deck = getDeck(getDb(), Number((await params).id));
  if (!deck) return NextResponse.json({ error: "Deck not found" }, { status: 404 });
  const body = (await req.json().catch(() => ({}))) as { model?: string; simId?: number };
  const simId = Number(body.simId) || undefined;
  return ndjsonStream(async (progress) => ({ suggestion: await generateSuggestion(deck, progress, { model: body.model, simId }) }));
}
