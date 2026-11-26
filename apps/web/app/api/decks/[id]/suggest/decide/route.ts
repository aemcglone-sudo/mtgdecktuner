import { NextResponse } from "next/server";
import { decideSwap } from "@/lib/tune";

export const runtime = "nodejs";

type Ctx = { params: Promise<{ id: string }> };

/** Accept (apply), reject, or undo one swap. */
export async function POST(req: Request, { params }: Ctx) {
  const deckId = Number((await params).id);
  const body = (await req.json()) as { suggestionId: number; swapId: string; action: "accept" | "reject" | "undo" };
  try {
    return NextResponse.json({ suggestion: decideSwap(deckId, body.suggestionId, body.swapId, body.action) });
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 400 });
  }
}
