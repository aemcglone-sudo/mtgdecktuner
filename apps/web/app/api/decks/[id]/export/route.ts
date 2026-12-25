import { NextResponse } from "next/server";
import { EXPORT_FORMATS, exportDecklist, parseDecklist, resolveDecklist, withCommanders, withFirstLineCommander } from "@commander-tuner/core";
import { getDb } from "@/lib/db";
import { getDeck } from "@/lib/decks";
import { getScryfall } from "@/lib/scryfall";
import { acceptedChanges } from "@/lib/tune";

export const runtime = "nodejs";

type Ctx = { params: Promise<{ id: string }> };

/** The current list as text for Moxfield, Arena, MTGO and plain text, plus a change log of accepted swaps. */
export async function GET(_req: Request, { params }: Ctx) {
  const id = Number((await params).id);
  const deck = getDeck(getDb(), id);
  if (!deck) return NextResponse.json({ error: "Deck not found" }, { status: 404 });
  let parsed = parseDecklist(deck.text);
  parsed = deck.settings.commanders?.length ? withCommanders(parsed, deck.settings.commanders) : withFirstLineCommander(parsed);
  const { entries } = await resolveDecklist(parsed, getScryfall(), { suggest: false });
  const changes = acceptedChanges(id);
  const changelog = changes.length
    ? [`Changes to ${deck.name}`, "", ...changes.map((c) => `- ${c.cut}\n+ ${c.add}  (${c.role}: ${c.reason})`)].join("\n") + "\n"
    : "";
  // Images for every card in the change log (cut cards are no longer in the deck).
  const images: Record<string, string[]> = {};
  for (const n of changes.flatMap((c) => [c.cut, c.add])) {
    const card = getScryfall().cache.getByName(n) as import("@commander-tuner/core").Card | undefined;
    const urls = card?.faceImageUris?.length ? card.faceImageUris : card?.imageUri ? [card.imageUri] : [];
    if (urls.length) images[n] = urls;
  }
  const texts = Object.fromEntries(EXPORT_FORMATS.map((f) => [f, exportDecklist(entries, f)]));
  return NextResponse.json({ name: deck.name, text: texts.moxfield, texts, changes, changelog, images });
}
