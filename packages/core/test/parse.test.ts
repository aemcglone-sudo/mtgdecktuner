import { describe, expect, it } from "vitest";
import { exportDecklist, parseDecklist, withCommanders, withFirstLineCommander } from "../src/index";
import { resolveText, sampleDeck } from "./helpers";

describe("parseDecklist", () => {
  it("reads `1 Name` and `1x Name`", () => {
    const p = parseDecklist("1 Sol Ring\n1x Arcane Signet\n10X Plains\n2 x Island");
    expect(p.cards.map((c) => [c.quantity, c.name])).toEqual([
      [1, "Sol Ring"],
      [1, "Arcane Signet"],
      [10, "Plains"],
      [2, "Island"],
    ]);
    expect(p.errors).toEqual([]);
  });

  it("detects a commander block at the start", () => {
    const p = parseDecklist("1 Seluma, Light of Aysen\n\n1 Sol Ring\n1 Plains\n1 Island");
    expect(p.commanders).toEqual(["Seluma, Light of Aysen"]);
    expect(p.commanderSource).toBe("block");
    expect(p.cards).toHaveLength(4);
  });

  it("detects a commander block at the end (MTGO style)", () => {
    const p = parseDecklist("1 Sol Ring\n1 Plains\n1 Island\n\n1 Thrasios, Triton Hero\n1 Tymna the Weaver");
    expect(p.commanders).toEqual(["Thrasios, Triton Hero", "Tymna the Weaver"]);
  });

  it("uses section headers and ignores sideboard/maybeboard", () => {
    const p = parseDecklist("Commander\n1 Atraxa, Praetors' Voice\n\nDeck\n1 Sol Ring\n\nSideboard\n1 Counterspell\n\nMaybeboard\n1 Mana Crypt");
    expect(p.commanders).toEqual(["Atraxa, Praetors' Voice"]);
    expect(p.cards.map((c) => c.name)).toEqual(["Atraxa, Praetors' Voice", "Sol Ring"]);
    expect(p.ignored.map((c) => c.name)).toEqual(["Counterspell", "Mana Crypt"]);
  });

  it("strips Moxfield/Archidekt decorations and reads commander tags", () => {
    const p = parseDecklist("1x Sol Ring (CMM) 400 *F*\n1 Atraxa, Praetors' Voice (2X2) 190 [Commander{top}]\n1 Fire // Ice (MH2) 290 #removal");
    expect(p.cards.map((c) => c.name)).toEqual(["Sol Ring", "Atraxa, Praetors' Voice", "Fire // Ice"]);
    expect(p.commanders).toEqual(["Atraxa, Praetors' Voice"]);
    expect(p.commanderSource).toBe("tag");
  });

  it("reports unreadable lines", () => {
    const p = parseDecklist("1 Sol Ring\n0 Mana Crypt\n3");
    expect(p.errors.map((e) => e.line)).toEqual([2, 3]);
  });

  it("falls back to the first line, or an explicit choice", () => {
    const p = parseDecklist("1 Atraxa, Praetors' Voice\n1 Sol Ring");
    expect(p.commanders).toEqual([]);
    expect(withFirstLineCommander(p).commanders).toEqual(["Atraxa, Praetors' Voice"]);
    expect(withCommanders(p, ["Sol Ring"]).cards.find((c) => c.name === "Sol Ring")?.section).toBe("commander");
  });

  it("round-trips through export", async () => {
    const entries = await resolveText(sampleDeck());
    const out = exportDecklist(entries);
    expect(out.split("\n")[0]).toBe("1 Seluma, Light of Aysen");
    expect(out.split("\n")[1]).toBe("");
    const again = parseDecklist(out);
    expect(again.commanders).toEqual(["Seluma, Light of Aysen"]);
    expect(again.cards.reduce((s, c) => s + c.quantity, 0)).toBe(100);
  });
});

describe("withCommanders and double-faced cards", () => {
  it("marks a double-faced commander listed by its front face", () => {
    const p = withCommanders(parseDecklist("1 Kefka, Court Mage\n1 Sol Ring"), ["Kefka, Court Mage // Kefka, Ruler of Ruin"]);
    expect(p.cards.find((c) => c.name === "Kefka, Court Mage")!.section).toBe("commander");
    expect(p.cards.find((c) => c.name === "Sol Ring")!.section).toBe("main");
  });
  it("marks a commander listed by its full name when the front face was chosen", () => {
    const p = withCommanders(parseDecklist("1 Kefka, Court Mage // Kefka, Ruler of Ruin\n1 Sol Ring"), ["Kefka, Court Mage"]);
    expect(p.cards[0]!.section).toBe("commander");
  });
});
