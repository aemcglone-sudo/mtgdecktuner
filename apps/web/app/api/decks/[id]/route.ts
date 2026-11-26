import { NextResponse } from "next/server";
import { BRACKET_PRESETS } from "@commander-tuner/core";
import { getDb } from "@/lib/db";
import { type StoredSettings, deleteDeck, getDeck, updateDeck } from "@/lib/decks";
import { analyze } from "@/lib/analyze";

export const runtime = "nodejs";

type Ctx = { params: Promise<{ id: string }> };

/** Requests for the same deck version share one analysis (dev mode renders twice; users double-click). */
const g = globalThis as unknown as { __ctInflight?: Map<string, Promise<Awaited<ReturnType<typeof analyze>>>> };
const inflight = (g.__ctInflight ??= new Map());
function analyzeOnce(key: string, run: () => ReturnType<typeof analyze>) {
  let p = inflight.get(key);
  if (!p) {
    p = run().finally(() => inflight.delete(key));
    inflight.set(key, p);
  }
  return p;
}

async function respond(id: number) {
  const deck = getDeck(getDb(), id);
  if (!deck) return NextResponse.json({ error: "Deck not found" }, { status: 404 });
  try {
    const analysis = await analyzeOnce(`${id}:${deck.updatedAt}`, () => analyze(deck.text, deck.settings));
    return NextResponse.json({ deck, analysis, presets: BRACKET_PRESETS.map((p) => ({ id: p.id, name: p.name, description: p.description })) });
  } catch (err) {
    return NextResponse.json({ deck, error: `Analysis failed: ${(err as Error).message}` }, { status: 502 });
  }
}

export async function GET(_req: Request, { params }: Ctx) {
  return respond(Number((await params).id));
}

/** Update name, list text or settings (commanders, rules, role overrides, bracket, land target). */
export async function PATCH(req: Request, { params }: Ctx) {
  const id = Number((await params).id);
  const body = (await req.json()) as { name?: string; text?: string; settings?: Partial<StoredSettings> };
  if (!updateDeck(getDb(), id, body)) return NextResponse.json({ error: "Deck not found" }, { status: 404 });
  return respond(id);
}

export async function DELETE(_req: Request, { params }: Ctx) {
  deleteDeck(getDb(), Number((await params).id));
  return new NextResponse(null, { status: 204 });
}
