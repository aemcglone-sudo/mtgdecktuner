import { NextResponse } from "next/server";
import { deckProgress } from "@/lib/progress";

export const runtime = "nodejs";
type Ctx = { params: Promise<{ id: string }> };

/** The deck's benchmark and its results version by version. */
export async function GET(_req: Request, { params }: Ctx) {
  const p = deckProgress(Number((await params).id));
  return p ? NextResponse.json(p) : NextResponse.json({ error: "Deck not found" }, { status: 404 });
}
