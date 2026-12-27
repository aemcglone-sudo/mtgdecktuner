import { getDb } from "./db";

/**
 * Games you play yourself at the table (against Forge's computer players, or the play tester's
 * goldfish), saved per deck and deck version so the Progress tab can show how you do with it.
 */

export interface PlayedGame {
  deckId: number;
  /** The deck's updatedAt when the game started: which version of the list you played. */
  deckUpdatedAt: string;
  goldfish: boolean;
  opponents: string[];
  result: "win" | "loss" | "draw";
  /** 1 = won; otherwise 1 + the players still in when you went out. */
  place: number;
  players: number;
  /** Your own turns taken (the play tester's "killed it on turn 7"). */
  yourTurns: number;
  /** How you went out, from Forge ("took 21 combat damage from Ygra…", "conceded"). */
  how?: string;
  startedAt: string;
  endedAt: string;
}

type Player = { id: number; name: string; life: number; lost: boolean };
type State = { turn: number; activePlayer: number | null; players: Player[]; log: string[] };

/** Follows one game from the bridge's messages and says when (and how) it was decided for you. */
export class PlayTracker {
  private yourTurns = 0;
  private lastTurn = -1;
  private done = false;
  private you?: number;
  private last?: State;
  constructor(private base: { deckId: number; deckUpdatedAt: string; goldfish: boolean; opponents: string[]; startedAt: string }) {}

  seat(you: number) {
    this.you = you;
  }

  private finish(result: PlayedGame["result"], place: number, how?: string): PlayedGame | undefined {
    if (this.done) return undefined;
    this.done = true;
    return { ...this.base, result, place, players: this.last?.players.length ?? 0, yourTurns: this.yourTurns, ...(how ? { how } : {}), endedAt: new Date().toISOString() };
  }

  onState(s: State): PlayedGame | undefined {
    this.last = s;
    if (this.you == null || this.done) return undefined;
    if (s.turn !== this.lastTurn) {
      this.lastTurn = s.turn;
      if (s.activePlayer === this.you) this.yourTurns++;
    }
    const me = s.players.find((p) => p.id === this.you);
    if (!me) return undefined;
    const others = s.players.filter((p) => p.id !== this.you);
    if (me.lost) {
      const line = [...s.log].reverse().find((l) => l.startsWith(`${me.name} lost the game: `));
      const how = line ? line.slice(`${me.name} lost the game: `.length).replace(/\.$/, "") : me.life <= 0 ? "life reached 0" : undefined;
      return this.finish("loss", 1 + others.filter((p) => !p.lost).length, how);
    }
    if (others.length && others.every((p) => p.lost)) return this.finish("win", 1);
    return undefined;
  }

  /** The game ended: decide it from the winner if the board didn't already. */
  onFinished(winner: string | null | undefined): PlayedGame | undefined {
    if (this.done || this.you == null || !this.last) return undefined;
    const me = this.last.players.find((p) => p.id === this.you);
    if (!winner) return this.finish("draw", 1);
    return winner === me?.name ? this.finish("win", 1) : this.finish("loss", 2);
  }
}

export function savePlayedGame(g: PlayedGame) {
  getDb().prepare("INSERT INTO played_games (deck_id, json, created_at) VALUES (?, ?, ?)").run(g.deckId, JSON.stringify(g), g.endedAt);
}

export function playedGames(deckId: number): PlayedGame[] {
  const rows = getDb().prepare("SELECT json FROM played_games WHERE deck_id = ? ORDER BY id").all(deckId) as Array<{ json: string }>;
  return rows.map((r) => JSON.parse(r.json) as PlayedGame);
}

export interface PlayedSummary {
  key: string;
  /** The Progress tab's version label when that version was benchmarked too (v2), else the list's date. */
  label: string;
  current: boolean;
  date: string;
  table: { games: number; wins: number; avgPlace?: number; players?: number; how: Array<{ how: string; n: number }> };
  goldfish: { games: number; kills: number; avgKillTurn?: number; fastest?: number };
}

const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric" });
/** "took 21 combat damage from Ygra, Eater of All (21 …)" → "21 commander damage from Ygra" for grouping. */
const howKey = (h: string) =>
  /commander/i.test(h) ? `commander damage from ${h.match(/from ([^,(]+)/)?.[1]?.trim() ?? "a commander"}` : /^life reached/.test(h) ? "life reached 0" : h;

export function summarizePlayed(games: PlayedGame[], labels: Map<string, string>, currentKey: string): PlayedSummary[] {
  const groups = new Map<string, PlayedGame[]>();
  for (const g of games) groups.set(g.deckUpdatedAt, [...(groups.get(g.deckUpdatedAt) ?? []), g]);
  return [...groups].map(([key, gs]) => {
    const table = gs.filter((g) => !g.goldfish);
    const fish = gs.filter((g) => g.goldfish);
    const kills = fish.filter((g) => g.result === "win");
    const how = new Map<string, number>();
    for (const g of table) if (g.result === "loss" && g.how) how.set(howKey(g.how), (how.get(howKey(g.how)) ?? 0) + 1);
    const avg = (xs: number[]) => (xs.length ? xs.reduce((a, x) => a + x, 0) / xs.length : undefined);
    return {
      key,
      label: labels.get(key) ?? `List of ${day(key)}`,
      current: key === currentKey,
      date: gs[0]!.startedAt,
      table: {
        games: table.length,
        wins: table.filter((g) => g.result === "win").length,
        avgPlace: avg(table.map((g) => g.place)),
        players: table.length ? Math.max(...table.map((g) => g.players)) : undefined,
        how: [...how].map(([h, n]) => ({ how: h, n })).sort((a, b) => b.n - a.n),
      },
      goldfish: { games: fish.length, kills: kills.length, avgKillTurn: avg(kills.map((g) => g.yourTurns)), fastest: kills.length ? Math.min(...kills.map((g) => g.yourTurns)) : undefined },
    };
  });
}
