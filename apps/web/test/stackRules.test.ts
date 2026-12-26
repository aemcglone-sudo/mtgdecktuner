import { describe, expect, it } from "vitest";
import { groupTokens, idleTrigger } from "../lib/stackRules";

const sting = { id: 50, name: "Sting, the Glinting Dagger" };
const bear = { id: 7, name: "Grizzly Bears", creature: true };
const text = "Sting, the Glinting Dagger - At the beginning of each combat, untap equipped creature.";
const board = (cards: Array<{ id: number; name: string; attachedTo?: number }>) => [
  { battlefield: cards } as unknown as import("../lib/table").TableState["players"][number],
];

describe("idleTrigger", () => {
  it("finds an Equipment trigger that does nothing because the Equipment is attached to nothing", () => {
    expect(idleTrigger({ stack: [{ card: sting.name, id: 50, player: 0, text }], players: board([sting, bear]) })).toBe(sting.name);
  });
  it("leaves the trigger alone when the Equipment is attached", () => {
    expect(idleTrigger({ stack: [{ card: sting.name, id: 50, player: 0, text }], players: board([{ ...sting, attachedTo: 7 }, bear]) })).toBeUndefined();
  });
  it("ignores spells and other abilities", () => {
    // A spell: its card is on the stack, not the battlefield.
    expect(idleTrigger({ stack: [{ card: "Rancor", id: 60, player: 0, text: "Enchanted creature gets +2/+0 and has trample." }], players: board([bear]) })).toBeUndefined();
    expect(idleTrigger({ stack: [{ card: "Soul Warden", id: 8, player: 0, text: "Whenever another creature enters, you gain 1 life." }], players: board([{ id: 8, name: "Soul Warden" }]) })).toBeUndefined();
    expect(idleTrigger({ stack: [], players: board([sting]) })).toBeUndefined();
  });
});

describe("groupTokens", () => {
  const soldier = (id: number, extra: Record<string, unknown> = {}) => ({ id, name: "Soldier", token: true, creature: true, power: 1, toughness: 1, ...extra });
  it("shows identical tokens as one, and keeps tokens that differ apart", () => {
    const g = groupTokens([soldier(1), soldier(2), soldier(3, { tapped: true }), soldier(4), soldier(5, { counters: { "+1/+1": 1 } }), { id: 9, name: "Soldier", creature: true }]);
    expect(g.map((x) => x.ids)).toEqual([[1, 2, 4], [3], [5], [9]]);
  });
  it("splits attackers from the ones staying home, and never groups a token with something attached", () => {
    const g = groupTokens([soldier(1, { attacking: true, attackingPlayer: 2 }), soldier(2), soldier(3, { attacking: true, attackingPlayer: 2 }), soldier(4)], new Map([[4, [{ id: 20, name: "Bonesplitter" }]]]));
    expect(g.map((x) => x.ids)).toEqual([[1, 3], [2], [4]]);
  });
});
