import { NextResponse } from "next/server";
import { getEdhrec, getScryfall } from "@/lib/scryfall";

export const runtime = "nodejs";

/** EDHREC themes for a commander (or partner pair): ?names=A|B */
export async function GET(req: Request) {
  const raw = (new URL(req.url).searchParams.get("names") ?? "").split("|").map((s) => s.trim()).filter(Boolean);
  const ed = getEdhrec();
  if (!raw.length || !ed) return NextResponse.json({ themes: [], decks: 0, enabled: !!ed });
  try {
    const res = await getScryfall().resolveNames(raw);
    const names = raw.map((n) => res.found.get(n)?.name ?? n);
    const page = await ed.page(names);
    return NextResponse.json({ themes: page?.themes ?? [], decks: page?.decks ?? 0, url: page?.url, enabled: true });
  } catch (err) {
    return NextResponse.json({ themes: [], decks: 0, enabled: true, error: (err as Error).message });
  }
}
