import { type Check, type DeckDiff, diffDecklists } from "@commander-tuner/core";
import { getDb } from "./db";
import { type DeckRow, type StoredSettings, getDeck, updateDeck } from "./decks";
import { analyze } from "./analyze";
import { getScryfall } from "./scryfall";

export interface DeckVersion {
  id: number;
  deckId: number;
  number: number;
  label: string;
  text: string;
  settings: StoredSettings;
  createdAt: string;
}

type Row = { id: number; deck_id: number; number: number; label: string; text: string; settings: string; created_at: string };
const fromRow = (r: Row): DeckVersion => ({
  id: r.id,
  deckId: r.deck_id,
  number: r.number,
  label: r.label,
  text: r.text,
  settings: JSON.parse(r.settings) as StoredSettings,
  createdAt: r.created_at,
});

export function listVersions(deckId: number): DeckVersion[] {
  return (getDb().prepare("SELECT * FROM deck_versions WHERE deck_id = ? ORDER BY number DESC").all(deckId) as Row[]).map(fromRow);
}

export function getVersion(deckId: number, id: number): DeckVersion | undefined {
  const r = getDb().prepare("SELECT * FROM deck_versions WHERE deck_id = ? AND id = ?").get(deckId, id) as Row | undefined;
  return r ? fromRow(r) : undefined;
}

/** Snapshot the deck's current list and settings as the next version number. */
export function saveVersion(deck: DeckRow, label: string): DeckVersion {
  const db = getDb();
  const next = ((db.prepare("SELECT MAX(number) AS n FROM deck_versions WHERE deck_id = ?").get(deck.id) as { n: number | null }).n ?? 0) + 1;
  const info = db
    .prepare("INSERT INTO deck_versions (deck_id, number, label, text, settings, created_at) VALUES (?, ?, ?, ?, ?, ?)")
    .run(deck.id, next, label.trim() || `Version ${next}`, deck.text, JSON.stringify(deck.settings), new Date().toISOString());
  return getVersion(deck.id, Number(info.lastInsertRowid))!;
}

/** Restore a version. The current state is saved as a version first, so nothing is lost. */
export function restoreVersion(deckId: number, versionId: number): { saved: DeckVersion; restored: DeckVersion } {
  const db = getDb();
  const deck = getDeck(db, deckId);
  const v = getVersion(deckId, versionId);
  if (!deck || !v) throw new Error("Version not found");
  const saved = saveVersion(deck, `Before restoring v${v.number}`);
  updateDeck(db, deckId, { text: v.text, settings: v.settings });
  return { saved, restored: v };
}

export interface Comparison {
  a: { label: string; text: string };
  b: { label: string; text: string };
  diff: DeckDiff;
  checks: Array<{ id: string; label: string; target: string; a?: Pick<Check, "value" | "status" | "direction" | "range">; b?: Pick<Check, "value" | "status" | "direction" | "range"> }>;
  cards: { a: number; b: number };
  /** Images for the cards that changed, for hover previews. */
  images: Record<string, string[]>;
}

/**
 * Compare two versions (or a version and the current deck): cards added/removed, and every audit
 * check side by side. Both audits run in code from cached card data.
 */
export async function compare(deck: DeckRow, a: DeckVersion | "current", b: DeckVersion | "current"): Promise<Comparison> {
  const pick = (x: DeckVersion | "current") =>
    x === "current" ? { label: "Current", text: deck.text, settings: deck.settings } : { label: `v${x.number} · ${x.label}`, text: x.text, settings: x.settings };
  const A = pick(a);
  const B = pick(b);
  const [ra, rb] = [await analyze(A.text, A.settings), await analyze(B.text, B.settings)];
  const bMap = new Map(rb.audit.checks.map((c) => [c.id, c]));
  const ids = [...new Set([...ra.audit.checks.map((c) => c.id), ...rb.audit.checks.map((c) => c.id)])];
  const aMap = new Map(ra.audit.checks.map((c) => [c.id, c]));
  return {
    a: { label: A.label, text: A.text },
    b: { label: B.label, text: B.text },
    diff: diffDecklists(A.text, B.text),
    checks: ids.map((id) => {
      const ca = aMap.get(id);
      const cb = bMap.get(id);
      return {
        id,
        label: (cb ?? ca)!.label,
        target: (cb ?? ca)!.target,
        a: ca && { value: ca.value, status: ca.status, direction: ca.direction, range: ca.range },
        b: cb && { value: cb.value, status: cb.status, direction: cb.direction, range: cb.range },
      };
    }),
    cards: { a: ra.validation.totalCards, b: rb.validation.totalCards },
    images: imagesFor([...diffNames(A.text, B.text)]),
  };
}

function diffNames(a: string, b: string): string[] {
  const d = diffDecklists(a, b);
  return [...d.added, ...d.removed].map((x) => x.name);
}

function imagesFor(names: string[]): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  const cache = getScryfall().cache;
  for (const n of names) {
    const c = cache.getByName(n) as import("@commander-tuner/core").Card | undefined;
    const urls = c?.faceImageUris?.length ? c.faceImageUris : c?.imageUri ? [c.imageUri] : [];
    if (urls.length) out[n] = urls;
  }
  return out;
}
