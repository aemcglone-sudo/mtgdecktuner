import { NextResponse } from "next/server";
import { simReport } from "@/lib/simReport";

export const runtime = "nodejs";
type Ctx = { params: Promise<{ simId: string }> };

/** A run with per-seat insights and a row per game. */
export async function GET(_req: Request, { params }: Ctx) {
  const r = simReport(Number((await params).simId));
  return r ? NextResponse.json(r) : NextResponse.json({ error: "Simulation not found" }, { status: 404 });
}
