import { describe, expect, it } from "vitest";
import {
  type AuditReport,
  BRACKET_PRESETS,
  type Card,
  DEFAULT_PRESET_ID,
  auditDeck,
  classifyCard,
  computeLandAdjustment,
  countPips,
  detectCustomRules,
  getPreset,
  validateDeck,
  wipeKind,
} from "../src/index";
import { card, fixtureGameChangers, resolveText, sampleDeck, swap, tagsFor } from "./helpers";

async function audit(text: string, opts: Partial<Parameters<typeof auditDeck>[0]> = {}): Promise<AuditReport> {
  const entries = await resolveText(text);
  const rules = detectCustomRules(entries.filter((e) => e.isCommander && e.card).map((e) => e.card!));
  return auditDeck({
    entries,
    preset: getPreset("bracket-3"),
    tags: tagsFor(entries),
    gameChangerNames: fixtureGameChangers,
    validation: validateDeck(entries, { customRules: rules }),
    ...opts,
  });
}
const check = (r: AuditReport, id: string) => r.checks.find((c) => c.id === id)!;

describe("countPips", () => {
  it("counts plain, hybrid, phyrexian and twobrid pips", () => {
    expect(countPips("{2}{W}{W}")).toMatchObject({ W: 2, U: 0 });
    expect(countPips("{W/U}{W/U}")).toMatchObject({ W: 1, U: 1 });
    expect(countPips("{W/P}{2/B}")).toMatchObject({ W: 1, B: 1 });
    expect(countPips("{X}{R}")).toMatchObject({ R: 1 });
    expect(countPips("")).toMatchObject({ W: 0, U: 0, B: 0, R: 0, G: 0 });
  });
});

describe("classifyCard", () => {
  it("lands count only as lands, recording ignored tags", () => {
    const c = classifyCard(card("Field of Ruin"), new Set(["removal", "tutor"]));
    expect(c.roles).toEqual(["land"]);
    expect(c.ignored).toContain("otag:removal (lands count only as lands)");
  });
  it("drops ramp/tutor tags for opponent-only land searches (Path to Exile)", () => {
    const c = classifyCard(card("Path to Exile"), new Set(["ramp", "removal", "tutor"]));
    expect(c.roles).toEqual(["removal"]);
    expect(c.ignored.join(" ")).toMatch(/opponent/);
  });
  it("does not count basic-land searches as tutors, but counts real tutors", () => {
    expect(classifyCard(card("Knight of the White Orchid"), new Set(["ramp", "tutor"])).roles).toEqual(["ramp"]);
    expect(classifyCard(card("Enlightened Tutor"), new Set()).roles).toContain("tutor");
  });
  it("does not treat an opponent drawing as card draw", () => {
    expect(classifyCard(card("Smothering Tithe"), new Set(["ramp"])).roles).toEqual(["ramp"]);
  });
  it("falls back to oracle text when Tagger data is missing", () => {
    const sol = classifyCard(card("Sol Ring"), undefined);
    expect(sol.roles).toEqual(["ramp"]);
    expect(sol.tagsChecked).toBe(false);
    expect(classifyCard(card("Swords to Plowshares"), undefined).roles).toEqual(["removal"]);
    expect(classifyCard(card("Wrath of God"), undefined).roles).toEqual(["wipe"]);
    expect(classifyCard(card("Counterspell"), undefined).roles).toEqual(["removal"]);
    expect(classifyCard(card("Esper Sentinel"), undefined).roles).toEqual(["draw"]);
  });
  it("manual overrides replace the automatic roles", () => {
    const c = classifyCard(card("Baneslayer Angel"), new Set(), ["wincon"]);
    expect(c.roles).toEqual(["wincon"]);
    expect(c.source).toBe("override");
  });
  it("tells symmetric, modal and one-sided wipes apart", () => {
    expect(wipeKind(card("Wrath of God"))).toBe("symmetric");
    expect(wipeKind(card("Farewell"))).toBe("modal");
    expect(wipeKind(card("Austere Command"))).toBe("modal");
    const oneSided = { ...card("Wrath of God"), oracleText: "Destroy all creatures your opponents control." } as Card;
    expect(wipeKind(oneSided)).toBe("one-sided");
  });
});

describe("auditDeck on the sample deck (Bracket 3)", () => {
  it("computes the expected figures", async () => {
    const r = await audit(sampleDeck());
    expect(r.metrics.lands!.value).toBe(36);
    expect(r.metrics.ramp!.value).toBe(12);
    expect(r.metrics.draw!.value).toBe(10);
    expect(r.metrics.wipes!.value).toBe(5);
    expect(r.metrics.interaction!.value).toBe(15);
    expect(r.metrics.gameChangers!.value).toBe(3);
    expect(r.curve.nonlandCount).toBe(63);
    expect(r.curve.average).toBe(3.54);
    expect(check(r, "gameChangers").status).toBe("pass");
    expect(check(r, "lands").status).toBe("pass");
    expect(check(r, "wipes").status).toBe("fail");
    expect(check(r, "avgManaValue").status).toBe("fail");
    expect(check(r, "symmetricWipes").status).toBe("warn");
    expect(check(r, "symmetricWipes").cards.map((c) => c.name)).toContain("Wrath of God");
  });

  it("every count can be traced to the cards behind it", async () => {
    const r = await audit(sampleDeck());
    for (const m of Object.values(r.metrics)) {
      if (m.id === "avgManaValue") continue; // a ratio; its cards are the nonland cards it averages
      expect(m.cards.reduce((s, c) => s + c.qty, 0), m.id).toBe(m.value);
    }
    const avg = r.metrics.avgManaValue!;
    const nonland = avg.cards.reduce((s, c) => s + c.qty, 0);
    expect(nonland).toBe(r.curve.nonlandCount);
    expect(r.curve.buckets.reduce((s, b) => s + b.count, 0)).toBe(nonland);
    for (const c of r.checks.filter((c) => c.id !== "deck-size" && c.id !== "legality")) {
      expect(c.cards.length, c.id).toBeGreaterThanOrEqual(0);
      if (/^\d+$/.test(c.value)) expect(c.cards.reduce((s, x) => s + x.qty, 0), c.id).toBe(Number(c.value));
    }
  });

  it("a deck with 4 Game Changers fails Bracket 3 and lists all four", async () => {
    const r = await audit(swap(sampleDeck(), "Serra Angel", "Enlightened Tutor"));
    const gc = check(r, "gameChangers");
    expect(gc.status).toBe("fail");
    expect(gc.value).toBe("4");
    expect(gc.cards.map((c) => c.name).sort()).toEqual(["Enlightened Tutor", "Farewell", "Smothering Tithe", "Teferi's Protection"]);
  });

  it("excludes unverified cards from counts", async () => {
    const r = await audit(swap(sampleDeck(), "Sol Ring", "Totally Fake Card"));
    expect(r.unverified).toEqual(["Totally Fake Card"]);
    expect(r.metrics.ramp!.value).toBe(11);
    expect(check(r, "unverified").status).toBe("fail");
  });

  it("applies manual role overrides", async () => {
    const r = await audit(sampleDeck(), { overrides: { "Baneslayer Angel": ["wincon"], "Mind Stone": ["ramp"] } });
    expect(r.metrics.wincons!.cards.map((c) => c.name)).toEqual(["Baneslayer Angel"]);
    expect(r.metrics.draw!.value).toBe(9);
  });

  it("pips versus sources", async () => {
    const r = await audit(sampleDeck());
    const w = r.colors.find((c) => c.color === "W")!;
    // 28 Plains + Emeria + Castle Ardenvale + Mistveil Plains + Secluded Steppe + Myriad Landscape (it
    // fetches basic Plains). Kor Haven, Field of Ruin and Rogue's Passage tap for colorless.
    expect(w.landSources).toBe(33);
    expect(w.sourceCards.filter((c) => c.detail === "land").map((c) => c.name)).not.toContain("Kor Haven");
    expect(w.pips).toBeGreaterThan(0);
    expect(w.pipShare).toBeGreaterThan(0.9);
  });
});

describe("land adjustment", () => {
  const b3 = getPreset("bracket-3");
  it("lowers the land minimum for a low-curve, ramp-heavy deck", () => {
    const a = computeLandAdjustment(b3, b3.targets.lands!, 2.8, 14, undefined);
    expect(a.source).toBe("auto");
    expect(a.reduction).toBe(2);
    expect(a.effective).toMatchObject({ min: 34, max: 38 });
    expect(a.reason).toMatch(/drops by 2 to 34/);
  });
  it("caps the reduction and skips high-curve decks", () => {
    expect(computeLandAdjustment(b3, b3.targets.lands!, 2.0, 30, undefined).reduction).toBe(3);
    expect(computeLandAdjustment(b3, b3.targets.lands!, 3.4, 16, undefined).applied).toBe(false);
  });
  it("can be switched off or replaced by a manual target", () => {
    expect(computeLandAdjustment(b3, b3.targets.lands!, 2.8, 14, { autoLandAdjustment: false }).applied).toBe(false);
    const m = computeLandAdjustment(b3, b3.targets.lands!, 3.4, 10, { landTarget: { min: 33, max: 35 } });
    expect(m.source).toBe("manual");
    expect(m.effective).toMatchObject({ min: 33, max: 35 });
  });
});

describe("bracket presets", () => {
  it("ships Brackets 1-5 with Bracket 3 as the default", () => {
    expect(BRACKET_PRESETS.map((p) => p.bracket)).toEqual([1, 2, 3, 4, 5]);
    expect(DEFAULT_PRESET_ID).toBe("bracket-3");
    expect(getPreset(undefined).id).toBe("bracket-3");
  });
  it("Bracket 3 matches the rule set", () => {
    const p = getPreset("bracket-3");
    expect(p.deckSize).toBe(100);
    expect(p.targets.lands).toMatchObject({ min: 36, max: 38 });
    expect(p.targets.ramp).toMatchObject({ min: 10, max: 12 });
    expect(p.targets.draw).toMatchObject({ min: 8, max: 10 });
    expect(p.targets.interaction).toMatchObject({ min: 8, max: 10 });
    expect(p.targets.wipes).toMatchObject({ min: 2, max: 4 });
    expect(p.targets.avgManaValue).toMatchObject({ min: 2.5, max: 3.5 });
    expect(p.gameChangers.max).toBe(3);
    expect(p.restrictions).toEqual({ massLandDenial: "forbidden", extraTurns: "noChaining", twoCardCombos: "flag" });
  });
});
