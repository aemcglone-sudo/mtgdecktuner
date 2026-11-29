import { NextResponse } from "next/server";
import { listSims, startSim } from "@/lib/forge";

export const runtime = "nodejs";
type Ctx = { params: Promise<{ id: string }> };

export async function GET(_req: Request, { params }: Ctx) {
  return NextResponse.json({ sims: listSims(Number((await params).id)) });
}

/** Start Forge AI games: this deck in seat 1 against up to three opponent decks. */
export async function POST(req: Request, { params }: Ctx) {
  const id = Number((await params).id);
  const body = (await req.json()) as { opponents?: number[]; games?: number; clock?: number; workers?: number; randomTable?: boolean };
  const opponents = (body.opponents ?? []).map(Number).filter((x) => x && x !== id).slice(0, 3);
  try {
    const sim = await startSim({
      deckIds: [id, ...opponents],
      games: Math.max(1, Math.min(100, Number(body.games ?? 8))),
      clock: Math.max(60, Math.min(900, Number(body.clock ?? 240))),
      ...(body.randomTable ? { randomTable: true } : {}),
      ...(body.workers ? { workers: Math.max(1, Math.min(6, Math.round(Number(body.workers)) || 1)) } : {}),
    });
    return NextResponse.json({ sim });
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 400 });
  }
}
