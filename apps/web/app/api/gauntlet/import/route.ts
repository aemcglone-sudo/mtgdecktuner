import { NextResponse } from "next/server";
import { importAverageDeck, importTournamentDeck } from "@/lib/gauntlet";

export const runtime = "nodejs";

/** {kind: "average", commander, bracketId} or {kind: "tournament", tid, standing, days} */
export async function POST(req: Request) {
  const b = (await req.json()) as { kind: string; commander?: string; bracketId?: string; tid?: string; standing?: number; days?: number };
  try {
    const r =
      b.kind === "average"
        ? await importAverageDeck(String(b.commander ?? ""), b.bracketId ?? "bracket-3")
        : await importTournamentDeck(String(b.tid ?? ""), Number(b.standing), Number(b.days ?? 30));
    return NextResponse.json({ deckId: r.deck.id, name: r.deck.name, unverified: r.unverified, note: "note" in r ? r.note : undefined });
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 400 });
  }
}
