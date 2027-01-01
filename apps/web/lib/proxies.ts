import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { PDFDocument, type PDFImage, rgb } from "pdf-lib";
import { getDb } from "./db";
import { getDeck } from "./decks";
import { analysisJob } from "./jobs";

/**
 * Printable proxy sheets for a deck, laid out like MTG Print: real card size (63 × 88 mm) with a
 * 1.5 mm black bleed around each card, cut guides in the margins and white cut marks between the cards. You can pick the printing of
 * each card. Double-faced cards print both faces side by side in the same row (or the front only).
 * Images are Scryfall's "large" scans (about 270 dpi at card size), cached on disk.
 */

export interface ProxyOptions {
  /** 8 per page landscape (like MTG Print) or 9 per page portrait (fewer pages). */
  layout: 8 | 9;
  paper: "letter" | "a4";
  /** Include basic lands. */
  basics: boolean;
  /** Default printing for cards you haven't picked: without crossover art ("classic") or the app's. */
  art: "classic" | "app";
  /** Double-faced cards: print both faces, or the front only. */
  faces: "both" | "front";
}

/** One printing of a card, with a large image URL per face (two for double-faced cards). */
export interface Printing {
  id: string;
  set: string;
  setName: string;
  number: string;
  released: string;
  faces: string[];
  /** Crossover (Universes Beyond) printing. */
  ub: boolean;
  /** Promo, showcase, borderless, full art, etc., in a few words. */
  look?: string;
}

/** A deck card as it will print. */
export interface ProxyEntry {
  name: string;
  quantity: number;
  isCommander: boolean;
  basic: boolean;
  /** Large image URL per face that will print. */
  faces: string[];
  /** The card has more than one face with its own image (transform, modal double-faced…). */
  doubleFaced: boolean;
  /** Set and number of the printing, when known. */
  printing?: { id?: string; set: string; setName?: string; number?: string };
  /** You picked this printing. */
  chosen: boolean;
}

const MM = 72 / 25.4;
const TRIM_W = 63 * MM;
const TRIM_H = 88 * MM;
const BLEED = 1.5 * MM;
const CELL_W = TRIM_W + 2 * BLEED;
const CELL_H = TRIM_H + 2 * BLEED;
const PAPER = { letter: [612, 792], a4: [595.28, 841.89] } as const;

const UA = () => process.env.SCRYFALL_USER_AGENT || "PodLab/0.1 (personal deck tool)";
const g = globalThis as unknown as { __ctPrintings?: Map<string, Printing>; __ctPrintList?: Map<string, Printing[]> };
/** Classic default printing per card name. */
const classicCache = (g.__ctPrintings ??= new Map());
/** Every printing per card name. */
const listCache = (g.__ctPrintList ??= new Map());

type ScryCard = {
  id: string;
  name: string;
  set: string;
  set_name: string;
  collector_number: string;
  released_at: string;
  promo?: boolean;
  full_art?: boolean;
  border_color?: string;
  frame_effects?: string[];
  promo_types?: string[];
  security_stamp?: string;
  image_uris?: { large?: string };
  card_faces?: Array<{ image_uris?: { large?: string } }>;
};

function toPrinting(c: ScryCard): Printing | undefined {
  const faces = c.card_faces?.some((f) => f.image_uris?.large)
    ? c.card_faces.map((f) => f.image_uris?.large).filter((u): u is string => !!u)
    : c.image_uris?.large
      ? [c.image_uris.large]
      : [];
  if (!faces.length) return undefined;
  const look = [
    c.border_color === "borderless" ? "borderless" : "",
    c.full_art ? "full art" : "",
    ...(c.frame_effects ?? []).filter((f) => ["showcase", "extendedart", "etched", "inverted"].includes(f)).map((f) => (f === "extendedart" ? "extended art" : f)),
    c.promo ? "promo" : "",
  ].filter(Boolean);
  return {
    id: c.id,
    set: c.set.toUpperCase(),
    setName: c.set_name,
    number: c.collector_number,
    released: c.released_at,
    faces,
    ub: c.security_stamp === "triangle",
    ...(look.length ? { look: [...new Set(look)].join(", ") } : {}),
  };
}

export async function scryfallSearch(q: string, extra: Record<string, string>): Promise<ScryCard[]> {
  const out: ScryCard[] = [];
  let url: string | undefined = `https://api.scryfall.com/cards/search?${new URLSearchParams({ q, ...extra })}`;
  while (url) {
    const res: Response = await fetch(url, { headers: { "User-Agent": UA(), Accept: "application/json" }, signal: AbortSignal.timeout(30_000) });
    if (res.status === 404) break; // no matches
    if (!res.ok) throw new Error(`Scryfall search failed (HTTP ${res.status})`);
    const j = (await res.json()) as { data: ScryCard[]; has_more?: boolean; next_page?: string };
    out.push(...j.data);
    url = j.has_more ? j.next_page : undefined;
    await new Promise((r) => setTimeout(r, 120)); // Scryfall asks for 50–100 ms between requests
  }
  return out;
}

const exact = (name: string) => `!"${name.replace(/"/g, "")}"`;

/** Every paper printing of a card, newest first. */
export async function listPrintings(name: string): Promise<Printing[]> {
  const hit = listCache.get(name);
  if (hit) return hit;
  const list = (await scryfallSearch(`${exact(name)} game:paper`, { unique: "prints", order: "released", dir: "desc" })).map(toPrinting).filter((p): p is Printing => !!p);
  listCache.set(name, list);
  return list;
}

/** Each card's preferred printing without crossover art (Scryfall's prefer:notub). */
async function classicPrintings(names: string[]): Promise<Map<string, Printing>> {
  const todo = [...new Set(names)].filter((n) => !classicCache.has(n));
  const batches: string[][] = [];
  for (const n of todo) {
    const last = batches.at(-1);
    if (last && [...last, n].map(exact).join(" or ").length < 800) last.push(n);
    else batches.push([n]);
  }
  for (const b of batches) {
    for (const c of await scryfallSearch(`(${b.map(exact).join(" or ")}) prefer:notub`, { unique: "cards" })) {
      const p = toPrinting(c);
      if (p) classicCache.set(c.name, p);
    }
  }
  return new Map(names.filter((n) => classicCache.has(n)).map((n) => [n, classicCache.get(n)!]));
}

/** Printings you picked for this deck, by card name. */
export function chosenPrintings(deckId: number): Map<string, Printing> {
  const rows = getDb().prepare("SELECT card_name, json FROM deck_printings WHERE deck_id = ?").all(deckId) as Array<{ card_name: string; json: string }>;
  return new Map(rows.map((r) => [r.card_name, JSON.parse(r.json) as Printing]));
}

/** Pick a printing for a card in this deck, or clear the pick (null). */
export function setPrinting(deckId: number, cardName: string, printing: Printing | null) {
  const db = getDb();
  if (printing) db.prepare("INSERT OR REPLACE INTO deck_printings (deck_id, card_name, json) VALUES (?, ?, ?)").run(deckId, cardName, JSON.stringify(printing));
  else db.prepare("DELETE FROM deck_printings WHERE deck_id = ? AND card_name = ?").run(deckId, cardName);
}

/** The deck's cards as they'll print (commanders first, then A–Z), with the printing each will use. */
export async function proxyList(deckId: number, art: ProxyOptions["art"]): Promise<{ deckName: string; entries: ProxyEntry[]; missing: string[] }> {
  const deck = getDeck(getDb(), deckId);
  if (!deck) throw new Error("Deck not found");
  const a = await analysisJob(deck).promise;
  const chosen = chosenPrintings(deckId);
  const sorted = [...a.entries].sort((x, y) => Number(y.isCommander) - Number(x.isCommander) || (x.card?.name ?? x.inputName).localeCompare(y.card?.name ?? y.inputName));
  const classic = art === "classic" ? await classicPrintings(sorted.filter((e) => e.card && !chosen.has(e.card.name)).map((e) => e.card!.name)).catch(() => new Map<string, Printing>()) : new Map<string, Printing>();
  const missing: string[] = [];
  const entries: ProxyEntry[] = [];
  for (const e of sorted) {
    const c = e.card;
    if (!c) {
      missing.push(e.inputName);
      continue;
    }
    const basic = /\bBasic\b.*\bLand\b/.test(c.typeLine);
    const pick = chosen.get(c.name) ?? classic.get(c.name);
    const appFaces = (c.faceImageUris?.length ? c.faceImageUris : c.imageUri ? [c.imageUri] : []).map((u) => u.replace("/normal/", "/large/"));
    const faces = pick?.faces ?? appFaces;
    if (!faces.length) {
      missing.push(c.name);
      continue;
    }
    entries.push({
      name: c.name,
      quantity: e.quantity,
      isCommander: e.isCommander,
      basic,
      faces,
      doubleFaced: faces.length > 1,
      ...(pick ? { printing: { id: pick.id, set: pick.set, setName: pick.setName, number: pick.number } } : {}),
      chosen: chosen.has(c.name),
    });
  }
  return { deckName: deck.name, entries, missing };
}

const cacheDir = () => join(dirname(resolve(process.env.DB_PATH ?? "./data/commander-tuner.db")), "card-images");

/** Download (or read from the disk cache) one card image. */
async function imageBytes(url: string): Promise<Uint8Array> {
  const u = new URL(url);
  const key = u.pathname.replace(/^\/+/, "").replace(/\//g, "_");
  const file = join(cacheDir(), key);
  if (existsSync(file)) return readFileSync(file);
  let lastErr: unknown;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetch(url, { headers: { "User-Agent": UA(), Accept: "image/jpeg" }, signal: AbortSignal.timeout(30_000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const bytes = new Uint8Array(await res.arrayBuffer());
      mkdirSync(cacheDir(), { recursive: true });
      writeFileSync(file, bytes);
      return bytes;
    } catch (err) {
      lastErr = err;
      await new Promise((r) => setTimeout(r, 500 * (attempt + 1)));
    }
  }
  throw new Error(`Could not download the image for ${url}: ${(lastErr as Error).message}`);
}

/** Run `fn` over `items` with at most `n` at a time. */
async function pool<T, R>(items: T[], n: number, fn: (t: T, i: number) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(n, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i]!, i);
      }
    }),
  );
  return out;
}

/**
 * Lay units (a card's faces) into rows of `cols` slots, never splitting a unit across rows. When a
 * unit doesn't fit the rest of a row, the next unit that does fills the gap. Returns rows of URLs
 * (null = empty slot).
 */
export function packRows(units: string[][], cols: number): Array<Array<string | null>> {
  const queue = [...units];
  const rows: Array<Array<string | null>> = [];
  while (queue.length) {
    const row: Array<string | null> = [];
    for (;;) {
      const room = cols - row.length;
      const i = queue.findIndex((u) => u.length <= room);
      if (room === 0 || i < 0) break;
      row.push(...queue.splice(i, 1)[0]!);
    }
    if (!row.length) row.push(...queue.shift()!.slice(0, cols)); // a unit wider than a row (never for 2 faces)
    while (row.length < cols) row.push(null);
    rows.push(row);
  }
  return rows;
}

export async function buildProxyPdf(deckId: number, opts: ProxyOptions): Promise<{ pdf: Uint8Array; deckName: string; cards: number; pages: number; missing: string[] }> {
  const { deckName, entries, missing } = await proxyList(deckId, opts.art);
  const units: string[][] = [];
  for (const e of entries) {
    if (!opts.basics && e.basic) continue;
    const faces = opts.faces === "front" ? e.faces.slice(0, 1) : e.faces;
    for (let i = 0; i < e.quantity; i++) units.push(faces);
  }
  if (!units.length) throw new Error("No cards with images to print.");

  const urls = [...new Set(units.flat())];
  const bytes = await pool(urls, 6, (url) => imageBytes(url));
  const doc = await PDFDocument.create();
  doc.setTitle(`${deckName} (proxies)`);
  doc.setCreator("PodLab");
  const images = new Map<string, PDFImage>();
  for (const [i, url] of urls.entries()) images.set(url, await doc.embedJpg(bytes[i]!));

  const [pw, ph] = PAPER[opts.paper];
  const landscape = opts.layout === 8;
  const W = landscape ? ph : pw;
  const H = landscape ? pw : ph;
  const cols = landscape ? 4 : 3;
  const rowsPerPage = landscape ? 2 : 3;
  const gridW = cols * CELL_W;
  const gridH = rowsPerPage * CELL_H;
  const x0 = (W - gridW) / 2;
  const y0 = (H - gridH) / 2;
  const guide = rgb(0.75, 0.75, 0.75);
  const rows = packRows(units, cols);

  for (let p = 0; p * rowsPerPage < rows.length; p++) {
    const page = doc.addPage([W, H]);
    rows.slice(p * rowsPerPage, (p + 1) * rowsPerPage).forEach((row, r) =>
      row.forEach((url, col) => {
        if (!url) return;
        const x = x0 + col * CELL_W;
        const y = y0 + gridH - (r + 1) * CELL_H;
        page.drawRectangle({ x, y, width: CELL_W, height: CELL_H, color: rgb(0, 0, 0) });
        page.drawImage(images.get(url)!, { x: x + BLEED, y: y + BLEED, width: TRIM_W, height: TRIM_H });
      }),
    );
    // Cut marks between the cards too: white lines in the black bleed where cards meet, along every cut line,
    // so they're still there once the margins (and their guides) have been cut away.
    const mark = rgb(1, 1, 1);
    // Each mark runs 3 mm past the corner along the cut line (on the cut itself, so nothing of it is left on the card).
    const EXT = 3 * MM;
    const xs = Array.from({ length: cols }, (_, c) => [x0 + c * CELL_W + BLEED, x0 + (c + 1) * CELL_W - BLEED]).flat();
    const ys = Array.from({ length: rowsPerPage }, (_, r) => [y0 + r * CELL_H + BLEED, y0 + (r + 1) * CELL_H - BLEED]).flat();
    for (let k = 0; k <= rowsPerPage; k++) {
      const by = y0 + k * CELL_H;
      const [lo, hi] = [k === 0 ? by : by - BLEED - EXT, k === rowsPerPage ? by : by + BLEED + EXT];
      for (const gx of xs) page.drawLine({ start: { x: gx, y: lo }, end: { x: gx, y: hi }, thickness: 0.5, color: mark });
    }
    for (let k = 0; k <= cols; k++) {
      const bx = x0 + k * CELL_W;
      const [lo, hi] = [k === 0 ? bx : bx - BLEED - EXT, k === cols ? bx : bx + BLEED + EXT];
      for (const gy of ys) page.drawLine({ start: { x: lo, y: gy }, end: { x: hi, y: gy }, thickness: 0.5, color: mark });
    }
    // Cut guides in the margins, lined up with every card edge.
    for (let col = 0; col < cols; col++)
      for (const gx of [x0 + col * CELL_W + BLEED, x0 + (col + 1) * CELL_W - BLEED]) {
        page.drawLine({ start: { x: gx, y: 0 }, end: { x: gx, y: y0 - 2 }, thickness: 0.5, color: guide });
        page.drawLine({ start: { x: gx, y: y0 + gridH + 2 }, end: { x: gx, y: H }, thickness: 0.5, color: guide });
      }
    for (let row = 0; row < rowsPerPage; row++)
      for (const gy of [y0 + row * CELL_H + BLEED, y0 + (row + 1) * CELL_H - BLEED]) {
        page.drawLine({ start: { x: 0, y: gy }, end: { x: x0 - 2, y: gy }, thickness: 0.5, color: guide });
        page.drawLine({ start: { x: x0 + gridW + 2, y: gy }, end: { x: W, y: gy }, thickness: 0.5, color: guide });
      }
  }
  return { pdf: await doc.save(), deckName, cards: units.reduce((a, u) => a + u.length, 0), pages: doc.getPageCount(), missing };
}
