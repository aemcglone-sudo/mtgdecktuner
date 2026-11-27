import { NextResponse } from "next/server";
import { compareSims } from "@/lib/simCompare";

export const runtime = "nodejs";

/** GET ?a=<run>&b=<run>[&deck=<deckId>]: compare a deck across two runs. */
export async function GET(req: Request) {
  const q = new URL(req.url).searchParams;
  try {
    return NextResponse.json(compareSims(Number(q.get("a")), Number(q.get("b")), q.get("deck") ? Number(q.get("deck")) : undefined));
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 400 });
  }
}
