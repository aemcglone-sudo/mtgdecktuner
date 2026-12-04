import { NextResponse } from "next/server";
import { deckStatus, isFlagged, setFlag, startAutoTest } from "@/lib/autotest";

export const runtime = "nodejs";
type Ctx = { params: Promise<{ id: string }> };

/** Whether this deck is marked "Test this deck", and how tested its current version is. */
export async function GET(_req: Request, { params }: Ctx) {
  const id = Number((await params).id);
  return NextResponse.json({ enabled: isFlagged(id), status: deckStatus(id) ?? null });
}

/** Body: {enabled}. */
export async function PUT(req: Request, { params }: Ctx) {
  const id = Number((await params).id);
  const body = (await req.json().catch(() => ({}))) as { enabled?: boolean };
  setFlag(id, !!body.enabled);
  startAutoTest();
  return NextResponse.json({ enabled: isFlagged(id), status: deckStatus(id) ?? null });
}
