import { NextResponse } from "next/server";
import { simsWithDeck } from "@/lib/forge";

export const runtime = "nodejs";
type Ctx = { params: Promise<{ id: string }> };

/** Recent simulation runs this deck played in (any seat) that have game logs, for tuning. */
export async function GET(_req: Request, { params }: Ctx) {
  const runs = simsWithDeck(Number((await params).id)).map((s) => ({
    id: s.id,
    seat: s.seat,
    games: s.games.length,
    wins: s.wins[s.seat - 1] ?? 0,
    startedAt: s.startedAt,
    opponents: s.seats.filter((_, i) => i !== s.seat - 1).map((x) => x.name),
    deckUpdatedAt: s.seats[s.seat - 1]!.deckUpdatedAt,
  }));
  return NextResponse.json({ runs });
}
