import { NextResponse } from "next/server";
import { getTune, setTune } from "@/lib/autotune";
import { startAutoTest } from "@/lib/autotest";
import { ledger } from "@/lib/ledger";

export const runtime = "nodejs";
type Ctx = { params: Promise<{ id: string }> };

/** This deck's auto-tuning (state and rounds) and its swap history. */
export async function GET(_req: Request, { params }: Ctx) {
  const id = Number((await params).id);
  return NextResponse.json({ tune: getTune(id) ?? null, history: ledger(id) });
}

/** Body: {enabled?, target? (0-1), resume?}. */
export async function PUT(req: Request, { params }: Ctx) {
  const id = Number((await params).id);
  const body = (await req.json().catch(() => ({}))) as { enabled?: boolean; target?: number; resume?: boolean };
  const tune = setTune(id, body);
  startAutoTest();
  return NextResponse.json({ tune, history: ledger(id) });
}
