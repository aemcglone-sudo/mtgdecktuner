import { describe, expect, it } from "vitest";
import { PlayTracker, summarizePlayed, type PlayedGame } from "../lib/playedGames";

const base = { deckId: 1, deckUpdatedAt: "2026-12-20T10:00:00.000Z", goldfish: false, opponents: ["A", "B", "C"], startedAt: "2026-12-20T10:00:00.000Z" };
const P = (id: number, name: string, life: number, lost = false) => ({ id, name, life, lost });

describe("PlayTracker", () => {
  it("records a loss when you go out, with your place and Forge's reason", () => {
    const t = new PlayTracker(base);
    t.seat(0);
    expect(t.onState({ turn: 1, activePlayer: 0, players: [P(0, "You", 40), P(1, "A", 40), P(2, "B", 40), P(3, "C", 40)], log: [] })).toBeUndefined();
    t.onState({ turn: 2, activePlayer: 1, players: [P(0, "You", 30), P(1, "A", 40), P(2, "B", 40), P(3, "C", 0, true)], log: [] });
    t.onState({ turn: 5, activePlayer: 0, players: [P(0, "You", 30), P(1, "A", 40), P(2, "B", 40), P(3, "C", 0, true)], log: [] });
    const r = t.onState({ turn: 6, activePlayer: 1, players: [P(0, "You", 16, true), P(1, "A", 40), P(2, "B", 40), P(3, "C", 0, true)], log: ["You lost the game: took 21 combat damage from Ygra, Eater of All (21 from one commander is lethal)."] });
    expect(r).toMatchObject({ result: "loss", place: 3, players: 4, yourTurns: 2, how: "took 21 combat damage from Ygra, Eater of All (21 from one commander is lethal)" });
    // Decided once: the rest of the game and its end don't record it again.
    expect(t.onFinished("A")).toBeUndefined();
  });
  it("records a win when every opponent is out, and a play-tester kill turn", () => {
    const t = new PlayTracker({ ...base, goldfish: true, opponents: ["Goldfish"] });
    t.seat(0);
    for (let turn = 1; turn <= 13; turn++) t.onState({ turn, activePlayer: (turn - 1) % 2, players: [P(0, "You", 40), P(1, "Goldfish", 10)], log: [] });
    const r = t.onState({ turn: 13, activePlayer: 0, players: [P(0, "You", 40), P(1, "Goldfish", 0, true)], log: [] });
    expect(r).toMatchObject({ result: "win", place: 1, yourTurns: 7, goldfish: true });
  });
  it("falls back on Forge's winner when the board didn't decide it", () => {
    const t = new PlayTracker(base);
    t.seat(0);
    t.onState({ turn: 1, activePlayer: 0, players: [P(0, "You", 40), P(1, "A", 40)], log: [] });
    expect(t.onFinished("You")).toMatchObject({ result: "win" });
  });
});

describe("summarizePlayed", () => {
  it("groups by version, separating table games from the play tester", () => {
    const g = (over: Partial<PlayedGame>): PlayedGame => ({ ...base, result: "loss", place: 3, players: 4, yourTurns: 6, endedAt: "x", ...over });
    const s = summarizePlayed(
      [
        g({ how: "took 21 combat damage from Ygra, Eater of All (21 from one commander is lethal)" }),
        g({ result: "win", place: 1 }),
        g({ goldfish: true, result: "win", place: 1, yourTurns: 8 }),
        g({ goldfish: true, result: "win", place: 1, yourTurns: 6 }),
        g({ deckUpdatedAt: "2026-12-22T10:00:00.000Z", how: "life reached -2" }),
      ],
      new Map([["2026-12-20T10:00:00.000Z", "v1"]]),
      "2026-12-22T10:00:00.000Z",
    );
    expect(s).toHaveLength(2);
    expect(s[0]).toMatchObject({ label: "v1", current: false, table: { games: 2, wins: 1, avgPlace: 2, how: [{ how: "commander damage from Ygra", n: 1 }] }, goldfish: { games: 2, kills: 2, avgKillTurn: 7, fastest: 6 } });
    expect(s[1]).toMatchObject({ current: true, table: { games: 1, wins: 0, how: [{ how: "life reached 0", n: 1 }] } });
    expect(s[1]!.label).toMatch(/^List of /);
  });
});
