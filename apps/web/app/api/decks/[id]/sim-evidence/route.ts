import { NextResponse } from "next/server";
import { pooledEvidence } from "@/lib/simPool";

export const runtime = "nodejs";
type Ctx = { params: Promise<{ id: string }> };

/** What tuning would learn from a run, pooled with the deck's other runs of the same version. Query: sim. */
export async function GET(req: Request, { params }: Ctx) {
  const simId = Number(new URL(req.url).searchParams.get("sim"));
  const p = pooledEvidence(Number((await params).id), simId);
  return p ? NextResponse.json(p) : NextResponse.json({ error: "No recorded games for this deck in that run." }, { status: 404 });
}
