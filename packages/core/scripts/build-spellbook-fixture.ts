/** Record Commander Spellbook's real /estimate-bracket response for the combo test deck. */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { MemoryCardCache, ScryfallClient, parseDecklist, resolveDecklist } from "../src/index";

const dir = join(import.meta.dirname, "../test/fixtures");
const cards = JSON.parse(readFileSync(join(dir, "cards.json"), "utf8"));
const client = new ScryfallClient({ userAgent: "CommanderTuner/0.1 (fixture builder)", cache: new MemoryCardCache(cards), maxAgeMs: Infinity });
const { entries } = await resolveDecklist(parseDecklist(readFileSync(join(dir, "decklists/combo-test.txt"), "utf8")), client, { suggest: false });
const body = {
  commanders: entries.filter((e) => e.isCommander).map((e) => ({ card: e.card!.name })),
  main: entries.filter((e) => !e.isCommander).map((e) => ({ card: e.card!.name, quantity: e.quantity })),
};
const res = await fetch("https://backend.commanderspellbook.com/estimate-bracket", {
  method: "POST",
  headers: { "User-Agent": "CommanderTuner/0.1 (fixture builder)", Accept: "application/json", "Content-Type": "application/json" },
  body: JSON.stringify(body),
});
const raw = await res.json();
// Keep only what the app reads, so the fixture stays small.
const slim = {
  bracketTag: raw.bracketTag,
  cards: raw.cards.map((c: any) => ({ card: { name: c.card.name }, quantity: c.quantity, gameChanger: c.gameChanger, massLandDenial: c.massLandDenial, extraTurn: c.extraTurn, banned: c.banned })),
  combos: raw.combos.map((cv: any) => ({
    ...Object.fromEntries(Object.entries(cv).filter(([k]) => k !== "combo")),
    combo: {
      id: cv.combo.id, bracketTag: cv.combo.bracketTag, description: cv.combo.description,
      easyPrerequisites: cv.combo.easyPrerequisites, notablePrerequisites: cv.combo.notablePrerequisites, manaNeeded: cv.combo.manaNeeded,
      uses: cv.combo.uses.map((u: any) => ({ card: { name: u.card.name } })),
      requires: (cv.combo.requires ?? []).map((r: any) => ({ template: { name: r.template?.name } })),
      produces: cv.combo.produces.map((p: any) => ({ feature: { name: p.feature.name } })),
    },
  })),
};
writeFileSync(join(dir, "spellbook-combo-test.json"), JSON.stringify(slim, null, 1) + "\n");
console.log(`deck ${slim.bracketTag}; ${slim.combos.length} combos; flags:`, slim.cards.filter((c: any) => c.massLandDenial || c.extraTurn || c.gameChanger).map((c: any) => c.card.name));
