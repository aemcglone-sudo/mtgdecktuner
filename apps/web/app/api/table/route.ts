import { NextResponse } from "next/server";
import { listTables, startTable } from "@/lib/table";
import { visitorDeck } from "@/lib/moxfield";

export const runtime = "nodejs";
export const maxDuration = 300;

/**
 * Start a live game. Body: {deckIds: number[] (2–4, seat order), moxfield?: string[] (deck links seated after deckIds,
 * loaded as temporary opponents), delayMs?, seed?, play? (you play seat 1), goldfish? (play tester: deckIds is your one deck)}.
 */
export async function POST(req: Request) {
  const body = (await req.json().catch(() => ({}))) as { deckIds?: number[]; moxfield?: string[]; delayMs?: number; seed?: number; play?: boolean; goldfish?: boolean; playbooks?: boolean; token?: string };
  try {
    const links = (body.moxfield ?? []).map((u) => String(u).trim()).filter(Boolean).slice(0, 3);
    const visitors = [];
    for (const u of links) visitors.push(await visitorDeck(u));
    const t = await startTable({ deckIds: [...(body.deckIds ?? []).map(Number), ...visitors.map((d) => d.id)], delayMs: body.delayMs, seed: body.seed, play: body.play === true, goldfish: body.goldfish === true, playbooks: body.playbooks !== false, token: typeof body.token === "string" ? body.token : undefined });
    return NextResponse.json({ table: t });
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 400 });
  }
}

/** Games in progress. */
export async function GET() {
  return NextResponse.json({ tables: listTables() });
}
