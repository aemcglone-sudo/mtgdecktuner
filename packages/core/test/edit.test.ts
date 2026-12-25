import { describe, expect, it } from "vitest";
import { addCardToText, removeCardFromText, parseDecklist } from "../src";

const deck = ["1 Atraxa, Praetors' Voice", "", "1 Sol Ring (CMM) 400", "2 Forest", "1 Cultivate"].join("\n");
const headed = ["Commander", "1 Atraxa, Praetors' Voice", "", "Deck", "1 Sol Ring", "1 Forest", "", "Sideboard", "1 Opt"].join("\n");
const count = (t: string) => parseDecklist(t).cards.reduce((s, l) => s + l.quantity, 0);

describe("addCardToText", () => {
  it("adds a new card after the main deck and keeps the commander", () => {
    const r = addCardToText(deck, "Rampant Growth");
    expect(r.ok).toBe(true);
    expect(count(r.text)).toBe(6);
    expect(parseDecklist(r.text).commanders).toEqual(["Atraxa, Praetors' Voice"]);
    expect(r.text.split("\n").at(-1)).toBe("1 Rampant Growth");
  });
  it("puts it in the Deck section, not the sideboard", () => {
    const r = addCardToText(headed, "Cultivate");
    const p = parseDecklist(r.text);
    expect(p.cards.find((l) => l.name === "Cultivate")?.section).toBe("main");
  });
  it("adds another basic land", () => {
    const r = addCardToText(deck, "Forest");
    expect(r.text).toContain("3 Forest");
  });
  it("refuses a second copy and the commander", () => {
    expect(addCardToText(deck, "Sol Ring").ok).toBe(false);
    expect(addCardToText(deck, "Atraxa, Praetors' Voice").ok).toBe(false);
  });
});

describe("removeCardFromText", () => {
  it("removes a line, keeping set codes elsewhere", () => {
    const r = removeCardFromText(deck, "Cultivate");
    expect(r.ok).toBe(true);
    expect(r.text).not.toContain("Cultivate");
    expect(r.text).toContain("1 Sol Ring (CMM) 400");
  });
  it("takes one basic land off the count", () => {
    expect(removeCardFromText(deck, "Forest").text).toContain("1 Forest");
  });
  it("won't remove the commander or a missing card", () => {
    expect(removeCardFromText(deck, "Atraxa, Praetors' Voice").ok).toBe(false);
    expect(removeCardFromText(deck, "Opt").ok).toBe(false);
  });
});
