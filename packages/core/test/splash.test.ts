import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  type Card,
  type Color,
  assembleBuild,
  auditDeck,
  buildBuildPrompt,
  buildPool,
  chooseSplash,
  computeSlots,
  detectCustomRules,
  getPreset,
  limitPoolToColors,
  parseEdhrecPage,
  repairRoles,
  validateDeck,
} from "../src/index";
import { card, fixtureCards } from "./helpers";

const page = parseEdhrecPage(JSON.parse(readFileSync(join(import.meta.dirname, "fixtures/edhrec-seluma.json"), "utf8")), "");
const preset = getPreset("bracket-3");
const seluma = card("Seluma, Light of Aysen");
const rules = detectCustomRules([seluma]);
const W: Color[] = ["W"];
const basicCards = Object.fromEntries(["Plains", "Island", "Swamp", "Mountain", "Forest"].map((n) => [n, card(n)]));
const byName = new Map(fixtureCards.flatMap((c) => [[c.name, c], ...c.faces.map((f) => [f.name, c] as const)]));

function seluPool() {
  const cards = page.cards.map((e) => byName.get(e.name)).filter((c): c is Card => !!c);
  return buildPool({ commanders: [seluma], cards, edhrec: page.cards, ctx: { deck: [], preset, identity: W, rules, gameChangers: 0 } }).pool;
}

function build(splashMax: number) {
  const full = seluPool();
  const splash = chooseSplash(full, W, splashMax);
  const manaColors = [...W, ...splash];
  const pool = limitPoolToColors(full, manaColors);
  const r = repairRoles(assembleBuild({ commanders: [seluma], pool, slots: computeSlots(preset), preset, identity: W, basicCards, manaColors }), pool, preset);
  const v = validateDeck(r.entries, { customRules: rules });
  return { r, v, splash, a: auditDeck({ entries: r.entries, preset, validation: v }) };
}

describe("Rulebreaker splash (Seluma)", () => {
  it("the pool keeps off-color Angels that EDHREC lists", () => {
    const off = seluPool().filter((p) => p.card.colorIdentity.some((c) => c !== "W"));
    expect(off.length).toBeGreaterThan(20);
    expect(off.every((p) => /Angel/.test(p.card.typeLine) || p.card.keywords.includes("Changeling"))).toBe(true);
  });

  it("splashes up to two colors, adds their basics, and stays legal under the rule", () => {
    const { r, v, splash } = build(2);
    expect(splash.length).toBeGreaterThan(0);
    expect(splash.length).toBeLessThanOrEqual(2);
    expect(v.valid).toBe(true);
    expect(v.totalCards).toBe(100);
    const basicNames = r.basics.map((b) => b.name);
    const BASIC: Record<string, string> = { B: "Swamp", R: "Mountain", G: "Forest", U: "Island" };
    for (const c of splash) expect(basicNames).toContain(BASIC[c]);
    for (const c of splash) expect(r.basics.find((b) => b.name === BASIC[c])!.qty).toBeGreaterThanOrEqual(4);
    const offColor = r.chosen.filter((c) => c.card.colorIdentity.some((x) => x !== "W"));
    expect(offColor.length).toBeGreaterThan(0);
    // Every off-color card is castable with the chosen colors.
    expect(offColor.every((c) => c.card.colorIdentity.every((x) => ["W", ...splash].includes(x)))).toBe(true);
    expect(r.notes.join(" ")).toMatch(/Splashing .* with basic lands/);
  });

  it("splash 0 builds mono-white", () => {
    const { r, v } = build(0);
    expect(v.valid).toBe(true);
    expect(r.chosen.every((c) => c.card.colorIdentity.every((x) => x === "W"))).toBe(true);
    expect(r.basics.map((b) => b.name)).toEqual(["Plains"]);
  });

  it("tells Claude about the rule and the chosen splash", () => {
    const { system, user } = buildBuildPrompt({
      commanders: [seluma],
      preset,
      slots: computeSlots(preset),
      pool: seluPool().slice(0, 3),
      nonbasicLands: 8,
      rules: rules.map((x) => x.description!),
      splash: ["B", "R"],
    });
    expect(system).toBeTruthy();
    expect(user).toContain("DECK-BUILDING RULE\nA deck with this commander can have Angel cards of any color identity");
    expect(user).toContain("This build splashes B, R using basic lands only");
  });
});

describe("built decks pass every check in every bracket (Seluma with splash, Hei Bai)", () => {
  const heiPage = parseEdhrecPage(JSON.parse(readFileSync(join(import.meta.dirname, "fixtures/edhrec-heibai.json"), "utf8")), "");
  const cases = [
    { page, cmd: "Seluma, Light of Aysen", identity: ["W"] as Color[] },
    { page: heiPage, cmd: "Hei Bai, Forest Guardian", identity: ["W", "U", "B", "R", "G"] as Color[] },
  ];
  for (const bracket of ["bracket-1", "bracket-2", "bracket-3", "bracket-4", "bracket-5"]) {
    for (const c of cases) {
      it(`${bracket} · ${c.cmd}`, () => {
        const p = getPreset(bracket);
        const cmd = card(c.cmd);
        const rs = detectCustomRules([cmd]);
        const cards = c.page.cards.map((e) => byName.get(e.name)).filter((x): x is Card => !!x);
        const full = buildPool({ commanders: [cmd], cards, edhrec: c.page.cards, ctx: { deck: [], preset: p, identity: c.identity, rules: rs, gameChangers: 0 } }).pool;
        const splash = rs.length ? chooseSplash(full, c.identity, 2) : [];
        const pool = limitPoolToColors(full, [...c.identity, ...splash]);
        const r = repairRoles(assembleBuild({ commanders: [cmd], pool, slots: computeSlots(p), preset: p, identity: c.identity, basicCards, manaColors: [...c.identity, ...splash] }), pool, p);
        const v = validateDeck(r.entries, { customRules: rs });
        const a = auditDeck({ entries: r.entries, preset: p, validation: v });
        expect(v.totalCards).toBe(100);
        expect(a.checks.filter((x) => x.status === "fail").map((x) => `${x.label} ${x.value}`)).toEqual([]);
        const ids = r.chosen.map((x) => x.card.oracleId);
        expect(new Set(ids).size).toBe(ids.length);
        expect(new Set(r.notes).size).toBe(r.notes.length);
      });
    }
  }
});

describe("greedy model picks are repaired to pass every check", () => {
  // Like a model that picks the most popular cards for each slot, ignoring curve and role overlaps.
  const greedy = (pool: ReturnType<typeof seluPool>, slots: ReturnType<typeof computeSlots>) => {
    const want: Record<string, number> = { ...slots, lands: 15 };
    const picks: Array<{ name: string; slot: "ramp" | "draw" | "removal" | "wipes" | "protection" | "theme" | "lands" }> = [];
    for (const p of pool.slice(0, 260)) {
      const slot = p.card.typeLine.includes("Land") ? "lands" : p.roles.includes("ramp") ? "ramp" : p.roles.includes("draw") ? "draw" : p.roles.includes("wipe") ? "wipes" : p.roles.includes("removal") ? "removal" : p.roles.includes("protection") ? "protection" : "theme";
      if (want[slot]! > 0) {
        want[slot]!--;
        picks.push({ name: p.card.name, slot });
      }
    }
    return picks;
  };
  const heiPage = parseEdhrecPage(JSON.parse(readFileSync(join(import.meta.dirname, "fixtures/edhrec-heibai.json"), "utf8")), "");
  for (const bracket of ["bracket-2", "bracket-3", "bracket-4"]) {
    for (const c of [
      { page, cmd: "Seluma, Light of Aysen", identity: ["W"] as Color[] },
      { page: heiPage, cmd: "Hei Bai, Forest Guardian", identity: ["W", "U", "B", "R", "G"] as Color[] },
    ]) {
      it(`${bracket} · ${c.cmd}`, () => {
        const p = getPreset(bracket);
        const cmd = card(c.cmd);
        const rs = detectCustomRules([cmd]);
        const cards = c.page.cards.map((e) => byName.get(e.name)).filter((x): x is Card => !!x);
        const full = buildPool({ commanders: [cmd], cards, edhrec: c.page.cards, ctx: { deck: [], preset: p, identity: c.identity, rules: rs, gameChangers: 0 } }).pool;
        const splash = rs.length ? chooseSplash(full, c.identity, 2) : [];
        const pool = limitPoolToColors(full, [...c.identity, ...splash]);
        const slots = computeSlots(p);
        const r = repairRoles(assembleBuild({ commanders: [cmd], pool, slots, preset: p, identity: c.identity, basicCards, manaColors: [...c.identity, ...splash], picks: greedy(pool, slots) }), pool, p);
        const v = validateDeck(r.entries, { customRules: rs });
        const a = auditDeck({ entries: r.entries, preset: p, validation: v });
        expect(v.totalCards).toBe(100);
        expect(a.checks.filter((x) => x.status === "fail").map((x) => `${x.label} ${x.value} (${x.target})`)).toEqual([]);
        const ids = r.chosen.map((x) => x.card.oracleId);
        expect(new Set(ids).size).toBe(ids.length);
        expect(new Set(r.notes).size).toBe(r.notes.length);
        expect(v.issues.find((i) => i.code === "singleton")).toBeUndefined();
      });
    }
  }
});
