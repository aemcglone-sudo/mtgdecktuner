import { NextResponse } from "next/server";
import { type WinProfile, combineProfiles } from "@commander-tuner/core";
import { getDb } from "@/lib/db";
import { getDeck } from "@/lib/decks";
import { listSims } from "@/lib/forge";
import { appWinCons } from "@/lib/wincons";
import { cachedWinStyles, fillWinStyles } from "@/lib/winStyles";

export const runtime = "nodejs";
type Ctx = { params: Promise<{ id: string }> };

/**
 * What the game plan needs beyond the deck's cards: its win plans (the ones you chose, else the
 * app's reading) and how it won in simulations (saved win routes only, so this never waits on logs).
 */
export async function GET(_req: Request, { params }: Ctx) {
  const id = Number((await params).id);
  const deck = getDeck(getDb(), id);
  if (!deck) return NextResponse.json({ error: "Deck not found" }, { status: 404 });
  const chosen = deck.settings.winCons ?? [];
  const winCons = chosen.length ? chosen : await appWinCons(deck).catch(() => []);
  const sims = listSims(undefined, 100_000).filter((s) => s.seats.some((x) => x.deckId === id) && s.games.length);
  fillWinStyles(sims);
  const profiles: WinProfile[] = [];
  let games = 0;
  for (const s of sims) {
    const styles = cachedWinStyles(s);
    if (!styles) continue;
    s.seats.forEach((x, i) => {
      if (x.deckId === id && styles[i]) {
        profiles.push(styles[i]!);
        games += s.games.length;
      }
    });
  }
  return NextResponse.json({ winCons, chosen: chosen.length > 0, ...(games ? { record: { profile: combineProfiles(profiles), games } } : {}) });
}
