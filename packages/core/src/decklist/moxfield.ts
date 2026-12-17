/**
 * Moxfield deck links: the deck id from a share link, and a deck from Moxfield's JSON (its v3
 * shape, `boards.<board>.cards`, and the older v2 shape, `<board>` maps at the top level).
 */

/** The deck id in a Moxfield link (moxfield.com/decks/<id>, with or without www, /primer, ?query). */
export function moxfieldDeckId(text: string): string | undefined {
  const m = /(?:https?:\/\/)?(?:www\.)?moxfield\.com\/decks\/([A-Za-z0-9_-]{6,})/i.exec(text.trim());
  return m?.[1];
}

export interface MoxfieldDeck {
  name: string;
  format?: string;
  commanders: string[];
  /** The 99 (or 98 with partners), "1 Card Name" lines. */
  main: string[];
  /** Cards Moxfield lists apart from the deck (companion, sideboard, maybeboard): not imported. */
  skipped: { companions: string[]; sideboard: number; maybeboard: number };
}

type MoxCard = { quantity?: number; card?: { name?: string } };
type MoxBoard = Record<string, MoxCard> | undefined;

function board(json: any, name: string): MoxBoard {
  return json?.boards?.[name]?.cards ?? json?.[name];
}

function lines(b: MoxBoard): Array<{ name: string; quantity: number }> {
  return Object.values(b ?? {})
    .map((c) => ({ name: c.card?.name ?? "", quantity: c.quantity ?? 1 }))
    .filter((c) => c.name)
    .sort((a, b) => a.name.localeCompare(b.name));
}

export function moxfieldToDeck(json: any): MoxfieldDeck {
  const commanders = lines(board(json, "commanders")).map((c) => c.name);
  const count = (b: MoxBoard) => lines(b).reduce((a, c) => a + c.quantity, 0);
  return {
    name: String(json?.name ?? "Moxfield deck"),
    format: json?.format,
    commanders,
    main: lines(board(json, "mainboard")).map((c) => `${c.quantity} ${c.name}`),
    skipped: { companions: lines(board(json, "companions")).map((c) => c.name), sideboard: count(board(json, "sideboard")), maybeboard: count(board(json, "maybeboard")) },
  };
}
