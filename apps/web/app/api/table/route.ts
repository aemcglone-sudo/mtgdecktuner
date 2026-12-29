import { NextResponse } from "next/server";
import { listTables, startTable } from "@/lib/table";

export const runtime = "nodejs";
export const maxDuration = 300;

/** Start a live game. Body: {deckIds: number[] (2–4, seat order), delayMs?, seed?, play? (you play seat 1), goldfish? (play tester: deckIds is your one deck)}. */
export async function POST(req: Request) {
  const body = (await req.json().catch(() => ({}))) as { deckIds?: number[]; delayMs?: number; seed?: number; play?: boolean; goldfish?: boolean; playbooks?: boolean };
  try {
    const t = await startTable({ deckIds: (body.deckIds ?? []).map(Number), delayMs: body.delayMs, seed: body.seed, play: body.play === true, goldfish: body.goldfish === true, playbooks: body.playbooks !== false });
    return NextResponse.json({ table: t });
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 400 });
  }
}

/** Games in progress. */
export async function GET() {
  return NextResponse.json({ tables: listTables() });
}
