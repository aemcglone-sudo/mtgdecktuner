import { NextResponse } from "next/server";
import { deckLoop } from "@/lib/deckLoop";

export const runtime = "nodejs";
type Ctx = { params: Promise<{ id: string }> };

/** Where the deck stands in Measure → Diagnose → Improve → Verify. */
export async function GET(_req: Request, { params }: Ctx) {
  const l = deckLoop(Number((await params).id));
  return l ? NextResponse.json(l) : NextResponse.json({ error: "Deck not found" }, { status: 404 });
}
