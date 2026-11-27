import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { getDeck } from "@/lib/decks";
import { listVersions, saveVersion } from "@/lib/versions";

export const runtime = "nodejs";
type Ctx = { params: Promise<{ id: string }> };

export async function GET(_req: Request, { params }: Ctx) {
  return NextResponse.json({ versions: listVersions(Number((await params).id)) });
}

/** Save the current list and settings as a new version. */
export async function POST(req: Request, { params }: Ctx) {
  const deck = getDeck(getDb(), Number((await params).id));
  if (!deck) return NextResponse.json({ error: "Deck not found" }, { status: 404 });
  const body = (await req.json().catch(() => ({}))) as { label?: string };
  return NextResponse.json({ version: saveVersion(deck, body.label ?? "") });
}
