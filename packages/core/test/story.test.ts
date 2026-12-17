import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { type GameLog, type SimSeatInfo, type GameExplanation, deckStory, eliminations, explainGames, lifeLosses, winPatterns, parseGameLog, trackCombos } from "../src";

const fx = (f: string) => readFileSync(join(__dirname, "fixtures", f), "utf8");
const info = (label: string): SimSeatInfo => {
  const t = fx(`forge-${label}.dck`);
  const sec = (n: string) => (t.split(`[${n}]`)[1] ?? "").split(/\n\[/)[0]!.split("\n").map((l) => /^\d+ (.+)$/.exec(l.trim())?.[1]).filter((x): x is string => !!x);
  return { label, commanders: sec("Commander"), cards: sec("Main").map((name) => ({ name, mv: 2, land: false })) };
};
const seats = ["HeiBai-User", "Seluma-Built", "HeiBai-Built", "Seluma-Sample"].map(info);
const log = parseGameLog(fx("forge-game1.log"), seats)!; // seat 1 won, seats 2 and 4 to life, seat 3 decked

describe("deck story", () => {
  it("classifies the winner's win and the losers' losses", () => {
    const s1 = deckStory([log], 1);
    expect(s1).toMatchObject({ games: 1, wins: 1 });
    expect(s1.methods).toHaveLength(1);
    // Seat 1 dealt little of the damage that knocked the others out (seat 3 did most of it).
    // It dealt the final blow to the last opponent (Northern Air Temple), so it finished the table.
    expect(s1.methods[0]!.method).toBe("finished the table");
    const s3 = deckStory([log], 3);
    expect(s3.wins).toBe(0);
    expect(s3.losses[0]!.reason).toMatch(/empty library/);
  });

  it("counts combat damage wins", () => {
    // Make seat 3 the winner of the same game: it dealt most of the damage, mostly in combat.
    const g: GameLog = { ...log, winnerSeat: 3, stats: log.stats.map((s) => (s.seat === 3 ? { ...s, result: "won" as const } : s.seat === 1 ? { ...s, result: "lost" as const, reason: "life total reached 0" } : s)) };
    const st = deckStory([g], 3);
    expect(st.wins).toBe(1);
    expect(["combat damage", "mixed damage"]).toContain(st.methods[0]!.method);
    expect(st.winCards[0]!.damage).toBeGreaterThan(0);
  });

  it("doesn't credit a win route from a player someone else knocked out", () => {
    // Seat 1 is poisoned out by another deck; seat 3 knocks out the rest with damage and wins.
    const g: GameLog = {
      ...log,
      winnerSeat: 3,
      stats: log.stats.map((s) =>
        s.seat === 3 ? { ...s, result: "won" as const } : s.seat === 1 ? { ...s, result: "lost" as const, reason: "obtaining 10 poison counters", eliminatedBy: undefined, eliminatedRound: 1 } : { ...s, result: "lost" as const, reason: "life total reached 0", eliminatedBy: { seat: 3 } },
      ),
    };
    expect(deckStory([g], 3).methods[0]!.method).not.toBe("poison");
  });
});

/** A tiny 3-player game: seat 1 drains seat 2 out with a Shrine trigger and attacks seat 3 out. */
function drainGame(): GameLog {
  const stat = (seat: number, result: "won" | "lost", over: Partial<GameLog["stats"][number]> = {}) => ({
    seat, result, mulligans: 0, landsByRound: [], missedLandDrops: 0, casts: [], commanderCasts: [], discards: [], damageBySource: {}, damageDealt: 0, damageTaken: 0, combatDamageTaken: 0, damageFrom: {}, permanentsLost: 0, lifeByRound: [], ...over,
  });
  const at = (round: number) => ({ turn: round, round });
  return {
    game: 1, winnerSeat: 1, rounds: 3, timedOut: false, ms: 1,
    events: [
      { t: "turn", ...at(1), seat: 1 },
      { t: "cast", ...at(1), seat: 1, card: "Northern Air Temple" },
      { t: "trigger", ...at(1), seat: 1, card: "Northern Air Temple" },
      { t: "life", ...at(1), seat: 2, from: 3, to: 0 },
      { t: "life", ...at(1), seat: 3, from: 6, to: 3 },
      { t: "life", ...at(1), seat: 1, from: 10, to: 16 },
      { t: "turn", ...at(2), seat: 2 },
      { t: "turn", ...at(2), seat: 3 },
      { t: "cast", ...at(2), seat: 3, card: "Toxic Deluge" },
      { t: "life", ...at(2), seat: 3, from: 3, to: 2 },
      { t: "turn", ...at(3), seat: 1 },
      { t: "damage", ...at(3), source: "Hei Bai", sourceSeat: 1, amount: 2, combat: true, toSeat: 3 },
      { t: "life", ...at(3), seat: 3, from: 2, to: 0 },
    ],
    stats: [
      stat(1, "won", { casts: [{ card: "Northern Air Temple", round: 1 }], commanderCasts: [] }),
      stat(2, "lost", { reason: "life total reached 0", eliminatedRound: 1 }),
      stat(3, "lost", { reason: "life total reached 0", eliminatedRound: 3 }),
    ],
  } as unknown as GameLog;
}

describe("who knocked whom out", () => {
  it("credits poison to the only other player still in, never decking", () => {
    const base = drainGame();
    const g: GameLog = {
      ...base,
      stats: [
        { ...base.stats[0]!, seat: 1, result: "won" },
        { ...base.stats[1]!, seat: 2, result: "lost", reason: "obtaining 10 poison counters", eliminatedRound: 1 },
        { ...base.stats[2]!, seat: 3, result: "lost", reason: "obtaining 10 poison counters", eliminatedRound: 3 },
      ],
    };
    const e = eliminations(g);
    expect(e[0]).toMatchObject({ seat: 2, how: "poison" });
    expect(e[0]!.bySeat).toBeUndefined();
    expect(e[1]).toMatchObject({ seat: 3, how: "poison", bySeat: 1, inferred: true });
    expect(explainGames([g], 1)[0]!.method).toBe("poison");
    const decked: GameLog = { ...g, stats: g.stats.map((s) => (s.seat === 3 ? { ...s, reason: "trying to draw cards from empty library" } : s)) };
    expect(eliminations(decked)[1]!.bySeat).toBeUndefined();
  });
});

describe("life drain", () => {
  it("tells drain from damage and from paying life", () => {
    const l = lifeLosses(drainGame());
    expect(l.filter((x) => x.kind === "drain")).toEqual([
      expect.objectContaining({ seat: 2, amount: 3, source: "Northern Air Temple", sourceSeat: 1 }),
      expect.objectContaining({ seat: 3, amount: 3, source: "Northern Air Temple", sourceSeat: 1 }),
    ]);
    expect(l.find((x) => x.seat === 3 && x.round === 2)).toMatchObject({ kind: "self", amount: 1 });
    expect(l.find((x) => x.round === 3)).toMatchObject({ kind: "combat", amount: 2, source: "Hei Bai" });
  });

  it("labels a drain win and credits the knockouts", () => {
    const [e] = explainGames([drainGame()], 1);
    expect(e!.method).toBe("life drain");
    expect(e!.label).toBe("Life drain · Northern Air Temple");
    expect(e!.finisher).toBe("Hei Bai");
    expect(e!.dealt).toMatchObject({ total: 8, drain: 6, combat: 2 });
    expect(e!.knockedOut.map((k) => k.card)).toEqual(["Northern Air Temple", "Hei Bai"]);
    expect(e!.cast).toEqual(["Northern Air Temple"]);
  });
});

describe("combo tracker", () => {
  it("finds when every piece of a combo was on the battlefield together", () => {
    // Two cards seat 1 actually cast in this game.
    const casts = log.events.filter((e) => e.t === "cast" && e.seat === 1).map((e) => (e.t === "cast" ? e.card : ""));
    const [a, b] = [casts[1]!, casts[2]!];
    const t = trackCombos([log], 1, [{ id: "x", cards: [a, b] }, { id: "never", cards: [a, "Card Not In Game"] }], () => true);
    expect(t[1]).toMatchObject({ assembled: 0 });
    expect(t[0]!.games).toBe(1);
    // Whether a and b overlapped depends on the game; the tracker never claims more than the games.
    expect(t[0]!.assembled).toBeLessThanOrEqual(1);
    if (t[0]!.assembled) expect(t[0]!.winsWhenAssembled).toBe(1);
  });

  it("treats instants and sorceries as available once cast", () => {
    const castSpell = log.events.find((e) => e.t === "cast" && e.seat === 1)!;
    const spell = castSpell.t === "cast" ? castSpell.card : "";
    const t = trackCombos([log], 1, [{ id: "s", cards: [spell] }], () => false);
    expect(t[0]).toMatchObject({ assembled: 1, exact: false });
  });
});

describe("game explanations", () => {
  it("explains a win and a loss from each seat's point of view", () => {
    const [w] = explainGames([log], 1);
    expect(w).toMatchObject({ game: log.game, result: "won", method: "finished the table", label: "Finished off the table · Northern Air Temple", round: log.rounds });
    expect(w!.eliminations!.map((e) => [e.seat, e.how, e.bySeat])).toEqual([[2, "life", 3], [3, "decked", undefined], [4, "life", 1]]);
    const [l] = explainGames([log], 2);
    expect(l!.result).toBe("lost");
    expect(l!.reason).toMatch(/life/);
    expect(l!.taken.total).toBeGreaterThan(0);
    expect(l!.taken.bySeat[0]!.top[0]!.amount).toBeGreaterThan(0);
    // Damage it took adds up across the opponents.
    expect(l!.taken.bySeat.reduce((a, x) => a + x.total, 0)).toBe(l!.taken.total);
    const [d] = explainGames([log], 3);
    expect(d!.reason).toMatch(/empty library/);
  });
});

describe("deck labels", () => {
  it("matches a player whose label ends in a space (Forge trims it in the log)", () => {
    const padded = seats.map((s, i) => (i === 1 ? { ...s, label: `${s.label} ` } : s));
    const g = parseGameLog(fx("forge-game1.log"), padded)!;
    const count = (x: GameLog) => x.events.filter((e) => "seat" in e && e.seat === 2).length;
    expect(count(log)).toBeGreaterThan(0);
    expect(count(g)).toBe(count(log));
  });
});

describe("win patterns", () => {
  const g = (game: number, result: "won" | "lost", over: Partial<GameExplanation> = {}): GameExplanation => ({
    game, result, round: result === "won" ? 10 : 6, dealt: { total: 0, combat: 0, drain: 0, top: [] }, knockedOut: [], taken: { total: 0, combat: 0, drain: 0, bySeat: [] }, cast: [], ...over,
  });
  const why = [
    g(1, "won", { method: "life drain", finisher: "Gray Merchant", cast: ["Gray Merchant", "Sol Ring"], commanderRound: 3 }),
    g(2, "won", { method: "life drain", finisher: "Gray Merchant", cast: ["Gray Merchant"], commanderRound: 2 }),
    g(3, "won", { method: "combat damage", finisher: "Hei Bai", cast: ["Gray Merchant", "Sol Ring"], commanderRound: 4 }),
    g(4, "lost", { cast: ["Sol Ring", "Bad Card"], commanderRound: 6 }),
    g(5, "lost", { cast: ["Bad Card"] }),
    g(6, "lost", { cast: ["Bad Card", "Sol Ring"], commanderRound: 7 }),
    g(7, "lost", { cast: ["Bad Card"], commanderRound: 3 }),
  ];
  const p = winPatterns(why);
  const ids = p.map((x) => x.id);
  it("finds the route, the closer, the cards and the speed", () => {
    expect(p.find((x) => x.id === "route")!.title).toMatch(/life drain/);
    expect(p.find((x) => x.id === "finisher")!.cards).toEqual(["Gray Merchant"]);
    expect(p.find((x) => x.id === "win-cards")!.cards).toContain("Gray Merchant");
    expect(p.find((x) => x.id === "loss-cards")!.cards).toEqual(["Bad Card"]);
    expect(p.find((x) => x.id === "commander")!.title).toMatch(/early/);
    expect(p.find((x) => x.id === "speed")!.title).toBe("Wins the long game");
    expect(ids).not.toContain("outlasted");
  });
  it("stays quiet with too few games", () => {
    expect(winPatterns(why.slice(0, 3))).toEqual([]);
  });
});
