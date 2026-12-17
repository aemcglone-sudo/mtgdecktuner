import { NextResponse } from "next/server";
import { listSims } from "@/lib/forge";

export const runtime = "nodejs";

/** Simulations in progress, for the header pill. */
export function GET() {
  const running = listSims(undefined, 50, { goldfish: "include" })
    .filter((s) => s.status === "running")
    .map((s) => ({ id: s.id, deck: s.seats[0]?.name, games: s.games.length, of: s.request.games }));
  return NextResponse.json({ running });
}
