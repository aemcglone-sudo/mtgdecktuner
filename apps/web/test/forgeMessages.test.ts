import { describe, expect, it } from "vitest";
import { blockProblem, dropTitle, explainForge } from "../lib/forgeMessages";

describe("Forge messages", () => {
  it("drops the Forge window title", () => {
    expect(dropTitle("Forge: Something happened")).toBe("Something happened");
    expect(dropTitle("Looking at cards in your library: Sol Ring")).toBe("Looking at cards in your library: Sol Ring");
  });
  it("explains a menace refusal", () => {
    const s = blockProblem("Forge: Orc Army Token cannot be blocked with 1 creatures you've assigned");
    expect(s).toMatch(/^Orc Army Token can't be blocked by just one creature/);
    expect(s).toMatch(/Add another blocker/);
  });
  it("explains other block rules", () => {
    expect(blockProblem("Mutable Explorer can't block alone.")).toMatch(/can't block alone\. Have another creature/);
    expect(blockProblem("No more than 1 creatures can block each combat.")).toBe("Only 1 creature can block this combat. Take a blocker off.");
    expect(blockProblem("Forge: Grizzly Bears must still block Sauron.")).toBe("Grizzly Bears has to block Sauron. Assign it there before pressing Block.");
  });
  it("leaves other messages alone", () => {
    expect(blockProblem("Put Sol Ring into your hand and shuffled.")).toBeUndefined();
    expect(explainForge("Forge: You have won")).toBe("You have won");
  });
});
