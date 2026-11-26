import { describe, expect, it } from "vitest";
import { composeDecklist, parseDecklist } from "../src/index";
import { sampleDeck, validateText } from "./helpers";

const the99 = sampleDeck().split("\n").slice(2).join("\n"); // drop "1 Seluma..." and the blank line

describe("composeDecklist", () => {
  it("puts the commander field first and counts the pasted 99", async () => {
    const c = composeDecklist(["Seluma, Light of Aysen"], the99);
    expect(c.listCount).toBe(99);
    expect(c.text.startsWith("1 Seluma, Light of Aysen\n\n")).toBe(true);
    expect(parseDecklist(c.text).commanders).toEqual(["Seluma, Light of Aysen"]);
    const { result } = await validateText(c.text, "auto");
    expect(result.valid).toBe(true);
  });

  it("removes the commander if the pasted list repeats it", () => {
    const c = composeDecklist(["Seluma, Light of Aysen"], `1 Seluma, Light of Aysen\n${the99}`);
    expect(c.removedCommanderLines).toEqual(["1 Seluma, Light of Aysen"]);
    expect(c.listCount).toBe(99);
  });

  it("handles a full Moxfield-style export with headers, keeping sideboard out", () => {
    const c = composeDecklist(["Thrasios, Triton Hero", "Tymna the Weaver"], "Commander\n1 Thrasios, Triton Hero\n1 Tymna the Weaver\n\nDeck\n1x Sol Ring (CMM) 400\n1 Arcane Signet\n\nSideboard\n1 Counterspell");
    expect(c.text).toBe("1 Thrasios, Triton Hero\n1 Tymna the Weaver\n\n1 Sol Ring\n1 Arcane Signet\n");
    expect(c.ignored).toEqual(["1 Counterspell"]);
    expect(parseDecklist(c.text).commanders).toEqual(["Thrasios, Triton Hero", "Tymna the Weaver"]);
  });

  it("keeps a pasted list whose first block looks like a commander block", () => {
    const c = composeDecklist(["Seluma, Light of Aysen"], "1 Sol Ring\n\n1 Arcane Signet\n1 Mind Stone\n1 Fellwar Stone");
    expect(c.listCount).toBe(4);
    expect(parseDecklist(c.text).commanders).toEqual(["Seluma, Light of Aysen"]);
  });

  it("matches a commander typed by front face only", () => {
    const c = composeDecklist(["Delver of Secrets"], "1 Delver of Secrets // Insectile Aberration\n1 Sol Ring");
    expect(c.removedCommanderLines).toHaveLength(1);
  });
});
