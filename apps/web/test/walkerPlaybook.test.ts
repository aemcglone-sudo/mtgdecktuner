import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import type { Card } from "@commander-tuner/core";
import { cleanPlaybook, playbookFile } from "../lib/walkerPlaybook";

const torch = {
  name: "Chandra, Torch of Defiance",
  layout: "normal",
  faces: [],
  oracleText: "+1: Exile the top card of your library. You may cast that card. If you don't, Chandra deals 2 damage to each opponent.\n+1: Add {R}{R}.\n−3: Chandra deals 4 damage to target creature.\n−7: You get an emblem with \"Whenever you cast a spell, this emblem deals 5 damage to any target.\"",
} as unknown as Card;

it("keeps only checks the bridge knows and abilities the card has", () => {
  const p = cleanPlaybook(
    {
      card: "chandra, torch of defiance",
      castRank: 14,
      rules: [
        { ability: 3, loyalty: -7, when: ["loyaltyAtLeast:7"], why: "ultimate" },
        { ability: 2, loyalty: -3, when: ["oppBiggestPowerAtLeast: 4", "safeAfter"], why: "kill the threat" },
        { ability: 5, loyalty: 1, when: ["always"], why: "no such ability" },
        { ability: 0, loyalty: 1, when: ["whenItFeelsRight"], why: "unknown check" },
        { ability: 0, loyalty: 1, when: ["always"], why: "card advantage" },
      ],
    },
    torch,
  )!;
  expect(p.card).toBe("Chandra, Torch of Defiance");
  expect(p.castRank).toBe(10);
  expect(p.rules.map((r) => r.ability)).toEqual([3, 2, 0]);
  expect(p.rules[1]!.when).toEqual(["oppBiggestPowerAtLeast:4", "safeAfter"]);
});

it("writes the tab-separated file the bridge reads", () => {
  const f = join(mkdtempSync(join(tmpdir(), "wk-")), "w.tsv");
  playbookFile(f, [{ card: torch.name, castRank: 7, rules: [{ ability: 2, loyalty: -3, when: ["safeAfter", "oppBiggestPowerAtLeast:4"], why: "" }, { ability: 0, loyalty: 1, when: ["always"], why: "" }] }]);
  expect(readFileSync(f, "utf8")).toBe(
    "rank\tChandra, Torch of Defiance\t7\nrule\tChandra, Torch of Defiance\t2\t-3\tsafeAfter;oppBiggestPowerAtLeast:4\t\nrule\tChandra, Torch of Defiance\t0\t1\talways\t\n",
  );
});
