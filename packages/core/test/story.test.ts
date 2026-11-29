import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { type GameLog, type SimSeatInfo, deckStory, explainGames, parseGameLog, trackCombos } from "../src";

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
    expect(s1.methods[0]!.method).toBe("outlasted the table");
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
        s.seat === 3 ? { ...s, result: "won" as const } : s.seat === 1 ? { ...s, result: "lost" as const, reason: "obtaining 10 poison counters", eliminatedBy: undefined } : { ...s, result: "lost" as const, reason: "life total reached 0", eliminatedBy: { seat: 3 } },
      ),
    };
    expect(deckStory([g], 3).methods[0]!.method).not.toBe("poison");
    // With nobody knocked out by seat 3 but someone knocked out by another seat, it outlasted the table.
    const h: GameLog = { ...g, stats: g.stats.map((s) => (s.seat === 3 || s.seat === 1 ? s : { ...s, eliminatedBy: { seat: 1 } })) };
    expect(deckStory([h], 3).methods[0]!.method).toBe("outlasted the table");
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
    expect(w).toMatchObject({ game: log.game, result: "won", method: "outlasted the table", round: log.rounds });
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
