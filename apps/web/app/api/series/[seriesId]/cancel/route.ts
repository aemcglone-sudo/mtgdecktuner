import { NextResponse } from "next/server";
import { cancelSeries } from "@/lib/series";

export const runtime = "nodejs";
type Ctx = { params: Promise<{ seriesId: string }> };

/** Stop a store night: running tables are cancelled, finished ones are kept. */
export async function POST(_req: Request, { params }: Ctx) {
  const s = cancelSeries(Number((await params).seriesId));
  return s ? NextResponse.json({ series: s }) : NextResponse.json({ error: "Not found" }, { status: 404 });
}
