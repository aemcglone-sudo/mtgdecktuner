import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { PDFDocument, type PDFImage, rgb } from "pdf-lib";
import { getDb } from "./db";
import { getDeck } from "./decks";
import { analysisJob } from "./jobs";

/**
 * Printable proxy sheets for a deck, laid out like MTG Print: real card size (63 × 88 mm) with a
 * 1.5 mm black bleed around each card, cut guides in the margins, both faces of double-faced cards.
 * Images are Scryfall's "large" scans (about 270 dpi at card size), cached on disk.
 */

export interface ProxyOptions {
  /** 8 per page landscape (like MTG Print) or 9 per page portrait (fewer pages). */
  layout: 8 | 9;
  paper: "letter" | "a4";
  /** Include basic lands. */
  basics: boolean;
  /** "classic": prefer printings without crossover (Universes Beyond) art; "app": the printing the app shows. */
  art: "classic" | "app";
}

const MM = 72 / 25.4;
const TRIM_W = 63 * MM;
const TRIM_H = 88 * MM;
const BLEED = 1.5 * MM;
const CELL_W = TRIM_W + 2 * BLEED;
const CELL_H = TRIM_H + 2 * BLEED;
const PAPER = { letter: [612, 792], a4: [595.28, 841.89] } as const;

export interface ProxyCard {
  name: string;
  /** Scryfall "large" image URL of one face. */
  url: string;
}

/** The deck's cards in print order (commanders first, then A–Z), one entry per copy and face. */
export async function proxyCards(deckId: number, basics: boolean, art: ProxyOptions["art"] = "app"): Promise<{ deckName: string; cards: ProxyCard[]; missing: string[] }> {
  const deck = getDeck(getDb(), deckId);
  if (!deck) throw new Error("Deck not found");
  const a = await analysisJob(deck).promise;
  const missing: string[] = [];
  const entries = [...a.entries].sort((x, y) => Number(y.isCommander) - Number(x.isCommander) || (x.card?.name ?? x.inputName).localeCompare(y.card?.name ?? y.inputName));
  const cards: ProxyCard[] = [];
  const classic = art === "classic" ? await classicPrintings(entries.filter((e) => e.card).map((e) => e.card!.name)).catch(() => new Map<string, string[]>()) : new Map<string, string[]>();
  for (const e of entries) {
    const c = e.card;
    if (!c) {
      missing.push(e.inputName);
      continue;
    }
    if (!basics && /\bBasic\b.*\bLand\b/.test(c.typeLine)) continue;
    const faces = classic.get(c.name) ?? (c.faceImageUris?.length ? c.faceImageUris : c.imageUri ? [c.imageUri] : []);
    if (!faces.length) {
      missing.push(c.name);
      continue;
    }
    for (let i = 0; i < e.quantity; i++) for (const f of faces) cards.push({ name: c.name, url: f.replace("/normal/", "/large/") });
  }
  return { deckName: deck.name, cards, missing };
}

const UA = () => process.env.SCRYFALL_USER_AGENT || "CommanderTuner/0.1 (personal deck tool)";
const g = globalThis as unknown as { __ctPrintings?: Map<string, string[]> };
const printings = (g.__ctPrintings ??= new Map());

/**
 * Each card's preferred printing without crossover art (Scryfall's prefer:notub), as large image URLs
 * per face. Names are looked up in batches; cards with only crossover printings keep those.
 */
async function classicPrintings(names: string[]): Promise<Map<string, string[]>> {
  const todo = [...new Set(names)].filter((n) => !printings.has(n));
  const batches: string[][] = [];
  for (const n of todo) {
    const last = batches.at(-1);
    const q = (b: string[]) => b.map((x) => `!"${x.replace(/"/g, "")}"`).join(" or ");
    if (last && q([...last, n]).length < 800) last.push(n);
    else batches.push([n]);
  }
  for (const b of batches) {
    const q = `(${b.map((x) => `!"${x.replace(/"/g, "")}"`).join(" or ")}) prefer:notub`;
    let url: string | undefined = `https://api.scryfall.com/cards/search?unique=cards&q=${encodeURIComponent(q)}`;
    while (url) {
      const res: Response = await fetch(url, { headers: { "User-Agent": UA(), Accept: "application/json" }, signal: AbortSignal.timeout(30_000) });
      if (!res.ok) break;
      const j = (await res.json()) as { data: Array<{ name: string; image_uris?: { large?: string }; card_faces?: Array<{ image_uris?: { large?: string } }> }>; has_more?: boolean; next_page?: string };
      for (const c of j.data) {
        const faces = c.image_uris?.large ? [c.image_uris.large] : (c.card_faces ?? []).map((f) => f.image_uris?.large).filter((u): u is string => !!u);
        if (faces.length) printings.set(c.name, faces);
      }
      url = j.has_more ? j.next_page : undefined;
      await new Promise((r) => setTimeout(r, 120)); // Scryfall asks for 50–100 ms between requests
    }
  }
  return new Map(names.filter((n) => printings.has(n)).map((n) => [n, printings.get(n)!]));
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

export async function buildProxyPdf(deckId: number, opts: ProxyOptions, progress?: (p: { pct: number; stage: string }) => void): Promise<{ pdf: Uint8Array; deckName: string; cards: number; pages: number; missing: string[] }> {
  progress?.({ pct: 0, stage: "Choosing printings" });
  const { deckName, cards, missing } = await proxyCards(deckId, opts.basics, opts.art);
  if (!cards.length) throw new Error("No cards with images to print.");

  // Download each distinct image once.
  const urls = [...new Set(cards.map((c) => c.url))];
  let got = 0;
  const bytes = await pool(urls, 6, async (url) => {
    const b = await imageBytes(url);
    got++;
    progress?.({ pct: Math.round((got / urls.length) * 90), stage: `Card images: ${got} of ${urls.length}` });
    return b;
  });

  const doc = await PDFDocument.create();
  doc.setTitle(`${deckName} (proxies)`);
  doc.setCreator("Commander Tuner");
  const images = new Map<string, PDFImage>();
  for (const [i, url] of urls.entries()) images.set(url, await doc.embedJpg(bytes[i]!));

  const [pw, ph] = PAPER[opts.paper];
  const landscape = opts.layout === 8;
  const W = landscape ? ph : pw;
  const H = landscape ? pw : ph;
  const cols = landscape ? 4 : 3;
  const rows = landscape ? 2 : 3;
  const perPage = cols * rows;
  const gridW = cols * CELL_W;
  const gridH = rows * CELL_H;
  const x0 = (W - gridW) / 2;
  const y0 = (H - gridH) / 2;
  const guide = rgb(0.75, 0.75, 0.75);

  for (let p = 0; p * perPage < cards.length; p++) {
    const page = doc.addPage([W, H]);
    const slice = cards.slice(p * perPage, (p + 1) * perPage);
    slice.forEach((c, i) => {
      const col = i % cols;
      const row = Math.floor(i / cols);
      const x = x0 + col * CELL_W;
      const y = y0 + gridH - (row + 1) * CELL_H;
      page.drawRectangle({ x, y, width: CELL_W, height: CELL_H, color: rgb(0, 0, 0) });
      page.drawImage(images.get(c.url)!, { x: x + BLEED, y: y + BLEED, width: TRIM_W, height: TRIM_H });
    });
    // Cut guides in the margins, lined up with every card edge.
    for (let col = 0; col < cols; col++)
      for (const gx of [x0 + col * CELL_W + BLEED, x0 + (col + 1) * CELL_W - BLEED]) {
        page.drawLine({ start: { x: gx, y: 0 }, end: { x: gx, y: y0 - 2 }, thickness: 0.5, color: guide });
        page.drawLine({ start: { x: gx, y: y0 + gridH + 2 }, end: { x: gx, y: H }, thickness: 0.5, color: guide });
      }
    for (let row = 0; row < rows; row++)
      for (const gy of [y0 + row * CELL_H + BLEED, y0 + (row + 1) * CELL_H - BLEED]) {
        page.drawLine({ start: { x: 0, y: gy }, end: { x: x0 - 2, y: gy }, thickness: 0.5, color: guide });
        page.drawLine({ start: { x: x0 + gridW + 2, y: gy }, end: { x: W, y: gy }, thickness: 0.5, color: guide });
      }
  }
  progress?.({ pct: 100, stage: "Done" });
  return { pdf: await doc.save(), deckName, cards: cards.length, pages: doc.getPageCount(), missing };
}
