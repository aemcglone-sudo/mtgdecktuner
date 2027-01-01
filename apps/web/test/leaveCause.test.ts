import { expect, it } from "vitest";
import { explainLeave } from "../lib/leaveCause";

const why = (lines: string[]) => explainLeave(lines, lines.length - 1);

it("names the targeted removal", () => {
  expect(why(["Yuriko cast Feed the Swarm targeting [Adeline, Resplendent Cathar]", "Muldrotha triggered Mystic Remora", "Adeline, Resplendent Cathar was put into Graveyard from Battlefield."])).toBe(
    "Adeline, Resplendent Cathar died. Why: Yuriko's Feed the Swarm targeted it.",
  );
  expect(why(["Esika cast Swords to Plowshares targeting [Birds of Paradise]", "Birds of Paradise was put into Exile from Battlefield."])).toBe("Birds of Paradise was exiled. Why: Esika's Swords to Plowshares targeted it.");
  expect(why(["You triggered Soulherder targeting [Hei Bai, Forest Guardian]", "Hei Bai, Forest Guardian was put into Exile from Battlefield."])).toContain("your Soulherder ability targeted it");
});

it("adds up damage, combat or not", () => {
  expect(why(["Mold Adder deals 4 damage to Baird, Steward of Argive.", "Human Token deals 1 damage to Mold Adder.", "Baird, Steward of Argive deals 2 damage to Mold Adder.", "Mold Adder was put into Graveyard from Battlefield."])).toBe(
    "Mold Adder died. Why: 3 damage from Human Token, Baird, Steward of Argive.",
  );
  expect(why(["Commander Spock deals 26 combat damage to Nyxbloom Ancient.", "Nyxbloom Ancient was put into Graveyard from Battlefield."])).toContain("26 damage in combat from Commander Spock");
});

it("spots its own ability, a player leaving, and untargeted spells", () => {
  expect(why(["Muldrotha played Polluted Delta", "Life: Muldrotha 40 > 39", "Polluted Delta was put into Graveyard from Battlefield."])).toContain("sacrificed for its own ability");
  expect(why(["Yuriko triggered Uro, Titan of Nature's Wrath", "Life: Yuriko 35 > 38", "Uro, Titan of Nature's Wrath was put into Graveyard from Battlefield."])).toContain("its own ability");
  expect(why(["Flubs lost the game: life reached -76.", "Rockfall Vale was put into Graveyard from Battlefield."])).toContain("Flubs lost the game");
  expect(why(["You triggered Riptide Gearhulk", "You cast Ghostway", "Brago, King Eternal was put into Exile from Battlefield."])).toContain("probably your Ghostway");
  expect(why(["You played Forest", "Wrenn and Realmbreaker was put into Graveyard from Battlefield."])).toContain("not in Forge's log");
});

it("doesn't blame a permanent spell or a basic land's own ability", () => {
  const l = ["X cast Sol Ring", "Phyrexian Walker was put into Graveyard from Battlefield."];
  expect(explainLeave(l, 1, new Set(["Sol Ring"]))).toContain("not in Forge's log");
  expect(why(["You played Forest", "Forest was put into Graveyard from Battlefield."])).not.toContain("its own ability");
});
