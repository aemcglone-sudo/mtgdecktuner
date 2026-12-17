import { describe, expect, it } from "vitest";
import { compareGoldfish, goldfishGame, goldfishReport, type GameLog, type SimEvent, type SimSeatInfo } from "../src";

const info: SimSeatInfo = {
  label: "1-Red",
  commanders: ["Krenko, Mob Boss"],
  commanderMv: [4],
  cards: [
    { name: "Mountain", mv: 0, land: true },
    { name: "Monastery Swiftspear", mv: 1, land: false },
    { name: "Lightning Bolt", mv: 1, land: false },
  ],
};

/** You on the draw: the goldfish takes each round's first turn. */
function game(n: number, killRound: number | null, opts: { swiftspear?: boolean } = {}): GameLog {
  const ev: SimEvent[] = [];
  let life = 40;
  let turn = 0;
  for (let r = 1; r <= (killRound ?? 12); r++) {
    ev.push({ t: "turn", turn: ++turn, round: r, seat: 2 });
    ev.push({ t: "land", turn, round: r, seat: 2, card: "Wastes" });
    ev.push({ t: "turn", turn: ++turn, round: r, seat: 1 });
    if (r <= 4) ev.push({ t: "land", turn, round: r, seat: 1, card: "Mountain" });
    if (r === 1 && opts.swiftspear) ev.push({ t: "cast", turn, round: r, seat: 1, card: "Monastery Swiftspear" });
    if (r === 4) ev.push({ t: "cast", turn, round: r, seat: 1, card: "Krenko, Mob Boss" });
    if (r >= 5) {
      const hit = killRound !== null && r === killRound ? life : 8;
      ev.push({ t: "attack", turn, round: r, seat: 1, cards: ["Krenko, Mob Boss"], targetSeat: 2 });
      ev.push({ t: "damage", turn, round: r, source: "Krenko, Mob Boss", sourceSeat: 1, amount: hit, combat: true, toSeat: 2 });
      ev.push({ t: "life", turn, round: r, seat: 2, from: life, to: life - hit });
      life -= hit;
    }
  }
  if (killRound !== null) ev.push({ t: "outcome", turn, round: killRound, seat: 1, won: true, reason: "" });
  const stat = (seat: number) => ({ seat, result: "draw" as const, mulligans: 0, landsByRound: [], missedLandDrops: 0, casts: [], commanderCasts: [], discards: [], damageBySource: {}, damageDealt: 0, damageTaken: 0, combatDamageTaken: 0, damageFrom: {}, permanentsLost: 0, lifeByRound: [] });
  return { game: n, seats: 2, startSeat: 2, rounds: killRound ?? 12, turns: turn, winnerSeat: killRound === null ? null : 1, timedOut: killRound === null, ms: 1, events: ev, stats: [stat(1), stat(2)] };
}

describe("goldfish", () => {
  it("counts your turns, not Forge's, and finds the kill and commander turns", () => {
    const g = goldfishGame(game(1, 8, { swiftspear: true }), info);
    expect(g.onPlay).toBe(false);
    expect(g.killTurn).toBe(8);
    expect(g.commanderTurn).toBe(4);
    expect(g.turns[0]!.casts).toEqual([{ card: "Monastery Swiftspear", mv: 1 }]);
    expect(g.turns[3]!.manaSpent).toBe(4);
    expect(g.turns[5]!.landsInPlay).toBe(4);
    expect(g.turns[4]!.damage).toBe(8);
    expect(g.missedDrops).toBe(1);
  });

  it("a timed-out game is no kill", () => {
    expect(goldfishGame(game(1, null), info).killTurn).toBeUndefined();
  });

  it("averages by turn and compares versions", () => {
    const slow = goldfishReport([game(1, 9), game(2, 9), game(3, null)], info);
    expect(slow.kills).toBe(2);
    expect(slow.medianKill).toBe(9);
    expect(slow.killBy.find((k) => k.turn === 10)!.share).toBeCloseTo(2 / 3);
    expect(slow.byTurn[3]!.manaSpent).toBe(4);
    expect(slow.damageBy[0]!.card).toBe("Krenko, Mob Boss");
    const fast = goldfishReport([game(1, 7, { swiftspear: true }), game(2, 7, { swiftspear: true })], info);
    expect(fast.commonPlays[0]!.cards[0]).toEqual({ card: "Monastery Swiftspear", share: 1 });
    const ch = compareGoldfish(slow, fast);
    expect(ch.find((c) => c.metric === "Median kill turn")).toMatchObject({ before: "turn 9", after: "turn 7", verdict: "better" });
    expect(ch.find((c) => c.metric === "Killed by turn 8")!.verdict).toBe("better");
  });
});
