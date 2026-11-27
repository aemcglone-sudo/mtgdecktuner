import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  type PrimerProse,
  applySwapToText,
  assemblePrimer,
  auditDeck,
  buildPrimerPrompt,
  checkPrimerProse,
  detectProtectRules,
  diffDecklists,
  getPreset,
  linkCards,
  normalizeEstimate,
  primerGroups,
} from "../src/index";
import { resolveText, sampleDeck } from "./helpers";

const preset = getPreset("bracket-3");
const heibaiText = readFileSync(join(import.meta.dirname, "fixtures/decklists/heibai.txt"), "utf8");
const spellbook = normalizeEstimate(JSON.parse(readFileSync(join(import.meta.dirname, "fixtures/spellbook-heibai.json"), "utf8")));

async function heibai() {
  const entries = await resolveText(heibaiText);
  const commander = entries.find((e) => e.isCommander)!.card!;
  const deck = entries.filter((e) => !e.isCommander && e.card).map((e) => e.card!);
  const audit = auditDeck({ entries, preset, spellbook });
  const rules = detectProtectRules([commander], deck, spellbook.combos);
  return { entries, commander, deck, audit, rules, names: entries.filter((e) => e.card).map((e) => e.card!.name) };
}

describe("diffDecklists", () => {
  it("lists cards added and removed, matching double-faced names by front face", () => {
    const after = applySwapToText(applySwapToText(sampleDeck(), "Serra Angel", "Changeling Outcast"), "Plains", "Snow-Covered Plains");
    const d = diffDecklists(sampleDeck(), after);
    expect(d.added).toEqual([{ name: "Changeling Outcast", qty: 1 }, { name: "Snow-Covered Plains", qty: 1 }]);
    expect(d.removed).toEqual([{ name: "Plains", qty: 1 }, { name: "Serra Angel", qty: 1 }]);
    expect(diffDecklists("1 X\n\n1 Delver of Secrets", "1 X\n\n1 Delver of Secrets // Insectile Aberration")).toMatchObject({ added: [], removed: [] });
  });
  it("reports commander changes", () => {
    expect(diffDecklists("1 A\n\n1 Sol Ring", "1 B\n\n1 Sol Ring").commanders).toEqual({ before: ["A"], after: ["B"] });
  });
});

describe("linkCards", () => {
  it("canonicalizes links to deck cards and unwraps others", () => {
    const r = linkCards("Cast [[sol ring]] then [[Black Lotus]] and [[Delver of Secrets]].", ["Sol Ring", "Delver of Secrets // Insectile Aberration"]);
    expect(r.text).toBe("Cast [[Sol Ring]] then Black Lotus and [[Delver of Secrets // Insectile Aberration]].");
    expect(r.unknown).toEqual(["Black Lotus"]);
  });
});

describe("primer", () => {
  it("groups the Hei Bai deck by theme first, then by role", async () => {
    const { audit, deck, rules } = await heibai();
    const g = primerGroups(audit, deck, rules);
    expect(g[0]!.title).toBe("Shrines");
    expect(g[0]!.cards.map((c) => c.name)).toContain("Honden of Infinite Rage");
    expect(g.map((x) => x.title)).toEqual(expect.arrayContaining(["Blink effects", "Ramp", "Card draw", "Lands"]));
  });

  it("basic primer (no AI): plan, combos, groups and numbers, all links valid", async () => {
    const { entries, commander, audit, rules } = await heibai();
    const { markdown, unknownLinks } = assemblePrimer({ deckName: "Hei Bai Shrines", commanders: [commander], entries, audit, preset, rules, plan: "Get Shrines out." });
    expect(unknownLinks).toEqual([]);
    expect(markdown).toContain("# Hei Bai Shrines");
    expect(markdown).toContain("*Commander: [[Hei Bai, Forest Guardian]] · Bracket 3 · Upgraded*");
    expect(markdown).toContain("## The idea\n\nGet Shrines out.");
    expect(markdown).toContain("[[Displacer Kitten]] + [[Eternal Witness]] + [[Dark Ritual]]");
    expect(markdown).toMatch(/### Shrines \(13\)/);
    expect(markdown).toContain("| Lands |");
    expect(markdown).toContain("- 6× [[Snow-Covered Forest]]");
  });

  it("checks Claude's prose: fixes link spelling, unwraps cards not in the deck, drops unknown key cards", async () => {
    const { names } = await heibai();
    const prose: PrimerProse = {
      idea: "Shrines everywhere with [[honden of seeing winds]].",
      howItWins: "Drain with [[Sanctum of Stone Fangs]] and [[Black Lotus]].",
      gamePlan: { early: "Ramp with [[Birds of Paradise]].", mid: "Blink [[Hei Bai, Forest Guardian]].", late: "Win." },
      mulligan: "Keep hands with ramp.",
      keyCards: [{ name: "Sanctum of All", why: "Doubles Shrine triggers." }, { name: "Gaea's Cradle", why: "Mana." }],
    };
    const { prose: fixed, unknown } = checkPrimerProse(prose, names);
    expect(fixed.idea).toBe("Shrines everywhere with [[Honden of Seeing Winds]].");
    expect(fixed.howItWins).toBe("Drain with [[Sanctum of Stone Fangs]] and Black Lotus.");
    expect(fixed.keyCards.map((k) => k.name)).toEqual(["Sanctum of All"]);
    expect(unknown.sort()).toEqual(["Black Lotus", "Gaea's Cradle"]);
  });

  it("prompt carries the plan, combos, groups and deck text; no numbers asked for", async () => {
    const { entries, commander, audit, deck, rules } = await heibai();
    const { system, user } = buildPrimerPrompt({ deckName: "Hei Bai", commanders: [commander], entries, audit, plan: "Shrines.", groups: primerGroups(audit, deck, rules) });
    expect(system).toMatch(/Do not state counts/);
    expect(user).toContain("PLAYER'S PLAN\nShrines.");
    expect(user).toContain("Displacer Kitten + Eternal Witness + Dark Ritual");
    expect(user).toMatch(/Shrines: .*Honden of Infinite Rage/);
  });
});
