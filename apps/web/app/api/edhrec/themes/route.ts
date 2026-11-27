import { NextResponse } from "next/server";
import { detectCustomRules } from "@commander-tuner/core";
import { getEdhrec, getScryfall } from "@/lib/scryfall";

export const runtime = "nodejs";

/** EDHREC themes for a commander (or partner pair): ?names=A|B */
export async function GET(req: Request) {
  const raw = (new URL(req.url).searchParams.get("names") ?? "").split("|").map((s) => s.trim()).filter(Boolean);
  const ed = getEdhrec();
  if (!raw.length) return NextResponse.json({ themes: [], decks: 0, enabled: !!ed, rules: [] });
  try {
    const res = await getScryfall().resolveNames(raw);
    const cards = raw.map((n) => res.found.get(n)).filter((c) => !!c);
    // Deck-building rules from the commander's text (e.g. Rulebreaker), so the form can offer a splash.
    const rules = detectCustomRules(cards).map((r) => ({ label: r.label, description: r.description }));
    if (!ed) return NextResponse.json({ themes: [], decks: 0, enabled: false, rules });
    const page = await ed.page(raw.map((n) => res.found.get(n)?.name ?? n));
    return NextResponse.json({ themes: page?.themes ?? [], decks: page?.decks ?? 0, url: page?.url, enabled: true, rules });
  } catch (err) {
    return NextResponse.json({ themes: [], decks: 0, enabled: true, error: (err as Error).message });
  }
}
