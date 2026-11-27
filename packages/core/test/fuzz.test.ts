import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { type Card, type Color, type Pick, assembleBuild, buildPool, computeSlots, getPreset, parseEdhrecPage, repairRoles, validateDeck } from "../src/index";
import { card, fixtureCards } from "./helpers";

// Random model picks (any card, any slot) across every bracket: the repair must never duplicate a
// card, never undo its own swaps, and always return exactly 100 legal cards.
it("200 random builds: no duplicates, no repeated swaps, always 100 legal cards", () => {
  const page = parseEdhrecPage(JSON.parse(readFileSync(join(import.meta.dirname, "fixtures/edhrec-heibai.json"), "utf8")), "");
  const byName = new Map(fixtureCards.flatMap((x) => [[x.name, x], ...x.faces.map((f) => [f.name, x] as const)]));
  const I: Color[] = ["W", "U", "B", "R", "G"];
  const heibai = card("Hei Bai, Forest Guardian");
  const basicCards = Object.fromEntries(["Plains", "Island", "Swamp", "Mountain", "Forest"].map((x) => [x, card(x)]));
  let seed = 1;
  const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  const slots: Pick["slot"][] = ["ramp", "draw", "removal", "wipes", "protection", "theme", "lands"];
  for (const b of ["bracket-1", "bracket-2", "bracket-3", "bracket-4", "bracket-5"]) {
    const p = getPreset(b);
    const cards = page.cards.map((e) => byName.get(e.name)).filter((x): x is Card => !!x);
    const pool = buildPool({ commanders: [heibai], cards, edhrec: page.cards, ctx: { deck: [], preset: p, identity: I, gameChangers: 0 } }).pool;
    for (let t = 0; t < 40; t++) {
      const picks: Pick[] = pool.filter(() => rnd() < 0.4).map((x) => ({ name: x.card.name, slot: slots[Math.floor(rnd() * slots.length)]! }));
      const r = repairRoles(assembleBuild({ commanders: [heibai], pool, slots: computeSlots(p), preset: p, identity: I, picks, basicCards }), pool, p);
      const ids = r.chosen.map((x) => x.card.oracleId);
      expect(new Set(ids).size, `${b} #${t} duplicate card`).toBe(ids.length);
      expect(new Set(r.notes).size, `${b} #${t} repeated swap: ${r.notes.join(" | ")}`).toBe(r.notes.length);
      const v = validateDeck(r.entries);
      expect(v.totalCards).toBe(100);
      expect(v.issues.filter((i) => i.severity === "error")).toEqual([]);
    }
  }
}, 600000);
