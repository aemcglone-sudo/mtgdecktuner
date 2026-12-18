import { NextResponse } from "next/server";
import { MIN_GAMES, rankings } from "@/lib/rankings";

export const runtime = "nodejs";

export function GET() {
  return NextResponse.json({ rankings: rankings(), minGames: MIN_GAMES });
}
