import { NextResponse } from "next/server";
import { parseDecklist } from "@commander-tuner/core";
import { ClaudeSetupError } from "@/lib/claude";
import { askWinPlan } from "@/lib/coachAi";
import { getDb } from "@/lib/db";
import { getDeck } from "@/lib/decks";
import { getTable } from "@/lib/table";

export const runtime = "nodejs";
export const maxDuration = 300;
type Ctx = { params: Promise<{ id: string }> };

/** Body {log?, plan?, model?}: how you can win from the table's current state. */
export async function POST(req: Request, { params }: Ctx) {
  const t = getTable(Number((await params).id));
  if (!t?.state || t.you == null) return NextResponse.json({ error: "No game you're playing at this table" }, { status: 404 });
  const b = (await req.json().catch(() => ({}))) as { log?: string[]; plan?: string; model?: string };
  // What's left in your library: your decklist minus every card you can see (hand, battlefield, graveyard, exile,
  // command zone; a revealed top card stays in it). Forge keeps the order hidden, and so does this.
  const library: string[] = [];
  const deck = t.seats[0] ? getDeck(getDb(), t.seats[0].deckId) : undefined;
  const me = t.state.players.find((p) => p.id === t.you);
  if (deck && me) {
    const seen = new Map<string, number>();
    for (const c of [...me.hand, ...me.graveyard, ...me.exile, ...me.command, ...me.battlefield].filter((x) => !x.token)) seen.set(c.name.toLowerCase(), (seen.get(c.name.toLowerCase()) ?? 0) + 1);
    const parsed = parseDecklist(deck.text);
    for (const e of parsed.cards) {
      if (/^(Snow-Covered )?(Plains|Island|Swamp|Mountain|Forest|Wastes)$/i.test(e.name)) continue;
      const left = e.quantity - (seen.get(e.name.toLowerCase()) ?? 0);
      if (left > 0) library.push(left > 1 ? `${left}x ${e.name}` : e.name);
    }
  }
  try {
    const r = await askWinPlan({ state: t.state, you: t.you, library: library.slice(0, 120), log: (b.log ?? []).slice(-60).map((l) => String(l).slice(0, 300)), plan: b.plan?.slice(0, 3000), modelId: b.model });
    return NextResponse.json(r);
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: e instanceof ClaudeSetupError ? 400 : 500 });
  }
}
