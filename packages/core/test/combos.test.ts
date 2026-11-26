import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  type AuditReport,
  type Card,
  MemoryCardCache,
  SpellbookClient,
  auditDeck,
  getPreset,
  massLandDenialText,
  normalizeEstimate,
} from "../src/index";
import { card, fixtureGameChangers, resolveText, sampleDeck, tagsFor } from "./helpers";

const raw = JSON.parse(readFileSync(join(import.meta.dirname, "fixtures/spellbook-combo-test.json"), "utf8"));
const comboDeck = readFileSync(join(import.meta.dirname, "fixtures/decklists/combo-test.txt"), "utf8");
const check = (r: AuditReport, id: string) => r.checks.find((c) => c.id === id)!;

async function audit(bracket: string, opts: Partial<Parameters<typeof auditDeck>[0]> = {}) {
  const entries = await resolveText(comboDeck);
  return auditDeck({ entries, preset: getPreset(bracket), tags: tagsFor(entries), gameChangerNames: fixtureGameChangers, spellbook: normalizeEstimate(raw), ...opts });
}

describe("Commander Spellbook data", () => {
  it("normalizes combos with their pieces, results and two-card classification", () => {
    const e = normalizeEstimate(raw);
    expect(e.bracketLabel).toBe("Ruthless");
    const thoracle = e.combos.find((c) => c.cards.includes("Thassa's Oracle"))!;
    expect(thoracle.cards.sort()).toEqual(["Demonic Consultation", "Thassa's Oracle"]);
    expect(thoracle.twoCard).toBe("definitely");
    expect(thoracle.produces).toContain("Win the game");
    expect(thoracle.url).toMatch(/^https:\/\/commanderspellbook\.com\/combo\//);
    expect(e.combos.find((c) => c.cards.includes("Isochron Scepter"))!.twoCard).toBe("arguably");
  });

  it("client posts canonical names with headers and caches the result", async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const c = new SpellbookClient({
      userAgent: "CommanderTuner/test",
      cache: new MemoryCardCache(),
      sleep: async () => {},
      fetch: async (url, init) => {
        calls.push({ url, init });
        return new Response(JSON.stringify(raw), { status: 200 });
      },
    });
    const main = [{ name: "Archangel Avacyn // Avacyn, the Purifier", quantity: 1 }];
    const a = await c.estimateBracket(["Atraxa, Praetors' Voice"], main);
    const b = await c.estimateBracket(["Atraxa, Praetors' Voice"], main);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe("https://backend.commanderspellbook.com/estimate-bracket");
    expect((calls[0]!.init!.headers as Record<string, string>)["User-Agent"]).toBe("CommanderTuner/test");
    expect(JSON.parse(String(calls[0]!.init!.body)).main[0].card).toBe("Archangel Avacyn // Avacyn, the Purifier");
    expect(b).toEqual(a);
  });
});

describe("mass land denial", () => {
  it("text check catches destroy-all, sacrifice, bounce-all and tap-down effects", () => {
    expect(massLandDenialText(card("Armageddon"))).toMatch(/Destroy all lands/i);
    expect(massLandDenialText(card("Sunder"))).toMatch(/Return all lands/i);
    expect(massLandDenialText(card("Winter Orb"))).toBeTruthy();
    expect(massLandDenialText(card("Blood Moon"))).toMatch(/Nonbasic lands are Mountains/i);
    expect(massLandDenialText(card("Wrath of God"))).toBeUndefined();
    expect(massLandDenialText(card("Field of Ruin"))).toBeUndefined();
    const fake = { ...card("Armageddon"), oracleText: "Each player sacrifices four lands." } as Card;
    expect(massLandDenialText(fake)).toBeTruthy();
  });

  it("fails Bracket 3 and lists every card with its source", async () => {
    const r = await audit("bracket-3");
    const c = check(r, "massLandDenial");
    expect(c.status).toBe("fail");
    expect(c.cards.map((x) => x.name).sort()).toEqual(["Armageddon", "Sunder", "Winter Orb"]);
    expect(c.cards.find((x) => x.name === "Armageddon")!.detail).toMatch(/Commander Spellbook; text/);
  });

  it("is only informational in Bracket 4", async () => {
    expect(check(await audit("bracket-4"), "massLandDenial").status).toBe("info");
  });

  it("still works from text alone when Spellbook is unavailable", async () => {
    const r = await audit("bracket-3", { spellbook: undefined, spellbookError: "timeout" });
    const c = check(r, "massLandDenial");
    expect(c.status).toBe("fail");
    expect(c.value).toBe("3");
    expect(c.note).toMatch(/unavailable/);
    expect(check(r, "twoCardCombos").value).toBe("?");
  });
});

describe("extra turns", () => {
  it("Bracket 1 forbids any extra-turn card", async () => {
    const c = check(await audit("bracket-1"), "extraTurns");
    expect(c.status).toBe("fail");
    expect(c.cards.map((x) => x.name).sort()).toEqual(["Temporal Manipulation", "Time Warp"]);
  });
  it("Bracket 3 allows them but warns when several could chain", async () => {
    const c = check(await audit("bracket-3"), "extraTurns");
    expect(c.status).toBe("warn");
    expect(c.target).toBe("no chaining");
  });
  it("Bracket 3 fails when Spellbook reports an extra-turn loop", async () => {
    const sb = normalizeEstimate(raw);
    sb.combos.push({ ...sb.combos[0]!, id: "loop", cards: ["Time Warp", "Mnemonic Wall"], extraTurn: true, twoCard: "no" });
    const c = check(await audit("bracket-3", { spellbook: sb }), "extraTurns");
    expect(c.status).toBe("fail");
    expect(c.note).toMatch(/extra-turn loop/);
  });
});

describe("two-card combos", () => {
  it("Bracket 3 flags each two-card combo for you to decide", async () => {
    const c = check(await audit("bracket-3"), "twoCardCombos");
    expect(c.status).toBe("warn");
    expect(c.value).toBe("3");
    expect(c.cards.map((x) => x.name)).toContain("Demonic Consultation + Thassa's Oracle");
    expect(c.note).toMatch(/3 combo\(s\) to review/);
  });
  it("accepting every combo turns the check green and records it", async () => {
    const ids = normalizeEstimate(raw).combos.map((c) => c.id);
    const r = await audit("bracket-3", { acceptedCombos: ids });
    expect(check(r, "twoCardCombos").status).toBe("pass");
    expect(r.combos.every((c) => c.accepted)).toBe(true);
    expect(check(r, "twoCardCombos").cards.every((x) => x.detail!.includes("accepted by you"))).toBe(true);
  });
  it("Brackets 1-2 forbid them; Bracket 4 allows them", async () => {
    expect(check(await audit("bracket-2"), "twoCardCombos").status).toBe("fail");
    expect(check(await audit("bracket-4"), "twoCardCombos").status).toBe("info");
  });
  it("shows Spellbook's own deck estimate as information", async () => {
    const c = check(await audit("bracket-3"), "spellbookEstimate");
    expect(c.status).toBe("info");
    expect(c.value).toBe("Ruthless");
  });
});

describe("tutors", () => {
  it("lists tutors in Bracket 3 as information", async () => {
    const c = check(await audit("bracket-3"), "tutors");
    expect(c.status).toBe("info");
    expect(c.cards.map((x) => x.name)).toContain("Demonic Tutor");
  });
});

it("the sample deck has no land denial, extra turns or combos", async () => {
  const entries = await resolveText(sampleDeck());
  const r = auditDeck({ entries, preset: getPreset("bracket-3"), tags: tagsFor(entries), spellbook: { bracketTag: "C", bracketLabel: "Core", combos: [], cards: [], fetchedAt: "" } });
  expect(check(r, "massLandDenial").status).toBe("pass");
  expect(check(r, "extraTurns").status).toBe("pass");
  expect(check(r, "twoCardCombos").status).toBe("pass");
});
