import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { getDeck } from "@/lib/decks";
import { ndjsonStream } from "@/lib/jobs";
import { generatePrimer, latestPrimer } from "@/lib/primer";

export const runtime = "nodejs";
export const maxDuration = 600;
type Ctx = { params: Promise<{ id: string }> };

export async function GET(_req: Request, { params }: Ctx) {
  return NextResponse.json({ primer: latestPrimer(Number((await params).id)) ?? null });
}

/** Body {model: string} for a Claude-written primer, or {model: null} for the basic one. Streams progress. */
export async function POST(req: Request, { params }: Ctx) {
  const deck = getDeck(getDb(), Number((await params).id));
  if (!deck) return NextResponse.json({ error: "Deck not found" }, { status: 404 });
  const body = (await req.json().catch(() => ({}))) as { model?: string | null };
  return ndjsonStream(async (progress) => ({ primer: await generatePrimer(deck, { model: body.model ?? null }, progress) }));
}
