import { NextResponse } from "next/server";
import { getScryfall } from "@/lib/scryfall";

export const runtime = "nodejs";

export async function GET(req: Request) {
  const q = new URL(req.url).searchParams.get("q") ?? "";
  try {
    return NextResponse.json({ names: await getScryfall().autocomplete(q) });
  } catch {
    return NextResponse.json({ names: [] });
  }
}
