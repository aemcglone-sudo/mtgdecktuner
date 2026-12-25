import { describe, expect, it } from "vitest";
import { exportDecklist, parseDecklist, type ResolvedEntry, type Card } from "../src";

const card = (name: string, layout = "normal") => ({ name, layout }) as unknown as Card;
const e = (name: string, qty = 1, isCommander = false, layout = "normal"): ResolvedEntry => ({ inputName: name, quantity: qty, isCommander, card: card(name, layout) });
const entries = [
  e("Sol Ring"),
  e("Kefka, Court Mage // Kefka, Ruler of Ruin", 1, true, "transform"),
  e("Fire // Ice", 1, false, "split"),
  e("Bonecrusher Giant // Stomp", 1, false, "adventure"),
  e("Island", 30),
];

describe("exportDecklist formats", () => {
  it("Arena: Commander and Deck sections, front faces, split cards whole", () => {
    expect(exportDecklist(entries, "arena")).toBe(
      ["Commander", "1 Kefka, Court Mage", "", "Deck", "1 Bonecrusher Giant", "1 Fire // Ice", "30 Island", "1 Sol Ring", ""].join("\n"),
    );
  });
  it("MTGO: the 99, a blank line, the commander; split cards with a slash", () => {
    const out = exportDecklist(entries, "mtgo").trim().split("\n");
    expect(out.at(-1)).toBe("1 Kefka, Court Mage");
    expect(out.at(-2)).toBe("");
    expect(out).toContain("1 Fire/Ice");
  });
  it("Moxfield keeps full names and still reads back with the commander", () => {
    const out = exportDecklist(entries, "moxfield");
    expect(out.split("\n")[0]).toBe("1 Kefka, Court Mage // Kefka, Ruler of Ruin");
    expect(parseDecklist(out).commanders).toEqual(["Kefka, Court Mage // Kefka, Ruler of Ruin"]);
  });
  it("Plain: one card per line, commander first", () => {
    const out = exportDecklist(entries, "plain").trim().split("\n");
    expect(out[0]).toBe("1 Kefka, Court Mage");
    expect(out).not.toContain("");
  });
});
