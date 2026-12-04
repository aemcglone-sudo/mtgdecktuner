import { NextResponse } from "next/server";
import { listSeries, startSeries } from "@/lib/series";

export const runtime = "nodejs";
export const maxDuration = 300;
type Ctx = { params: Promise<{ id: string }> };

/** This deck's store nights, newest first. */
export async function GET(_req: Request, { params }: Ctx) {
  return NextResponse.json({ series: listSeries(Number((await params).id)) });
}

/** Start a store night. Body: {games, perTable, clock}. */
export async function POST(req: Request, { params }: Ctx) {
  const body = (await req.json().catch(() => ({}))) as { games?: number; perTable?: number; clock?: number };
  try {
    const s = await startSeries(Number((await params).id), {
      games: Math.max(4, Math.min(200, Number(body.games ?? 32))),
      perTable: Number(body.perTable ?? 4),
      clock: Math.max(60, Math.min(900, Number(body.clock ?? 240))),
    });
    return NextResponse.json({ series: s });
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 400 });
  }
}
