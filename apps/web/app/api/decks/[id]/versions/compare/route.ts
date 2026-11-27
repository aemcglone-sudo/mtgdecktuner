import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { getDeck } from "@/lib/decks";
import { compare, getVersion } from "@/lib/versions";

export const runtime = "nodejs";
type Ctx = { params: Promise<{ id: string }> };

/** ?a=<versionId|current>&b=<versionId|current> */
export async function GET(req: Request, { params }: Ctx) {
  const id = Number((await params).id);
  const deck = getDeck(getDb(), id);
  if (!deck) return NextResponse.json({ error: "Deck not found" }, { status: 404 });
  const q = new URL(req.url).searchParams;
  const pick = (v: string | null) => (v === "current" || !v ? "current" : getVersion(id, Number(v)));
  const a = pick(q.get("a"));
  const b = pick(q.get("b"));
  if (!a || !b) return NextResponse.json({ error: "Version not found" }, { status: 404 });
  try {
    return NextResponse.json({ comparison: await compare(deck, a, b) });
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 502 });
  }
}
