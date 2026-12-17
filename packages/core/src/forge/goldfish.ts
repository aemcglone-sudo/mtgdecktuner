import type { GameLog, SimSeatInfo } from "./gamelog";

/**
 * Goldfish games: your deck, played by Forge's AI, against an opponent that only plays lands. They
 * measure how fast the deck develops and kills, turn by turn, with no interaction in the way.
 * "Turn N" here is always your Nth turn (whoever went first), which is how players count goldfish kills.
 */

export interface GoldfishTurn {
  /** Your Nth turn. */
  turn: number;
  lands: string[];
  casts: Array<{ card: string; mv: number }>;
  /** Abilities you activated (mana abilities aren't logged by Forge). */
  activations: string[];
  attackers: string[];
  /** Life the goldfish lost from the start of this turn until your next one. */
  damage: number;
  /** Goldfish life after that. */
  goldfishLife: number;
  /** Lands you'd played by the end of this turn. */
  landsInPlay: number;
  /** Mana value of the spells you cast this turn. */
  manaSpent: number;
}

export interface GoldfishGame {
  game: number;
  /** You took the first turn. */
  onPlay: boolean;
  mulligans: number;
  /** Your turn the goldfish died on (undefined: it survived, or the game timed out). */
  killTurn?: number;
  /** Your turn you first cast your commander (the earliest, with partners). */
  commanderTurn?: number;
  /** Your turns with no land played among the first five. */
  missedDrops: number;
  turns: GoldfishTurn[];
}

const firstFace = (n: string) => n.split(" // ")[0]!;

export function goldfishGame(g: GameLog, info: SimSeatInfo, seat = 1): GoldfishGame {
  const mv = new Map<string, number>();
  for (const c of info.cards) mv.set(firstFace(c.name), c.mv);
  info.commanders.forEach((c, i) => mv.set(firstFace(c), info.commanderMv?.[i] ?? 0));
  const commanders = new Set(info.commanders.map(firstFace));
  const fish = g.stats.find((s) => s.seat !== seat)?.seat ?? (seat === 1 ? 2 : 1);

  const turns: GoldfishTurn[] = [];
  let cur: GoldfishTurn | undefined;
  let life: number | undefined;
  let lands = 0;
  let mulligans = 0;
  let killTurn: number | undefined;
  let commanderTurn: number | undefined;
  for (const e of g.events) {
    if (e.t === "turn") {
      if (e.seat === seat) {
        cur = { turn: turns.length + 1, lands: [], casts: [], activations: [], attackers: [], damage: 0, goldfishLife: life ?? 40, landsInPlay: lands, manaSpent: 0 };
        turns.push(cur);
      }
      continue;
    }
    if (e.t === "mulligan" && e.seat === seat && /mulligan/i.test(e.text)) mulligans++;
    if (e.t === "life" && e.seat === fish) {
      if (life === undefined) life = e.from;
      if (cur) {
        cur.damage += Math.max(0, e.from - e.to);
        cur.goldfishLife = e.to;
      }
      life = e.to;
      continue;
    }
    if (e.t === "outcome" && e.seat === seat && e.won && cur) killTurn = cur.turn;
    if (!cur) continue;
    if (e.t === "land" && e.seat === seat) {
      cur.lands.push(e.card);
      cur.landsInPlay = ++lands;
    } else if (e.t === "cast" && e.seat === seat) {
      const m = mv.get(firstFace(e.card)) ?? 0;
      cur.casts.push({ card: e.card, mv: m });
      cur.manaSpent += m;
      if (commanderTurn === undefined && commanders.has(firstFace(e.card))) commanderTurn = cur.turn;
    } else if (e.t === "activate" && e.seat === seat) cur.activations.push(e.card);
    else if (e.t === "attack" && e.seat === seat) cur.attackers.push(...e.cards);
  }
  // Lands in play carry forward on turns with no land drop.
  let last = 0;
  for (const t of turns) {
    t.landsInPlay = Math.max(t.landsInPlay, last);
    last = t.landsInPlay;
  }
  // A win counts as a goldfish kill only if the goldfish actually lost (not a timeout or draw).
  if (g.winnerSeat !== seat) killTurn = undefined;
  else killTurn ??= turns.length || undefined;
  return {
    game: g.game,
    onPlay: g.startSeat === seat,
    mulligans,
    killTurn,
    commanderTurn,
    missedDrops: turns.slice(0, 5).filter((t) => !t.lands.length).length,
    turns,
  };
}

export interface GoldfishAverages {
  turn: number;
  /** Games that reached this turn of yours (the goldfish wasn't dead yet). */
  games: number;
  lands: number;
  manaSpent: number;
  spells: number;
  /** Average total damage by the end of this turn, over all games (dead goldfish count as 40). */
  damage: number;
}

export interface GoldfishReport {
  games: number;
  kills: number;
  /** Median kill turn over games with a kill. */
  medianKill?: number;
  /** Share of all games with the goldfish dead by your turn N. */
  killBy: Array<{ turn: number; share: number }>;
  commanderCast: number;
  medianCommander?: number;
  mulligans: number;
  /** Average missed land drops in your first five turns. */
  missedDrops: number;
  byTurn: GoldfishAverages[];
  /** What you cast most often on each of your first few turns. */
  commonPlays: Array<{ turn: number; cards: Array<{ card: string; share: number }> }>;
  /** Cards that dealt the most damage to the goldfish, over all games. */
  damageBy: Array<{ card: string; damage: number }>;
  perGame: GoldfishGame[];
}

const median = (xs: number[]) => {
  if (!xs.length) return undefined;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
};
const r1 = (x: number) => Math.round(x * 10) / 10;

export function goldfishReport(logs: GameLog[], info: SimSeatInfo, seat = 1, maxTurn = 10): GoldfishReport {
  const perGame = logs.map((g) => goldfishGame(g, info, seat));
  const n = perGame.length;
  const kills = perGame.filter((g) => g.killTurn !== undefined).map((g) => g.killTurn!);
  const cmd = perGame.filter((g) => g.commanderTurn !== undefined).map((g) => g.commanderTurn!);
  const byTurn: GoldfishAverages[] = [];
  for (let t = 1; t <= maxTurn; t++) {
    const reached = perGame.filter((g) => g.turns.length >= t);
    if (!reached.length) break;
    const at = (g: GoldfishGame) => g.turns[t - 1]!;
    const dealt = (g: GoldfishGame) => (g.killTurn !== undefined && g.killTurn <= t ? 40 : Math.min(40, g.turns.slice(0, t).reduce((a, x) => a + x.damage, 0)));
    byTurn.push({
      turn: t,
      games: reached.length,
      lands: r1(reached.reduce((a, g) => a + at(g).landsInPlay, 0) / reached.length),
      manaSpent: r1(reached.reduce((a, g) => a + at(g).manaSpent, 0) / reached.length),
      spells: r1(reached.reduce((a, g) => a + at(g).casts.length, 0) / reached.length),
      damage: r1(perGame.reduce((a, g) => a + dealt(g), 0) / Math.max(1, n)),
    });
  }
  const commonPlays = [1, 2, 3, 4].map((t) => {
    const counts = new Map<string, number>();
    for (const g of perGame) for (const c of new Set(g.turns[t - 1]?.casts.map((x) => x.card) ?? [])) counts.set(c, (counts.get(c) ?? 0) + 1);
    return {
      turn: t,
      cards: [...counts].sort((a, b) => b[1] - a[1]).slice(0, 4).map(([card, k]) => ({ card, share: n ? k / n : 0 })),
    };
  });
  const dmg = new Map<string, number>();
  for (const g of logs)
    for (const e of g.events)
      if (e.t === "damage" && e.toSeat !== undefined && e.toSeat !== seat && (e.sourceSeat === undefined || e.sourceSeat === seat)) dmg.set(e.source, (dmg.get(e.source) ?? 0) + e.amount);
  return {
    games: n,
    kills: kills.length,
    medianKill: median(kills),
    killBy: Array.from({ length: maxTurn - 3 }, (_, i) => i + 4).map((t) => ({ turn: t, share: n ? kills.filter((k) => k <= t).length / n : 0 })),
    commanderCast: cmd.length,
    medianCommander: median(cmd),
    mulligans: n ? r1(perGame.reduce((a, g) => a + g.mulligans, 0) / n) : 0,
    missedDrops: n ? r1(perGame.reduce((a, g) => a + g.missedDrops, 0) / n) : 0,
    byTurn,
    commonPlays,
    damageBy: [...dmg].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([card, damage]) => ({ card, damage })),
    perGame,
  };
}

export interface GoldfishChange {
  metric: string;
  before: string;
  after: string;
  /** "better" | "worse" when the change is large enough to mention, else "same". */
  verdict: "better" | "worse" | "same";
}

/** This version against an earlier one, on the numbers that matter for speed. */
export function compareGoldfish(before: GoldfishReport, after: GoldfishReport): GoldfishChange[] {
  const out: GoldfishChange[] = [];
  const turnish = (metric: string, a?: number, b?: number) => {
    if (a === undefined && b === undefined) return;
    const verdict = a === undefined ? "better" : b === undefined ? "worse" : b <= a - 0.5 ? "better" : b >= a + 0.5 ? "worse" : "same";
    out.push({ metric, before: a === undefined ? "—" : `turn ${a}`, after: b === undefined ? "—" : `turn ${b}`, verdict });
  };
  const share = (metric: string, a: number, b: number, higherIsBetter = true) => {
    const d = b - a;
    const verdict = Math.abs(d) < 0.1 ? "same" : (d > 0) === higherIsBetter ? "better" : "worse";
    out.push({ metric, before: `${Math.round(a * 100)}%`, after: `${Math.round(b * 100)}%`, verdict });
  };
  turnish("Median kill turn", before.medianKill, after.medianKill);
  share("Killed by turn 8", before.killBy.find((k) => k.turn === 8)?.share ?? 0, after.killBy.find((k) => k.turn === 8)?.share ?? 0);
  share("Killed by turn 10", before.killBy.find((k) => k.turn === 10)?.share ?? 0, after.killBy.find((k) => k.turn === 10)?.share ?? 0);
  turnish("Commander cast (median)", before.medianCommander, after.medianCommander);
  for (const t of [3, 5]) {
    const a = before.byTurn[t - 1];
    const b = after.byTurn[t - 1];
    if (a && b) {
      const d = b.manaSpent - a.manaSpent;
      out.push({ metric: `Mana spent on turn ${t}`, before: String(a.manaSpent), after: String(b.manaSpent), verdict: Math.abs(d) < 0.5 ? "same" : d > 0 ? "better" : "worse" });
    }
  }
  const md = after.missedDrops - before.missedDrops;
  out.push({ metric: "Missed land drops (turns 1–5)", before: String(before.missedDrops), after: String(after.missedDrops), verdict: Math.abs(md) < 0.3 ? "same" : md < 0 ? "better" : "worse" });
  return out;
}
