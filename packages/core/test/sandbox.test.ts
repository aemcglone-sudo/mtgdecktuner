import { describe, expect, it } from "vitest";
import { newSandbox, sandboxReducer as r, type SbDeckCard, type SbState } from "../src";

const deck: SbDeckCard[] = [
  { name: "Krenko, Mob Boss", qty: 1, land: false, commander: true },
  { name: "Mountain", qty: 40, land: true },
  { name: "Lightning Bolt", qty: 1, land: false },
  { name: "Goblin", qty: 58, land: false },
];
const count = (s: SbState) => Object.values(s.zones).reduce((n, z) => n + z.length, 0);

describe("sandbox", () => {
  it("deals seven, commander in the command zone, same seed same game", () => {
    const s = newSandbox(deck, 42);
    expect(s.zones.hand).toHaveLength(7);
    expect(s.zones.library).toHaveLength(92);
    expect(s.zones.command.map((c) => c.name)).toEqual(["Krenko, Mob Boss"]);
    expect(newSandbox(deck, 42)).toEqual(s);
  });

  it("London mulligan: first free, then cards to the bottom", () => {
    let s = r(newSandbox(deck, 1), { t: "mulligan" });
    expect(s.toBottom).toBe(0);
    s = r(s, { t: "mulligan" });
    expect(s.toBottom).toBe(1);
    expect(s.zones.hand).toHaveLength(7);
    const card = s.zones.hand[0]!;
    s = r(s, { t: "move", uid: card.uid, to: "library", bottom: true });
    expect(s.toBottom).toBe(0);
    expect(s.zones.library.at(-1)!.uid).toBe(card.uid);
    expect(count(s)).toBe(100);
  });

  it("turns untap and draw; no draw on the play's first turn", () => {
    let s = r(newSandbox(deck, 5), { t: "keep", onPlay: true });
    expect(s.turn).toBe(1);
    expect(s.zones.hand).toHaveLength(7);
    const land = s.zones.hand.find((c) => c.land)!;
    s = r(s, { t: "move", uid: land.uid, to: "battlefield" });
    expect(s.landsThisTurn).toBe(1);
    s = r(s, { t: "tap", uid: land.uid });
    expect(s.zones.battlefield[0]!.tapped).toBe(true);
    s = r(s, { t: "nextTurn" });
    expect(s.turn).toBe(2);
    expect(s.zones.battlefield[0]!.tapped).toBe(false);
    expect(s.zones.hand).toHaveLength(7);
    expect(s.log.at(-1)).toMatch(/^T2: Drew /);
    const d = r(newSandbox(deck, 5), { t: "keep", onPlay: false });
    expect(d.zones.hand).toHaveLength(8);
  });

  it("counters, tokens and leaving the battlefield", () => {
    let s = r(newSandbox(deck, 9), { t: "keep", onPlay: true });
    const c = s.zones.hand[0]!;
    s = r(s, { t: "move", uid: c.uid, to: "battlefield" });
    s = r(s, { t: "counter", uid: c.uid, kind: "+1/+1", delta: 2 });
    expect(s.zones.battlefield[0]!.counters).toEqual({ "+1/+1": 2 });
    s = r(s, { t: "token", name: "Goblin", note: "1/1", count: 3 });
    expect(s.zones.battlefield).toHaveLength(4);
    const tok = s.zones.battlefield[1]!;
    s = r(s, { t: "move", uid: tok.uid, to: "graveyard" });
    expect(s.zones.graveyard).toHaveLength(0);
    s = r(s, { t: "move", uid: c.uid, to: "graveyard" });
    expect(s.zones.graveyard[0]!.counters).toBeUndefined();
    expect(count(s)).toBe(102);
  });

  it("scry and surveil reorder the library", () => {
    let s = r(newSandbox(deck, 3), { t: "keep", onPlay: true });
    const [a, b, c] = s.zones.library;
    s = r(s, { t: "arrange", kind: "Scry", top: [c!.uid, a!.uid], away: [b!.uid], to: "bottom" });
    expect(s.zones.library.slice(0, 2).map((x) => x.uid)).toEqual([c!.uid, a!.uid]);
    expect(s.zones.library.at(-1)!.uid).toBe(b!.uid);
    const top = s.zones.library[0]!;
    s = r(s, { t: "arrange", kind: "Surveil", top: [], away: [top.uid], to: "graveyard" });
    expect(s.zones.graveyard.map((x) => x.uid)).toEqual([top.uid]);
    expect(count(s)).toBe(100);
  });
});
