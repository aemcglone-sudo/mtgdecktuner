import { NextResponse } from "next/server";
import { topdeck } from "@/lib/gauntlet";

export const runtime = "nodejs";

/** Top finishers' decks from recent TopDeck.gg Commander events (needs TOPDECK_API_KEY). */
export async function GET(req: Request) {
  const td = topdeck();
  if (!td) return NextResponse.json({ enabled: false, decks: [] });
  const days = Math.max(7, Math.min(90, Number(new URL(req.url).searchParams.get("days") ?? 30)));
  try {
    return NextResponse.json({ enabled: true, decks: await td.recentDecks(days) });
  } catch (err) {
    return NextResponse.json({ enabled: true, decks: [], error: (err as Error).message });
  }
}
