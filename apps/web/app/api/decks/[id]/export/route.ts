import { NextResponse } from "next/server";
import { exportDecklist, parseDecklist, resolveDecklist, withCommanders, withFirstLineCommander } from "@commander-tuner/core";
import { getDb } from "@/lib/db";
import { getDeck } from "@/lib/decks";
import { getScryfall } from "@/lib/scryfall";
import { acceptedChanges } from "@/lib/tune";

export const runtime = "nodejs";

type Ctx = { params: Promise<{ id: string }> };

/** The current list in Moxfield-importable text, plus a change log of accepted swaps. */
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
  return NextResponse.json({ name: deck.name, text: exportDecklist(entries), changes, changelog });
}
