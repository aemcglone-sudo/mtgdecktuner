import { NextResponse } from "next/server";
import { exportDecksToForge } from "@/lib/forgePlay";

export const runtime = "nodejs";
export const maxDuration = 300;

/** Write decks into Forge's Commander deck folder. Body: {deckIds: number[]}. */
export async function POST(req: Request) {
  const body = (await req.json().catch(() => ({}))) as { deckIds?: number[] };
  const ids = (body.deckIds ?? []).map(Number).filter(Boolean);
  if (!ids.length) return NextResponse.json({ error: "Choose at least one deck." }, { status: 400 });
  try {
    return NextResponse.json(await exportDecksToForge(ids));
  } catch (err) {
    return NextResponse.json({ error: `Couldn't write to Forge's deck folder: ${(err as Error).message}` }, { status: 500 });
  }
}
