/**
 * Fetch real Scryfall data for every card used by the tests and write it to
 * test/fixtures/cards.json, so tests run offline against real oracle text.
 *   npm run fixtures -w @commander-tuner/core
 */
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { MemoryCardCache, ScryfallClient, parseDecklist } from "../src/index";

const dir = join(import.meta.dirname, "../test/fixtures");
const names = new Set<string>();
for (const f of readdirSync(join(dir, "decklists"))) {
  for (const l of parseDecklist(readFileSync(join(dir, "decklists", f), "utf8")).cards) names.add(l.name);
}
for (const n of readFileSync(join(dir, "extra-cards.txt"), "utf8").split("\n")) if (n.trim()) names.add(n.trim());
// Every card on recorded EDHREC pages (deck-builder tests).
for (const f of readdirSync(dir).filter((x) => x.startsWith("edhrec-") && x.endsWith(".json"))) {
  const raw = JSON.parse(readFileSync(join(dir, f), "utf8"));
  for (const l of raw.container.json_dict.cardlists) for (const cv of l.cardviews) names.add(cv.name);
}

const cache = new MemoryCardCache();
const client = new ScryfallClient({ userAgent: "CommanderTuner/0.1 (fixture builder)", cache });
const res = await client.resolveNames([...names]);
if (res.notFound.length) {
  console.error("Not found:", res.notFound);
  for (const n of res.notFound) console.error(" ", n, "->", await client.suggest(n));
  process.exitCode = 1;
}
const gcs = await client.gameChangers();
const cards = cache.all().sort((a, b) => a.name.localeCompare(b.name));
writeFileSync(join(dir, "cards.json"), JSON.stringify(cards, null, 1) + "\n");
writeFileSync(join(dir, "gamechangers.json"), JSON.stringify(gcs.map((c) => c.name).sort(), null, 1) + "\n");
console.log(`Wrote ${cards.length} cards; ${gcs.length} game changers; warnings: ${res.warnings.length}`);
