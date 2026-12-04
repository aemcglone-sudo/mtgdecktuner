import { NextResponse } from "next/server";
import { seriesReport } from "@/lib/series";

export const runtime = "nodejs";
type Ctx = { params: Promise<{ seriesId: string }> };

/** A store night's results: overall, by opponent, by table, and why each game was won or lost. */
export async function GET(_req: Request, { params }: Ctx) {
  const r = seriesReport(Number((await params).seriesId));
  return r ? NextResponse.json(r) : NextResponse.json({ error: "Not found" }, { status: 404 });
}
