import { NextResponse } from "next/server";
import { repeatSim } from "@/lib/forge";

export const runtime = "nodejs";
type Ctx = { params: Promise<{ simId: string }> };

/** Repeat a run with the same opponents, seats and seed, using each deck as it is now. Body: {games?}. */
export async function POST(req: Request, { params }: Ctx) {
  const body = (await req.json().catch(() => ({}))) as { games?: number };
  const games = body.games ? Math.max(1, Math.min(100, Number(body.games))) : undefined;
  try {
    return NextResponse.json({ sim: await repeatSim(Number((await params).simId), games) });
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 400 });
  }
}
