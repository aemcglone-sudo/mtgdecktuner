import { describe, expect, it } from "vitest";
import { detectLoop } from "../src/advice/loop";

const K = "Kinnan, Bonder Prodigy";
const players = ["You", K, "Aragorn, the Uniter"];
const cycle = [
  `${K} activated Basalt Monolith`,
  `${K} triggered Tidespout Tyrant → Hullbreaker Horror`,
  `${K} triggered Tidespout Tyrant → Hullbreaker Horror`,
  `${K} cast Void Winnower`,
  `${K} activated Basalt Monolith`,
  `${K} triggered Tidespout Tyrant → Void Winnower`,
  `${K} triggered Tidespout Tyrant → Void Winnower`,
  `${K} cast Hullbreaker Horror`,
];

describe("detectLoop", () => {
  it("spots Kinnan's bounce-and-recast loop, ignoring mana picks", () => {
    const log = ["You cast Sol Ring", ...Array.from({ length: 6 }, (_, i) => [...cycle, ...(i % 2 ? ["Springleaf Drum picked {U}"] : [])]).flat()];
    const f = detectLoop(log, players);
    expect(f?.player).toBe(K);
    expect(f?.cards.slice(0, 2)).toEqual(["Tidespout Tyrant", "Basalt Monolith"]);
    expect(f?.cards).toContain("Hullbreaker Horror");
    expect(f!.repeats).toBeGreaterThanOrEqual(8);
  });

  it("reads Forge's raw lines (targeting [X])", () => {
    const raw = cycle.map((l) => l.replace(/ → (.+)$/, " targeting [$1]"));
    const f = detectLoop(Array.from({ length: 6 }, () => raw).flat(), players);
    expect(f?.cards[0]).toBe("Tidespout Tyrant");
  });

  it("ignores an ordinary game", () => {
    const log = Array.from({ length: 60 }, (_, i) => `${players[i % 3]} cast Card ${i}`);
    expect(detectLoop(log, players)).toBeNull();
  });

  it("ignores a short burst", () => {
    expect(detectLoop([...cycle, ...cycle], players)).toBeNull();
  });

  it("ignores a busy turn of different plays by one player", () => {
    const log = Array.from({ length: 40 }, (_, i) => `${K} cast Spell ${i % 20}`);
    expect(detectLoop(log, players)).toBeNull();
  });
});
