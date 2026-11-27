import { NextResponse } from "next/server";
import { simList } from "@/lib/simReport";

export const runtime = "nodejs";

/** Recent simulation runs across all decks. */
export async function GET() {
  return NextResponse.json({ sims: simList() });
}
