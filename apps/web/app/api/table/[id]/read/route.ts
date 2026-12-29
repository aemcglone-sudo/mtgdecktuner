import { NextResponse } from "next/server";
import { ClaudeSetupError } from "@/lib/claude";
import { askTableRead } from "@/lib/tableRead";
import { getTable } from "@/lib/table";

export const runtime = "nodejs";
export const maxDuration = 300;
type Ctx = { params: Promise<{ id: string }> };

/** Body {cards: card ids new on opponents' battlefields, log?, model?}: the table read for them. */
export async function POST(req: Request, { params }: Ctx) {
  const t = getTable(Number((await params).id));
  if (!t?.state || t.you == null) return NextResponse.json({ error: "No game you're playing at this table" }, { status: 404 });
  const b = (await req.json().catch(() => ({}))) as { cards?: number[]; log?: string[]; model?: string; refresh?: boolean };
  const cardIds = (b.cards ?? []).filter((n) => Number.isInteger(n)).slice(0, 12);
  if (!cardIds.length && !b.refresh) return NextResponse.json({ error: "No cards to read" }, { status: 400 });
  try {
    const r = await askTableRead({ state: t.state, you: t.you, cardIds, log: (b.log ?? []).slice(-30).map((l) => String(l).slice(0, 300)), modelId: b.model, refresh: !!b.refresh && !cardIds.length });
    return NextResponse.json(r);
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: e instanceof ClaudeSetupError ? 400 : 500 });
  }
}
