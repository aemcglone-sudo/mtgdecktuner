import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { type SimSeatInfo, parseForgeOutput, parseGameLog, simInsights, takeGameBlocks } from "../src";

const fx = (f: string) => readFileSync(join(__dirname, "fixtures", f), "utf8");
const LABELS = ["HeiBai-User", "Seluma-Built", "HeiBai-Built", "Seluma-Sample"];
const BASICS = /^(Snow-Covered )?(Plains|Island|Swamp|Mountain|Forest)$/;

function seatInfo(label: string): SimSeatInfo {
  const text = fx(`forge-${label}.dck`);
  const section = (name: string) =>
    (text.split(`[${name}]`)[1] ?? "").split(/\n\[/)[0]!.split("\n").map((l) => /^\d+ (.+)$/.exec(l.trim())?.[1]).filter((x): x is string => !!x);
  const landish = new Set(fx("forge-game1.log").split("\n").map((l) => /^Land: \S+ played (.+) \(\d+\)$/.exec(l)?.[1]).filter(Boolean) as string[]);
  return {
    label,
    commanders: section("Commander"),
    cards: section("Main").map((name) => ({ name, mv: 2, land: BASICS.test(name) || landish.has(name) })),
  };
}
const seats = LABELS.map(seatInfo);
const log = parseGameLog(fx("forge-game1.log"), seats)!;

describe("Forge game log", () => {
  it("reads the result, rounds and turn order", () => {
    expect(log.game).toBe(1);
    expect(log.winnerSeat).toBe(1);
    expect(log.turns).toBe(55);
    expect(log.startSeat).toBe(4);
    // 55 turns at a 4-player table, with players eliminated along the way.
    expect(log.rounds).toBeGreaterThanOrEqual(14);
    expect(log.rounds).toBeLessThanOrEqual(27);
    const turns = log.events.filter((e) => e.t === "turn");
    expect(turns.slice(0, 4).map((e) => e.seat)).toEqual([4, 1, 2, 3]);
    expect(turns.slice(0, 5).map((e) => e.round)).toEqual([1, 1, 1, 1, 2]);
  });

  it("replaces player names with seats in every event", () => {
    expect(JSON.stringify(log.events)).not.toMatch(/Ai\(\d\)/);
    expect(log.events.find((e) => e.t === "land")).toMatchObject({ seat: 4, card: "Castle Ardenvale" });
    expect(log.events.some((e) => e.t === "cast" && e.seat === 1 && e.card === "Enlightened Tutor")).toBe(true);
  });

  it("parses combat across continuation lines, including names with commas", () => {
    const attacks = log.events.filter((e) => e.t === "attack");
    expect(attacks.length).toBeGreaterThan(5);
    expect(attacks.some((a) => a.t === "attack" && a.cards.includes("Seluma, Light of Aysen"))).toBe(true);
  });

  it("records eliminations with reasons, including decking", () => {
    const st = (s: number) => log.stats.find((x) => x.seat === s)!;
    expect(st(1).result).toBe("won");
    expect(st(2)).toMatchObject({ result: "lost", reason: "life total reached 0" });
    expect(st(3).reason).toMatch(/empty library/);
    expect(st(2).eliminatedRound).toBeGreaterThan(0);
    expect(st(2).eliminatedBy?.card).toBeTruthy();
    expect(st(1).commanderCasts.length).toBeGreaterThan(0);
    expect(st(1).landsByRound.length).toBe(log.rounds);
    expect(st(1).lifeByRound[0]).toBe(40);
  });

  it("assigns damage to the owner's seat so damage dealt is traceable to cards", () => {
    const st = log.stats.find((x) => x.seat === 1)!;
    const sum = Object.values(st.damageBySource).reduce((a, b) => a + b, 0);
    expect(sum).toBe(st.damageDealt);
    expect(st.damageDealt).toBeGreaterThan(0);
  });

  it("credits a commander's damage to its own seat even though Forge numbers commanders apart", () => {
    const seluma = log.events.filter((e) => e.t === "damage" && e.source === "Seluma, Light of Aysen");
    expect(seluma.length).toBeGreaterThan(0);
    // Two Seluma decks at this table: the name alone can't decide, so ids still apply; for a unique
    // commander the seat is its owner's.
    const hei = log.events.filter((e) => e.t === "damage" && e.source === "Hei Bai, Forest Guardian");
    for (const e of hei) if (e.t === "damage") expect([1, 3]).toContain(e.sourceSeat);
  });

  it("splits a run into game blocks as games finish", () => {
    const one = fx("forge-game1.log");
    const { blocks, rest } = takeGameBlocks(one + one.replace("Game 1 ended", "Game 2 ended") + "Turn: Turn 1 (Ai(1)-X)\n");
    expect(blocks.length).toBe(2);
    expect(rest.trim()).toBe("Turn: Turn 1 (Ai(1)-X)");
    expect(parseGameLog(blocks[1]!, seats)!.game).toBe(2);
  });

  it("old summary parser counts the decked player's loss", () => {
    const s = parseForgeOutput(fx("forge-game1.log"), 4);
    expect(s.games[0]!.losses.map((l) => l.seat).sort()).toEqual([2, 3, 4]);
  });

  it("aggregates insights with findings tied to cards", () => {
    const ins = simInsights([log, { ...log, game: 2 }], 1, seats[0]!);
    expect(ins.games).toBe(2);
    expect(ins.wins).toBe(2);
    expect(ins.cards.find((c) => c.card === "Enlightened Tutor")!.gamesCast).toBe(2);
    expect(ins.damageSources[0]!.total).toBeGreaterThan(0);
    expect(ins.findings.find((f) => f.id === "win-cards")!.cards!.length).toBeGreaterThan(0);
    const loser = simInsights([log], 3, seats[2]!);
    expect(loser.findings.some((f) => f.id === "decked")).toBe(true);
  });
});

describe("finding confidence", () => {
  it("needs enough games before calling a pattern strong", async () => {
    const { findingConfidence } = await import("../src");
    expect(findingConfidence(2, 3)).toBe("hint");
    expect(findingConfidence(2, 4)).toBe("moderate");
    expect(findingConfidence(1, 4)).toBe("hint");
    expect(findingConfidence(6, 8)).toBe("strong");
    expect(findingConfidence(2, 8)).toBe("hint");
  });
});

describe("simulation evidence for tuning", () => {
  it("turns findings into prompt evidence and extra candidate roles", async () => {
    const { simEvidence, planCandidateQueries } = await import("../src");
    // One game: everything is a hint, mentioned but not acted on.
    const one = simEvidence(simInsights([log], 3, seats[2]!), 4);
    expect(one.roles).toEqual([]);
    expect(one.evidence.problems.every((p) => p.startsWith("(weak signal"))).toBe(true);
    // Eight games: strong findings, but still under the 16 games tuning needs, so nothing drives swaps.
    const eight = Array.from({ length: 8 }, (_, i) => ({ ...log, game: i + 1 }));
    const ins8 = simInsights(eight, 3, seats[2]!);
    expect(ins8.findings.find((f) => f.id === "decked")).toMatchObject({ support: { games: 8, of: 8 }, confidence: "strong" });
    const small = simEvidence(ins8, 4);
    expect(small.evidence.reliable).toBe(false);
    expect(small.roles).toEqual([]);
    expect(small.evidence.minSwaps).toBe(0);
    expect(small.evidence.unusedCards).toEqual([]);
    expect(small.evidence.problems.every((p) => p.startsWith("(weak signal"))).toBe(true);
    // Sixteen games showing the same thing: findings drive candidate searches.
    const sixteen = Array.from({ length: 16 }, (_, i) => ({ ...log, game: i + 1 }));
    const ins = simInsights(sixteen, 3, seats[2]!);
    const { evidence, roles } = simEvidence(ins, 4, (n) => `deck:${n}`);
    expect(evidence.reliable).toBe(true);
    expect(evidence.problems.some((p) => p.startsWith("Ran out of cards") && p.includes("seen in 16 of 16 games"))).toBe(true);
    expect(evidence.summary).toMatch(/won 0/);
    expect(evidence.keyCards.every((c) => c.startsWith("deck:"))).toBe(true);
    expect(roles).toContain("protection");
    expect(evidence.minSwaps).toBeGreaterThanOrEqual(2);
    const audit = { checks: [], metrics: { gameChangers: { value: 0 } } } as never;
    const preset = { targets: {}, gameChangers: { max: 3 } } as never;
    const qs = planCandidateQueries({ audit, preset, identity: ["G", "W"], extraRoles: ["protection", "land"] });
    expect(qs.map((q) => q.role)).toEqual(expect.arrayContaining(["protection", "land"]));
  });
});

describe("never cast is weak evidence", () => {
  it("leaves out exempt cards (reactive cards, combo pieces) and needs enough games", async () => {
    const { simEvidence } = await import("../src");
    const sixteen = Array.from({ length: 16 }, (_, i) => ({ ...log, game: i + 1 }));
    const ins = simInsights(sixteen, 3, seats[2]!);
    expect(ins.neverCast.length).toBeGreaterThan(1);
    const all = simEvidence(ins, 4).evidence.unusedCards;
    expect(all.length).toBeGreaterThan(1);
    const held = all[0]!;
    const filtered = simEvidence(ins, 4, (n) => n, { exempt: (n) => n === held }).evidence.unusedCards;
    expect(filtered).not.toContain(held);
    expect(filtered.length).toBe(all.length - 1);
  });
});
