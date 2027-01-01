import { getDb } from "./db";
import { scryfallSearch } from "./proxies";

/**
 * Secret Lair printings, for the "Secret Lair art" option: each card's Secret Lair picture if it has one. Looked up on
 * Scryfall in batches and remembered in the database, misses included, so a game asks only about new names.
 */
const SETS = "(set:sld or set:slu or set:slc or set:slp or set:pssc)";
const REFRESH_MS = 14 * 24 * 3600_000; // new drops appear often: look again after two weeks

type Row = { name: string; urls: string; fetched_at: number };

function table() {
  const db = getDb();
  db.exec("CREATE TABLE IF NOT EXISTS secret_lair_art (name TEXT PRIMARY KEY, urls TEXT NOT NULL, fetched_at INTEGER NOT NULL)");
  return db;
}

const exact = (name: string) => `!"${name.replace(/"/g, "")}"`;

type Found = { name: string; card_faces?: Array<{ name: string; image_uris?: { normal?: string } }>; image_uris?: { normal?: string } };

/** Secret Lair image addresses by card name; names with no Secret Lair printing are left out. */
export async function secretLairArt(names: string[]): Promise<Record<string, string[]>> {
  const db = table();
  const want = [...new Set(names.filter((n) => n && n.length < 200))].slice(0, 400);
  const get = db.prepare("SELECT name, urls, fetched_at FROM secret_lair_art WHERE name = ?");
  const known = new Map<string, Row>();
  for (const n of want) {
    const r = get.get(n) as Row | undefined;
    if (r && Date.now() - r.fetched_at < REFRESH_MS) known.set(n, r);
  }
  const todo = want.filter((n) => !known.has(n));
  const batches: string[][] = [];
  for (const n of todo) {
    const last = batches.at(-1);
    if (last && [...last, n].map(exact).join(" or ").length < 700) last.push(n);
    else batches.push([n]);
  }
  const put = db.prepare("INSERT OR REPLACE INTO secret_lair_art (name, urls, fetched_at) VALUES (?, ?, ?)");
  for (const b of batches) {
    let found: Found[];
    try {
      found = (await scryfallSearch(`(${b.map(exact).join(" or ")}) ${SETS}`, { unique: "cards" })) as unknown as Found[];
    } catch {
      continue; // Scryfall unreachable: ask again next time
    }
    const byName = new Map<string, string[]>();
    for (const c of found) {
      const urls = c.card_faces?.some((f) => f.image_uris?.normal)
        ? c.card_faces.map((f) => f.image_uris?.normal).filter((u): u is string => !!u)
        : c.image_uris?.normal
          ? [c.image_uris.normal]
          : [];
      if (!urls.length) continue;
      byName.set(c.name, urls);
      // Forge and the table often name a double-faced card by its front face.
      const front = c.card_faces?.[0]?.name;
      if (front) byName.set(front, urls);
    }
    const now = Date.now();
    for (const n of b) {
      const urls = byName.get(n) ?? [];
      put.run(n, JSON.stringify(urls), now);
      known.set(n, { name: n, urls: JSON.stringify(urls), fetched_at: now });
    }
  }
  const out: Record<string, string[]> = {};
  for (const [n, r] of known) {
    const urls = JSON.parse(r.urls) as string[];
    if (urls.length) out[n] = urls;
  }
  return out;
}
