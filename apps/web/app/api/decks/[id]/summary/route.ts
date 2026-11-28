import { NextResponse } from "next/server";
import { getSummary, writeSummary } from "@/lib/deckSummary";

export const runtime = "nodejs";
export const maxDuration = 300;
type Ctx = { params: Promise<{ id: string }> };

/** Facts (always fresh) and the saved summary prose, with whether it matches this version and run. */
export async function GET(_req: Request, { params }: Ctx) {
  try {
    const s = await getSummary(Number((await params).id));
    return s ? NextResponse.json(s) : NextResponse.json({ error: "Deck not found" }, { status: 404 });
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }
}

/** Write (or rewrite) the summary prose with Claude. Body: {model?}. */
export async function POST(req: Request, { params }: Ctx) {
  const body = (await req.json().catch(() => ({}))) as { model?: string };
  try {
    return NextResponse.json({ summary: await writeSummary(Number((await params).id), { model: body.model }) });
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 400 });
  }
}
