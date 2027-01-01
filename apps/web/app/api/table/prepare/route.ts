import { NextResponse } from "next/server";
import { prepareTable } from "@/lib/table";

export const runtime = "nodejs";

/** Body {deckIds}: yours first, then the robots. Starts writing the AI plans the game will need; returns at once. */
export async function POST(req: Request) {
  const b = (await req.json().catch(() => ({}))) as { deckIds?: unknown };
  const ids = Array.isArray(b.deckIds) ? b.deckIds.map(Number).filter((n) => Number.isInteger(n) && n > 0).slice(0, 4) : [];
  if (ids.length) prepareTable(ids);
  return NextResponse.json({ ok: true });
}
