import { NextResponse } from "next/server";
import { getScryfall } from "@/lib/scryfall";

export const runtime = "nodejs";

export async function GET(req: Request) {
  const q = new URL(req.url).searchParams.get("q") ?? "";
  try {
    return NextResponse.json({ names: await getScryfall().autocomplete(q, req.signal) });
  } catch (err) {
    const status = (err as { status?: number }).status;
    const down = status === undefined || status === 429 || status >= 500;
    return NextResponse.json({ names: [], error: down ? "Scryfall isn't answering right now (it may be down for maintenance). Try again in a few minutes." : (err as Error).message }, { status: down ? 503 : 200 });
  }
}
