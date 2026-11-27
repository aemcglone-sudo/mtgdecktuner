import type { CustomRule, DeckSettings, ProtectRule, Role } from "@commander-tuner/core";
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
  /** Your description of how the deck works; Claude must follow it. */
  plan?: string;
  /** Protection rules (detected ones with your on/off choice, plus your own). */
  protect?: ProtectRule[];
  /** Set for decks imported as gauntlet opponents (EDHREC average decks, tournament decks). */
  gauntlet?: import("./gauntlet").GauntletSource;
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

export function listDecks(db: DB): Array<Omit<DeckRow, "text" | "settings"> & { gauntlet?: StoredSettings["gauntlet"] }> {
  return (db.prepare("SELECT id, name, text, settings, created_at, updated_at FROM decks ORDER BY updated_at DESC").all() as Raw[]).map((r) => {
    const { text: _t, settings, ...rest } = fromRaw(r);
    return { ...rest, gauntlet: settings.gauntlet };
  });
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
  db.prepare("UPDATE decks SET name = ?, text = ?, settings = ?, updated_at = ? WHERE id = ?").run(
    patch.name ?? cur.name,
    patch.text ?? cur.text,
    JSON.stringify(settings),
    new Date().toISOString(),
    id,
  );
  return getDeck(db, id);
}

export function deleteDeck(db: DB, id: number): void {
  db.prepare("DELETE FROM decks WHERE id = ?").run(id);
}
