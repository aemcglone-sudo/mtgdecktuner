import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import type { ResolvedEntry } from "@commander-tuner/core";
import { appendPlanFile, cleanRobotPlan } from "../lib/robotPlan";

const card = (name: string, typeLine: string, extra: Record<string, unknown> = {}) => ({ inputName: name, quantity: 1, isCommander: false, card: { name, typeLine, layout: "normal", faces: [], oracleText: "", manaCost: "", ...extra } }) as unknown as ResolvedEntry;
const entries = [
  card("Wrath of God", "Sorcery"),
  card("Rhystic Study", "Enchantment"),
  card("Plains", "Basic Land — Plains"),
  card("Delver of Secrets // Insectile Aberration", "Creature — Human Wizard // Creature — Human Insect", { layout: "transform", faces: [{ name: "Delver of Secrets" }, { name: "Insectile Aberration" }] }),
];

it("keeps only the deck's cards (Forge names), known checks and sane mulligan numbers", () => {
  const p = cleanRobotPlan(
    {
      summary: "x",
      keyCards: [{ card: "rhystic study", priority: 15 }, { card: "Plains", priority: 3 }, { card: "Black Lotus", priority: 9 }, { card: "Insectile Aberration", priority: 4 }],
      hold: [{ card: "Wrath of God", until: ["oppCreaturesAtLeast: 5", "whenSad"], why: "" }, { card: "Rhystic Study", until: ["always"], why: "" }],
      mulligan: { minLands: 0, maxLands: 9, wantAny: ["Rhystic Study", "Nope"] },
    },
    entries,
  );
  expect(p.keyCards).toEqual([{ card: "Rhystic Study", priority: 10 }, { card: "Delver of Secrets", priority: 4 }]);
  expect(p.hold).toEqual([{ card: "Wrath of God", until: ["oppCreaturesAtLeast:5"], why: "" }]);
  expect(p.mulligan).toEqual({ minLands: 1, maxLands: 6, wantAny: ["Rhystic Study"] });
});

it("writes the robot's lines under its player name", () => {
  const f = join(mkdtempSync(join(tmpdir(), "rp-")), "p.tsv");
  appendPlanFile(f, "Teval DeckTek", { summary: "", keyCards: [{ card: "Rhystic Study", priority: 8 }], hold: [{ card: "Wrath of God", until: ["oppCreaturesAtLeast:5", "myCreaturesAtMost:2"], why: "" }], mulligan: { minLands: 2, maxLands: 5, wantAny: ["Rhystic Study"] } });
  expect(readFileSync(f, "utf8")).toBe("key\tTeval DeckTek\tRhystic Study\t8\nhold\tTeval DeckTek\tWrath of God\toppCreaturesAtLeast:5;myCreaturesAtMost:2\nmull\tTeval DeckTek\t2\t5\tRhystic Study\n");
});

it("writes threat lines from key cards", async () => {
  const { appendThreatLines } = await import("../lib/robotPlan");
  const f = join(mkdtempSync(join(tmpdir(), "rt-")), "t.tsv");
  appendThreatLines(f, "You", { summary: "", keyCards: [{ card: "Rhystic Study", priority: 9 }, { card: "Sol Ring", priority: 1 }], hold: [], mulligan: { minLands: 2, maxLands: 5, wantAny: [] } });
  expect(readFileSync(f, "utf8")).toBe("threat\tYou\tRhystic Study\t5\nthreat\tYou\tSol Ring\t1\n");
});
