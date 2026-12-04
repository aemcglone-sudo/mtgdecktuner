import { NextResponse } from "next/server";
import { opponentPool, pickTable } from "@/lib/randomTable";

export const runtime = "nodejs";
export const maxDuration = 300;
type Ctx = { params: Promise<{ id: string }> };

/** A random table of three opponents near this deck's measured power, plus the pool it came from. */
export async function GET(_req: Request, { params }: Ctx) {
  try {
    const pool = await opponentPool(Number((await params).id));
    return NextResponse.json({ table: pickTable(pool), mine: pool.mine, same: pool.same.length, near: pool.near.length, skipped: pool.skipped, pending: pool.pending, total: pool.total });
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 400 });
  }
}
