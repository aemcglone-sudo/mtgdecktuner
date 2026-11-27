import { NextResponse } from "next/server";
import { simGame } from "@/lib/forge";

export const runtime = "nodejs";
type Ctx = { params: Promise<{ simId: string; game: string }> };

/** One game's full event log. */
export async function GET(_req: Request, { params }: Ctx) {
  const p = await params;
  const g = simGame(Number(p.simId), Number(p.game));
  return g ? NextResponse.json({ game: g }) : NextResponse.json({ error: "Game log not found" }, { status: 404 });
}
