import { describe, expect, it } from "vitest";
import { type CustomRule, type ValidationResult, detectCustomRules, evaluate, validateDeck } from "../src/index";
import { card, sampleDeck, swap, validateText } from "./helpers";

const issue = (r: ValidationResult, code: string) => r.issues.find((i) => i.code === code);

describe("validateDeck: sample 100-card list", () => {
  it("is valid with exactly 100 cards", async () => {
    const { result } = await validateText(sampleDeck(), "auto");
    expect(result.issues).toEqual([]);
    expect(result.valid).toBe(true);
    expect(result.totalCards).toBe(100);
    expect(result.commanderIdentity).toEqual(["W"]);
  });
});

describe("deck size", () => {
  it("flags a 101-card list and says by how much", async () => {
    const { result } = await validateText(sampleDeck() + "1 Snow-Covered Plains\n", "auto");
    expect(result.valid).toBe(false);
    expect(result.totalCards).toBe(101);
    expect(result.sizeDelta).toBe(1);
    expect(issue(result, "deck-size")?.message).toMatch(/101 cards.*1 card too many/);
  });

  it("flags a short list", async () => {
    const { result } = await validateText(sampleDeck().replace("28 Plains", "26 Plains"), "auto");
    expect(result.sizeDelta).toBe(-2);
    expect(issue(result, "deck-size")?.message).toMatch(/2 cards short/);
  });
});

describe("legality and color identity", () => {
  it("rejects a banned card", async () => {
    const { result } = await validateText(swap(sampleDeck(), "Serra Angel", "Dockside Extortionist"));
    expect(issue(result, "banned")?.cards).toEqual(["Dockside Extortionist"]);
    expect(result.valid).toBe(false);
  });

  it("rejects an off-color card", async () => {
    const { result } = await validateText(swap(sampleDeck(), "Serra Angel", "Counterspell"), "auto");
    expect(issue(result, "color-identity")?.cards).toEqual(["Counterspell"]);
    expect(issue(result, "color-identity")?.message).toMatch(/Counterspell \(U\)/);
  });

  it("without the custom rule, off-color Angels are rejected", async () => {
    const { result } = await validateText(sampleDeck(), []);
    expect(issue(result, "color-identity")?.cards.sort()).toEqual(
      ["Angel of Despair", "Archangel Avacyn // Avacyn, the Purifier", "Aurelia, the Warleader", "Firemane Angel", "Shalai, Voice of Plenty", "Sigarda, Host of Herons"].sort(),
    );
  });
});

describe("custom rule: Seluma's Rulebreaker", () => {
  const rules = detectCustomRules([card("Seluma, Light of Aysen")]);

  it("is detected from Seluma's fetched oracle text", () => {
    expect(rules).toHaveLength(1);
    expect(rules[0]!.kind).toBe("allow-color-identity");
    expect(rules[0]!.match).toEqual({ any: [{ subtype: "Angel" }, { isBasicLand: true }] });
  });

  it("accepts an off-color Angel and rejects an off-color non-Angel", async () => {
    const { result } = await validateText(swap(swap(sampleDeck(), "Serra Angel", "Counterspell"), "Bishop of Wings", "Changeling Outcast"), rules);
    expect(result.ruleExemptions.map((e) => e.card)).toContain("Angel of Despair");
    expect(result.ruleExemptions.map((e) => e.card)).toContain("Changeling Outcast"); // changeling is an Angel
    expect(issue(result, "color-identity")?.cards).toEqual(["Counterspell"]);
  });

  it("allows off-color basic lands", async () => {
    const { result } = await validateText(sampleDeck().replace("28 Plains", "27 Plains\n1 Island"), rules);
    expect(result.valid).toBe(true);
    expect(result.ruleExemptions.map((e) => e.card)).toContain("Island");
  });

  it("can be toggled off", async () => {
    const off: CustomRule[] = rules.map((r) => ({ ...r, enabled: false }));
    const { result } = await validateText(sampleDeck(), off);
    expect(issue(result, "color-identity")?.cards).toContain("Angel of Despair");
  });

  it("predicate checks", () => {
    const m = rules[0]!.match;
    expect(evaluate(m, card("Angel of Despair"))).toBe(true);
    expect(evaluate(m, card("Island"))).toBe(true);
    expect(evaluate(m, card("Snow-Covered Plains"))).toBe(true);
    expect(evaluate(m, card("Counterspell"))).toBe(false);
    expect(evaluate(m, card("Myriad Landscape"))).toBe(false);
  });
});

describe("singleton", () => {
  it("flags duplicates", async () => {
    const { result } = await validateText(swap(sampleDeck(), "Serra Angel", "Sol Ring"), "auto");
    expect(issue(result, "singleton")?.cards).toEqual(["Sol Ring"]);
  });

  it("respects 'any number' and 'up to seven'", async () => {
    const base = "1 Atraxa, Praetors' Voice\n\n";
    const rats = await validateText(base + "30 Relentless Rats\n");
    expect(issue(rats.result, "singleton")).toBeUndefined();
    const seven = await validateText(base + "7 Seven Dwarves\n");
    expect(issue(seven.result, "singleton")).toBeUndefined();
    const eight = await validateText(base + "8 Seven Dwarves\n");
    expect(issue(eight.result, "singleton")?.message).toMatch(/Seven Dwarves ×8 \(max 7\)/);
  });
});

describe("commanders and pairing", () => {
  const pair = async (a: string, b: string) => (await validateText(`1 ${a}\n1 ${b}\n\n1 Sol Ring\n`)).result;
  it("accepts Partner, Partner with, and Background pairings", async () => {
    expect(issue(await pair("Thrasios, Triton Hero", "Tymna the Weaver"), "invalid-pairing")).toBeUndefined();
    expect(issue(await pair("Pir, Imaginative Rascal", "Toothy, Imaginary Friend"), "invalid-pairing")).toBeUndefined();
    const bg = await pair("Wilson, Refined Grizzly", "Raised by Giants");
    expect(issue(bg, "invalid-pairing")).toBeUndefined();
    expect(issue(bg, "invalid-commander")).toBeUndefined();
    expect(bg.commanderIdentity).toEqual(["G"]);
  });
  it("rejects an invalid pair", async () => {
    expect(issue(await pair("Atraxa, Praetors' Voice", "Tymna the Weaver"), "invalid-pairing")).toBeDefined();
    expect(issue(await pair("Pir, Imaginative Rascal", "Tymna the Weaver"), "invalid-pairing")).toBeDefined();
  });
  it("rejects a non-legendary commander", async () => {
    const { result } = await validateText("1 Counterspell\n\n1 Sol Ring\n");
    expect(issue(result, "invalid-commander")?.cards).toEqual(["Counterspell"]);
  });
});

describe("unverified cards", () => {
  it("marks unknown names as unverified and invalid", async () => {
    const { entries, result } = await validateText(swap(sampleDeck(), "Serra Angel", "Totally Fake Card"), "auto");
    expect(entries.find((e) => e.inputName === "Totally Fake Card")?.card).toBeUndefined();
    expect(issue(result, "unverified")?.cards).toEqual(["Totally Fake Card"]);
    expect(result.valid).toBe(false);
  });
});

it("validateDeck with no entries", () => {
  const r = validateDeck([]);
  expect(r.valid).toBe(false);
  expect(r.issues.map((i) => i.code)).toEqual(["deck-size", "no-commander"]);
});
