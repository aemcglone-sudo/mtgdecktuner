import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  type Candidate,
  type Card,
  auditDeck,
  buildTuningPrompt,
  checkSwaps,
  detectProtectRules,
  getPreset,
  mergeProtectRules,
  newFailuresAfterSwap,
  normalizeEstimate,
  protectedCards,
  userTypeRule,
  validateDeck,
} from "../src/index";
import { card, resolveText, sampleDeck } from "./helpers";

const heibaiText = readFileSync(join(import.meta.dirname, "fixtures/decklists/heibai.txt"), "utf8");
const spellbook = normalizeEstimate(JSON.parse(readFileSync(join(import.meta.dirname, "fixtures/spellbook-heibai.json"), "utf8")));
const preset = getPreset("bracket-3");

async function heibai() {
  const entries = await resolveText(heibaiText);
  const deckCards = entries.filter((e) => !e.isCommander && e.card).map((e) => e.card!);
  const commander = entries.find((e) => e.isCommander)!.card!;
  const rules = detectProtectRules([commander], deckCards, spellbook.combos);
  return { entries, deckCards, commander, rules };
}

describe("protection rules detected for the Hei Bai Shrine deck", () => {
  it("finds Shrines, blink effects and the Spellbook combo", async () => {
    const { rules } = await heibai();
    expect(rules.map((r) => r.label)).toEqual(
      expect.arrayContaining(["Protect Shrines", "Protect blink effects", "Protect combo: Displacer Kitten + Eternal Witness + Dark Ritual"]),
    );
    expect(rules.find((r) => r.label === "Protect Shrines")!.why).toMatch(/Hei Bai, Forest Guardian's text names Shrine cards/);
  });

  it("protects every card the earlier suggestions wrongly cut", async () => {
    const { rules, deckCards } = await heibai();
    const p = protectedCards(rules, deckCards);
    expect(p.get("Honden of Infinite Rage")).toBe("Protect Shrines");
    expect(p.get("Sanctum of All")).toBe("Protect Shrines");
    expect(p.get("Teleportation Circle")).toBe("Protect blink effects");
    expect(p.get("Ephemerate")).toBe("Protect blink effects");
    expect(p.get("Flickerwisp")).toBe("Protect blink effects"); // return is in the next sentence
    expect(p.has("Path to Exile")).toBe(false);
    expect(p.has("Swords to Plowshares")).toBe(false);
    expect(p.get("Dark Ritual")).toMatch(/combo/);
    expect(p.get("Displacer Kitten")).toBeDefined();
    expect(p.has("Counterspell")).toBe(false);
  });

  it("rejects those cuts with the reason", async () => {
    const { rules, deckCards, entries } = await heibai();
    const protectedBy = protectedCards(rules, deckCards);
    const nightsWhisper = { ...card("Sol Ring"), id: "nw", oracleId: "nw", name: "Night's Whisper", cmc: 2, oracleText: "You draw two cards and lose 2 life." } as Card;
    const candidates: Candidate[] = [{ card: nightsWhisper, roles: ["draw"] }];
    const ctx = { deck: entries, preset, identity: ["W", "U", "B", "R", "G"] as Card["colorIdentity"], gameChangers: 0, candidates, protectedBy };
    const out = checkSwaps(
      [
        { cut: "Dark Ritual", add: "Night's Whisper", role: "draw", reason: "" },
        { cut: "Honden of Infinite Rage", add: "Night's Whisper", role: "draw", reason: "" },
        { cut: "Teleportation Circle", add: "Night's Whisper", role: "draw", reason: "" },
      ],
      ctx,
    );
    expect(out.map((s) => s.problems[0])).toEqual([
      "Dark Ritual is protected (Protect combo: Displacer Kitten + Eternal Witness + Dark Ritual)",
      "Honden of Infinite Rage is protected (Protect Shrines)",
      "Teleportation Circle is protected (Protect blink effects)",
    ]);
  });

  it("keeps your on/off choices and your own rules when re-detecting", async () => {
    const { rules } = await heibai();
    const saved = [{ ...rules[0]!, enabled: false }, userTypeRule("Sanctums")];
    const merged = mergeProtectRules(saved, rules);
    expect(merged.find((r) => r.id === rules[0]!.id)!.enabled).toBe(false);
    expect(merged.find((r) => r.id === "user-type:sanctum")!.label).toBe("Protect Sanctums");
  });

  it("puts the plan, combos and protected cards in the prompt", async () => {
    const { entries, commander } = await heibai();
    const audit = auditDeck({ entries, preset });
    const { user } = buildTuningPrompt({
      commanders: [commander],
      entries,
      audit,
      preset,
      candidates: [],
      plan: "Get Shrines onto the battlefield; blink Hei Bai for more.",
      combos: ["Displacer Kitten + Eternal Witness + Dark Ritual: Infinite black mana"],
      protectedLines: ["Dark Ritual (Protect combo)"],
    });
    expect(user).toContain("PLAYER'S PLAN FOR THIS DECK\nGet Shrines onto the battlefield");
    expect(user).toContain("COMBOS IN THE DECK (Commander Spellbook)\nDisplacer Kitten + Eternal Witness + Dark Ritual");
    expect(user).toContain("Dark Ritual (Protect combo)");
  });
});

describe("swap re-audit", () => {
  it("rejects a swap that would push a passing check below its target", async () => {
    const entries = await resolveText(sampleDeck()); // 36 lands: exactly the minimum
    const audit = auditDeck({ entries, preset, validation: validateDeck(entries) });
    const add = card("Changeling Outcast");
    const landCut = newFailuresAfterSwap(audit, entries, preset, { cut: "Emeria, the Sky Ruin", add, addRoles: [] });
    expect(landCut).toEqual(["Would make Lands fail (36 → 35, target 36–38)"]);
    const fine = newFailuresAfterSwap(audit, entries, preset, { cut: "Serra Angel", add, addRoles: [] });
    expect(fine).toEqual([]);
  });
});
