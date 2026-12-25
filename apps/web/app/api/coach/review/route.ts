import { NextResponse } from "next/server";
import type { GameRecord, GameReview } from "@commander-tuner/core";
import { ClaudeSetupError } from "@/lib/claude";
import { askGameReview } from "@/lib/coachAi";

export const runtime = "nodejs";
export const maxDuration = 600;

/** Body {record, review, log, deckName?, plan?, model?}: a Claude-written review of a finished game. */
export async function POST(req: Request) {
  const b = (await req.json().catch(() => ({}))) as { record?: GameRecord; review?: GameReview; log?: string[]; deckName?: string; plan?: string; model?: string };
  if (!b.record || !b.review) return NextResponse.json({ error: "Missing the game record" }, { status: 400 });
  try {
    const r = await askGameReview({ record: b.record, review: b.review, log: (b.log ?? []).slice(-400).map((l) => String(l).slice(0, 300)), deckName: b.deckName?.slice(0, 200), plan: b.plan?.slice(0, 3000), modelId: b.model });
    return NextResponse.json(r);
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: e instanceof ClaudeSetupError ? 400 : 500 });
  }
}
