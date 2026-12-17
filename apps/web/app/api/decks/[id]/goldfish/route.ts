import { NextResponse } from "next/server";
import { goldfishSummary, startGoldfish } from "@/lib/goldfish";

export const runtime = "nodejs";
type Ctx = { params: Promise<{ id: string }> };

/** The deck's goldfish report: this version, the last other version tested, and what changed. */
export async function GET(_req: Request, { params }: Ctx) {
  const s = goldfishSummary(Number((await params).id));
  return s ? NextResponse.json(s) : NextResponse.json({ error: "Deck not found" }, { status: 404 });
}

/** Start a goldfish run. Body: {games?: number} (default 20). */
export async function POST(req: Request, { params }: Ctx) {
  const body = (await req.json().catch(() => ({}))) as { games?: number };
  try {
    const run = await startGoldfish(Number((await params).id), body.games ?? 20);
    return NextResponse.json({ run: { id: run.id } });
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 400 });
  }
}
