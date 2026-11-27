import { NextResponse } from "next/server";
import { edhrecDecks } from "@/lib/gauntlet";

export const runtime = "nodejs";

/** Most-played commanders on EDHREC (past two years). */
export async function GET() {
  try {
    return NextResponse.json({ commanders: (await edhrecDecks().popularCommanders()).slice(0, 40) });
  } catch (err) {
    return NextResponse.json({ commanders: [], error: (err as Error).message });
  }
}
