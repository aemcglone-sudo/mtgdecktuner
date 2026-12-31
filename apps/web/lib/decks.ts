import type { CustomRule, DeckSettings, ProtectRule, Role } from "@commander-tuner/core";
import { parseDecklist, withFirstLineCommander } from "@commander-tuner/core";
import type { DB } from "./db";

/** Everything the user chose for a deck, stored as JSON next to the list text. */
export interface StoredSettings {
  commanders?: string[];
  rules?: CustomRule[];
  overrides?: Record<string, Role[]>;
  bracketId?: string;
  deck?: DeckSettings;
  /** Commander Spellbook combo ids you reviewed and accepted for this deck. */
  acceptedCombos?: string[];
  /** Cards tuning must never cut in this deck (in addition to the default staples). */
  keep?: string[];
  /** Only cards available on MTG Arena: tuning never suggests cards that aren't. */
  arenaOnly?: boolean;
  /** Your description of how the deck works; Claude must follow it. */
  plan?: string;
  /** The ways this deck wins, chosen from the app's suggestions or written by you. Their key cards are never cut. */
  winCons?: import("@commander-tuner/core").WinCon[];
  /** Protection rules (detected ones with your on/off choice, plus your own). */
  protect?: ProtectRule[];
  /** Set for decks imported as gauntlet opponents (EDHREC average decks, tournament decks). */
  gauntlet?: import("./gauntlet").GauntletSource;
  /** A deck loaded only to play against (a pasted Moxfield link): hidden from My decks, Rankings and the gauntlet. */
  visitor?: { source: "moxfield"; id: string; url: string; fetchedAt: string };
}

export interface DeckRow {
  id: number;
  name: string;
  text: string;
  settings: StoredSettings;
  createdAt: string;
  updatedAt: string;
}

type Raw = { id: number; name: string; text: string; settings: string; created_at: string; updated_at: string };
const fromRaw = (r: Raw): DeckRow => ({
  id: r.id,
  name: r.name,
  text: r.text,
  settings: JSON.parse(r.settings) as StoredSettings,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

export type DeckListItem = Omit<DeckRow, "text" | "settings"> & {
  gauntlet?: StoredSettings["gauntlet"];
  commanders?: string[];
  bracketId?: string;
};

export function listDecks(db: DB): DeckListItem[] {
  return (db.prepare("SELECT id, name, text, settings, created_at, updated_at FROM decks ORDER BY updated_at DESC").all() as Raw[]).filter((r) => !(JSON.parse(r.settings) as StoredSettings).visitor).map((r) => {
    const { text: _t, settings, ...rest } = fromRaw(r);
    const commanders = settings.commanders?.length ? settings.commanders : withFirstLineCommander(parseDecklist(r.text)).commanders;
    return { ...rest, gauntlet: settings.gauntlet, commanders, bracketId: settings.bracketId };
  });
}

/** Deck names must be distinct (ignoring case and surrounding spaces). */
export function nameTaken(db: DB, name: string, exceptId?: number): boolean {
  const r = db.prepare("SELECT id FROM decks WHERE lower(trim(name)) = lower(trim(?)) AND id != ?").get(name, exceptId ?? -1);
  return !!r;
}

/** A name problem to show the user, or undefined when the name is fine. */
export function nameProblem(db: DB, name: string | undefined, exceptId?: number): string | undefined {
  const n = name?.trim() ?? "";
  if (!n) return "Give the deck a name.";
  if (n.length > 80) return "Keep the name under 80 characters.";
  if (nameTaken(db, n, exceptId)) return `You already have a deck called “${n}”. Pick a different name.`;
  return undefined;
}

/** For automatic names (e.g. imported gauntlet decks): add " (2)", " (3)"… until it's free. */
export function uniqueName(db: DB, base: string): string {
  let name = base;
  for (let i = 2; nameTaken(db, name); i++) name = `${base} (${i})`;
  return name;
}

export function getDeck(db: DB, id: number): DeckRow | undefined {
  const r = db.prepare("SELECT * FROM decks WHERE id = ?").get(id) as Raw | undefined;
  return r ? fromRaw(r) : undefined;
}

export function createDeck(db: DB, name: string, text: string, settings: StoredSettings = {}): DeckRow {
  const now = new Date().toISOString();
  const info = db.prepare("INSERT INTO decks (name, text, settings, created_at, updated_at) VALUES (?, ?, ?, ?, ?)").run(name, text, JSON.stringify(settings), now, now);
  return getDeck(db, Number(info.lastInsertRowid))!;
}

export function updateDeck(db: DB, id: number, patch: { name?: string; text?: string; settings?: Partial<StoredSettings> }): DeckRow | undefined {
  const cur = getDeck(db, id);
  if (!cur) return undefined;
  const settings = { ...cur.settings, ...patch.settings };
  // A rename alone doesn't change the deck, so it keeps its version time (and cached analysis).
  const renameOnly = patch.name !== undefined && patch.text === undefined && patch.settings === undefined;
  db.prepare("UPDATE decks SET name = ?, text = ?, settings = ?, updated_at = ? WHERE id = ?").run(
    patch.name?.trim() ?? cur.name,
    patch.text ?? cur.text,
    JSON.stringify(settings),
    renameOnly ? cur.updatedAt : new Date().toISOString(),
    id,
  );
  return getDeck(db, id);
}

export function deleteDeck(db: DB, id: number): void {
  db.prepare("DELETE FROM decks WHERE id = ?").run(id);
}
