import { describe, expect, it } from "vitest";
import { bracketMatches, measureBracket } from "../src";
import type { AuditReport } from "../src";

const refs = (...names: string[]) => names.map((name) => ({ name, qty: 1 }));
function audit(opts: { gc?: string[]; mld?: string[]; xt?: string[]; combos?: Array<{ cards: string[]; twoCard?: string; extraTurn?: boolean }>; spellbook?: boolean }): AuditReport {
  const metric = (id: string, cards: Array<{ name: string; qty: number }>) => ({ id, label: id, value: cards.length, cards });
  return {
    metrics: {
      gameChangers: metric("gameChangers", refs(...(opts.gc ?? []))),
      massLandDenial: metric("massLandDenial", refs(...(opts.mld ?? []))),
      extraTurns: metric("extraTurns", refs(...(opts.xt ?? []))),
    },
    combos: (opts.combos ?? []).map((c) => ({ twoCard: "no", extraTurn: false, ...c })),
    spellbook: opts.spellbook === false ? undefined : { bracketTag: "P", bracketLabel: "Powerful" },
  } as unknown as AuditReport;
}

describe("measured bracket", () => {
  it("is 1–2 with no Game Changers, combos, land denial or extra turns", () => {
    const m = measureBracket(audit({}));
    expect(m).toMatchObject({ bracket: 2, label: "Bracket 1–2", gameChangers: 0, combosUnknown: false });
    expect(bracketMatches(2, m)).toBe(true);
    expect(bracketMatches(3, m)).toBe(false);
  });

  it("is 3 with up to three Game Changers or a two-card combo, and names the cards", () => {
    const m = measureBracket(audit({ gc: ["Smothering Tithe", "Rhystic Study"] }));
    expect(m.bracket).toBe(3);
    expect(m.reasons[0]).toMatch(/2 Game Changers: Smothering Tithe, Rhystic Study/);
    expect(measureBracket(audit({ combos: [{ cards: ["A", "B"], twoCard: "yes" }] })).bracket).toBe(3);
  });

  it("is 4+ with a fourth Game Changer, mass land denial or an extra-turn loop", () => {
    expect(measureBracket(audit({ gc: ["a", "b", "c", "d"] })).bracket).toBe(4);
    expect(measureBracket(audit({ mld: ["Armageddon"] })).reasons[0]).toMatch(/Armageddon/);
    const loop = measureBracket(audit({ combos: [{ cards: ["Time Warp", "Archaeomancer"], extraTurn: true }] }));
    expect(loop.bracket).toBe(4);
    expect(bracketMatches(5, loop)).toBe(true);
    expect(bracketMatches(3, loop)).toBe(false);
  });

  it("says when combo data was unavailable", () => {
    expect(measureBracket(audit({ spellbook: false })).combosUnknown).toBe(true);
  });
});
