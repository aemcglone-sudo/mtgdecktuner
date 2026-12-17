import type { Role } from "../audit/roles";
import type { SimEvidence } from "../tuning/prompt";
import { winRateInterval } from "./forge";

/**
 * Turn-by-turn game logs from Forge's `sim` mode, and insights computed from them. Everything here is
 * counted by code from the log lines; nothing is inferred by a model.
 *
 * Forge prints each game's log (oldest first) when the game ends, followed by its "Game Result:" line.
 * Entries look like "Land: Ai(1)-My Deck played Forest (76)". Combat entries can span several lines;
 * the extra lines have no "Type:" prefix.
 *
 * Forge does not log card draws, so "never cast" can mean "never drawn".
 */

export interface SimSeatInfo {
  /** The deck name Forge was given (player names are "Ai(<seat>)-<label>"). */
  label: string;
  /** Commander names as Forge prints them (front face). */
  commanders: string[];
  /** The commanders' mana values, in the same order (runs saved before this existed lack it). */
  commanderMv?: number[];
  /** The deck's cards as Forge prints them, with mana value and whether each is a land. */
  cards: Array<{ name: string; mv: number; land: boolean }>;
}

export type SimEvent =
  | { t: "turn"; turn: number; round: number; seat: number }
  | { t: "mulligan"; turn: number; round: number; seat: number; text: string }
  | { t: "land"; turn: number; round: number; seat: number; card: string }
  | { t: "cast"; turn: number; round: number; seat: number; card: string; target?: string }
  | { t: "activate"; turn: number; round: number; seat: number; card: string; target?: string }
  | { t: "trigger"; turn: number; round: number; seat: number; card: string; target?: string }
  | { t: "leave"; turn: number; round: number; card: string; to: string; owner?: number }
  | { t: "life"; turn: number; round: number; seat: number; from: number; to: number }
  | { t: "damage"; turn: number; round: number; source: string; sourceSeat?: number; amount: number; combat: boolean; toSeat?: number; toCard?: string }
  | { t: "attack"; turn: number; round: number; seat: number; cards: string[]; targetSeat?: number; target?: string }
  | { t: "block"; turn: number; round: number; seat: number; blockers: string[]; attacker: string }
  | { t: "discard"; turn: number; round: number; seat: number; card: string }
  | { t: "outcome"; turn: number; round: number; seat: number; won: boolean; reason: string };

export interface SeatGameStats {
  seat: number;
  result: "won" | "lost" | "draw";
  /** Forge's reason, e.g. "life total reached 0". */
  reason?: string;
  /** Round the player was knocked out (losses only). */
  eliminatedRound?: number;
  /** The last player/card to damage them before they lost. */
  eliminatedBy?: { seat?: number; card?: string };
  mulligans: number;
  /** Lands played by the end of each round (index 0 = round 1). */
  landsByRound: number[];
  /** Own turns in rounds 1–5 with no land played. */
  missedLandDrops: number;
  casts: Array<{ card: string; round: number }>;
  /** Rounds the commander(s) were cast. */
  commanderCasts: number[];
  discards: string[];
  /** Damage dealt to other players, by source card. */
  damageBySource: Record<string, number>;
  damageDealt: number;
  damageTaken: number;
  combatDamageTaken: number;
  /** Damage taken from other players' cards: "seat|card" -> amount. */
  damageFrom: Record<string, number>;
  /** Own cards put into the graveyard from the battlefield (destroyed, sacrificed, died). */
  permanentsLost: number;
  /** Life at the end of each round. */
  lifeByRound: number[];
}

export interface GameLog {
  game: number;
  seats: number;
  /** Seat that took turn 1. */
  startSeat: number;
  rounds: number;
  /** Last Forge turn number (Forge counts every player's turn). */
  turns: number;
  winnerSeat: number | null;
  timedOut: boolean;
  ms: number;
  events: SimEvent[];
  stats: SeatGameStats[];
}

const CARD_ID = /^(.*?) \((\d+)\)$/;
const splitCard = (s: string): { name: string; id?: string } => {
  const m = CARD_ID.exec(s.trim().replace(/\.$/, ""));
  return m ? { name: m[1]!, id: m[2] } : { name: s.trim().replace(/\.$/, "") };
};
/** "A (1), B (2) and C (3)" -> names with ids. */
const splitCardList = (s: string) =>
  [...s.trim().replace(/\.$/, "").matchAll(/(.+?) \((\d+)\)(?:, | and |$)/g)].map((m) => ({ name: m[1]!, id: m[2] }));

const TYPE_PREFIX = /^(Turn|Mulligan|Land|Add To Stack|Resolve Stack|Zone Change|Life|Damage|Combat|Discard|Replacement Effect|Player Control|Game Outcome|Mana|Phase|Information|Match Result|Sideboard|Ante|Draft|Warning): (.*)$/;

/**
 * Parse one game's log block (the lines up to and including its "Game Result:" line).
 * Player names are replaced by seat numbers using the labels the decks were given.
 */
export function parseGameLog(block: string, seatInfo: SimSeatInfo[]): GameLog | undefined {
  const n = seatInfo.length;
  const resultLine = /Game Result: Game (\d+) ended in (?:(\d+) ms\. Ai\((\d+)\)-.* has won!|a Draw! Took (\d+) ms\.)/.exec(block);
  if (!resultLine) return undefined;
  const game = Number(resultLine[1]);
  const winnerSeat = resultLine[3] ? Number(resultLine[3]) : null;
  const ms = Number(resultLine[2] ?? resultLine[4]);
  const timedOut = /Stopping slow match as draw/.test(block);

  // Replace "Ai(k)-<label>" with "@k" (longest labels first so one label can't eat another).
  const order = seatInfo.map((s, i) => ({ k: i + 1, name: `Ai(${i + 1})-${s.label.trimEnd()}` })).sort((a, b) => b.name.length - a.name.length);
  const norm = (line: string) => {
    let s = line;
    for (const o of order) s = s.split(o.name).join(`@${o.k}`);
    return s.replace(/Ai\((\d+)\)-\S+/g, "@$1");
  };
  const seatOf = (s: string | undefined) => {
    const m = /^@(\d+)$/.exec((s ?? "").trim().replace(/\.$/, ""));
    return m ? Number(m[1]) : undefined;
  };

  // Owners: card ids seen next to a player, else the only deck that runs the card.
  const idSeat = new Map<string, number>();
  const nameSeat = new Map<string, number>();
  const deckOwners = new Map<string, Set<number>>();
  seatInfo.forEach((s, i) => {
    for (const c of [...s.cards, ...s.commanders.map((name) => ({ name }))]) {
      const set = deckOwners.get(c.name) ?? new Set<number>();
      set.add(i + 1);
      deckOwners.set(c.name, set);
    }
  });
  const lines = block.split(/\r?\n/).map((l) => norm(l.trim()));
  // Forge numbers each player's deck cards in one contiguous block, so an unknown card id belongs to
  // the seat of the nearest id seen next to a player (lands and discards are always real deck cards).
  const deckIds: Array<[number, number]> = [];
  for (const l of lines) {
    const m = /^(?:Land: (@\d+) played|Discard: (@\d+) discards) .*\((\d+)\)\.?$/.exec(l);
    if (m) deckIds.push([Number(m[3]), seatOf(m[1] ?? m[2])!]);
  }
  deckIds.sort((a, b) => a[0] - b[0]);
  const maxDeckId = deckIds.length ? deckIds[deckIds.length - 1]![0] : 0;
  const nearestSeat = (id: number) => {
    if (!deckIds.length || id > maxDeckId + 2) return undefined;
    let best = deckIds[0]!;
    for (const d of deckIds) if (Math.abs(d[0] - id) < Math.abs(best[0] - id)) best = d;
    return best[1];
  };
  // Commanders are numbered apart from the rest of the deck, so the nearest-id rule would guess wrong:
  // a commander belongs to the one seat whose commander it is.
  const commanderSeat = new Map<string, number[]>();
  seatInfo.forEach((si, i) => si.commanders.forEach((n) => commanderSeat.set(n, [...(commanderSeat.get(n) ?? []), i + 1])));
  const ownerOf = (c: { name: string; id?: string }) => {
    if (c.id && idSeat.has(c.id)) return idSeat.get(c.id);
    const cmd = commanderSeat.get(c.name);
    if (cmd?.length === 1) return cmd[0];
    const near = c.id ? nearestSeat(Number(c.id)) : undefined;
    if (near) return near;
    if (nameSeat.has(c.name)) return nameSeat.get(c.name);
    const owners = deckOwners.get(c.name);
    return owners?.size === 1 ? [...owners][0] : undefined;
  };
  const note = (c: { name: string; id?: string }, seat: number | undefined) => {
    if (seat === undefined) return;
    if (c.id && !idSeat.has(c.id)) idSeat.set(c.id, seat);
    if (!nameSeat.has(c.name)) nameSeat.set(c.name, seat);
  };

  const events: SimEvent[] = [];
  let turn = 0;
  let round = 0;
  let startSeat = 0;
  let prevPos = -1;
  let lastType = "";
  let lastTurnNo = 0;
  const at = () => ({ turn, round });

  for (const line of lines) {
    if (!line) continue;
    let type: string;
    let body: string;
    const m = TYPE_PREFIX.exec(line);
    if (m) {
      type = m[1]!;
      body = m[2]!;
      lastType = type;
    } else if (lastType === "Combat" && line.startsWith("@")) {
      type = "Combat";
      body = line;
    } else continue;

    switch (type) {
      case "Turn": {
        const t = /^Turn (\d+) \((@\d+)\)/.exec(body);
        if (!t) break;
        const seat = seatOf(t[2])!;
        turn = Number(t[1]);
        if (!startSeat) startSeat = seat;
        const pos = (seat - startSeat + n) % n;
        if (pos <= prevPos || round === 0) round++;
        prevPos = pos;
        events.push({ t: "turn", turn, round, seat });
        break;
      }
      case "Mulligan": {
        const s = seatOf(body.split(" ")[0]);
        if (s) events.push({ t: "mulligan", ...at(), seat: s, text: body.replace(/^@\d+ /, "") });
        break;
      }
      case "Land": {
        const l = /^(@\d+) played (.+)$/.exec(body);
        if (!l) break;
        const seat = seatOf(l[1])!;
        const c = splitCard(l[2]!);
        note(c, seat);
        events.push({ t: "land", ...at(), seat, card: c.name });
        break;
      }
      case "Add To Stack": {
        const a = /^(@\d+) (cast|activated|triggered) (.+?)(?: targeting \[(.*)\])?$/.exec(body);
        if (!a) break;
        const seat = seatOf(a[1])!;
        const c = splitCard(a[3]!);
        const kind = a[2] === "cast" ? "cast" : a[2] === "activated" ? "activate" : "trigger";
        if (kind === "cast") note(c, seat);
        const target = a[4] ? a[4].replace(/ \(\d+\)/g, "").replace(/@(\d+)/g, "seat $1") : undefined;
        events.push({ t: kind, ...at(), seat, card: c.name, ...(target ? { target } : {}) });
        break;
      }
      case "Zone Change": {
        const z = /^(.+) was put into (\w+) from Battlefield\.?$/.exec(body);
        if (!z) break;
        const c = splitCard(z[1]!);
        events.push({ t: "leave", ...at(), card: c.name, to: z[2]!.toLowerCase(), owner: ownerOf(c) });
        break;
      }
      case "Life": {
        const l = /(@\d+) (-?\d+) > (-?\d+)/.exec(body);
        if (l) events.push({ t: "life", ...at(), seat: seatOf(l[1])!, from: Number(l[2]), to: Number(l[3]) });
        break;
      }
      case "Damage": {
        const d = /^(.+?) deals (\d+) (combat |non-combat )?damage to (.+?)\.?$/.exec(body);
        if (!d) break;
        const src = splitCard(d[1]!);
        const toSeat = seatOf(d[4]);
        const toCard = toSeat ? undefined : splitCard(d[4]!).name;
        events.push({
          t: "damage",
          ...at(),
          source: src.name,
          sourceSeat: ownerOf(src),
          amount: Number(d[2]),
          combat: d[3] === "combat ",
          ...(toSeat ? { toSeat } : { toCard }),
        });
        break;
      }
      case "Combat": {
        for (const part of body.split(/(?<=\.)\s+(?=@)/)) {
          const att = /^(@\d+) assigned (.+) to attack (.+?)\.?$/.exec(part);
          if (att) {
            const seat = seatOf(att[1])!;
            const cards = splitCardList(att[2]!);
            cards.forEach((c) => note(c, seat));
            const targetSeat = seatOf(att[3]);
            events.push({ t: "attack", ...at(), seat, cards: cards.map((c) => c.name), ...(targetSeat ? { targetSeat } : { target: splitCard(att[3]!).name }) });
            continue;
          }
          const blk = /^(@\d+) assigned (.+) to block (.+?)\.?$/.exec(part);
          if (blk) {
            const seat = seatOf(blk[1])!;
            const blockers = splitCardList(blk[2]!);
            blockers.forEach((c) => note(c, seat));
            events.push({ t: "block", ...at(), seat, blockers: blockers.map((c) => c.name), attacker: splitCard(blk[3]!).name });
          }
        }
        break;
      }
      case "Discard": {
        const d = /^(@\d+) discards (.+?)\.?$/.exec(body);
        if (!d) break;
        const seat = seatOf(d[1])!;
        const c = splitCard(d[2]!);
        note(c, seat);
        events.push({ t: "discard", ...at(), seat, card: c.name });
        break;
      }
      case "Game Outcome": {
        const tn = /^Turn (\d+)$/.exec(body);
        if (tn) lastTurnNo = Number(tn[1]);
        const o = /^(@\d+) has (won|lost) (?:because (?:of )?)?(.+)$/.exec(body);
        if (o) events.push({ t: "outcome", ...at(), seat: seatOf(o[1])!, won: o[2] === "won", reason: o[3]!.replace(/\.$/, "") });
        break;
      }
    }
  }

  const log: GameLog = {
    game,
    seats: n,
    startSeat: startSeat || 1,
    rounds: round,
    turns: Math.max(turn, lastTurnNo),
    winnerSeat,
    timedOut,
    ms,
    events,
    stats: [],
  };
  log.stats = seatInfo.map((s, i) => seatStats(log, i + 1, s));
  return log;
}

function seatStats(log: GameLog, seat: number, info: SimSeatInfo): SeatGameStats {
  const ev = log.events;
  const outcome = ev.find((e) => e.t === "outcome" && e.seat === seat) as Extract<SimEvent, { t: "outcome" }> | undefined;
  const result: SeatGameStats["result"] = log.winnerSeat === seat ? "won" : log.winnerSeat === null && !(outcome && !outcome.won) ? "draw" : "lost";
  const st: SeatGameStats = {
    seat,
    result,
    reason: outcome?.reason,
    mulligans: ev.filter((e) => e.t === "mulligan" && e.seat === seat && /mulliganed/.test(e.text)).length,
    landsByRound: [],
    missedLandDrops: 0,
    casts: [],
    commanderCasts: [],
    discards: [],
    damageBySource: {},
    damageDealt: 0,
    damageTaken: 0,
    combatDamageTaken: 0,
    damageFrom: {},
    permanentsLost: 0,
    lifeByRound: [],
  };
  const commanders = new Set(info.commanders);
  let life = 40;
  let lands = 0;
  let myTurn: { round: number; land: boolean } | undefined;
  let curRound = 0;
  let lastDamage: { seat?: number; card?: string } | undefined;
  let zeroRound: number | undefined;
  let lastSeenRound = 0;
  const closeTurn = () => {
    if (myTurn && myTurn.round <= 5 && !myTurn.land) st.missedLandDrops++;
    myTurn = undefined;
  };
  const closeRound = (r: number) => {
    while (st.landsByRound.length < r) {
      st.landsByRound.push(lands);
      st.lifeByRound.push(life);
    }
  };
  for (const e of ev) {
    if (e.round > curRound) {
      closeRound(e.round - 1);
      curRound = e.round;
    }
    switch (e.t) {
      case "turn":
        closeTurn();
        if (e.seat === seat && zeroRound === undefined) {
          myTurn = { round: e.round, land: false };
          lastSeenRound = e.round;
        }
        break;
      case "land":
        if (e.seat === seat) {
          lands++;
          if (myTurn) myTurn.land = true;
        }
        break;
      case "cast":
        if (e.seat === seat) {
          st.casts.push({ card: e.card, round: e.round });
          if (commanders.has(e.card)) st.commanderCasts.push(e.round);
        }
        break;
      case "discard":
        if (e.seat === seat) st.discards.push(e.card);
        break;
      case "leave":
        // Exile is often a blink that returns the card, so count only cards sent to the graveyard.
        if (e.owner === seat && e.to === "graveyard") st.permanentsLost++;
        break;
      case "life":
        if (e.seat === seat) {
          life = e.to;
          if (e.to <= 0 && zeroRound === undefined) zeroRound = e.round;
        }
        break;
      case "damage":
        if (e.toSeat === seat) {
          st.damageTaken += e.amount;
          if (e.combat) st.combatDamageTaken += e.amount;
          if (e.sourceSeat !== seat) {
            const k = `${e.sourceSeat ?? 0}|${e.source}`;
            st.damageFrom[k] = (st.damageFrom[k] ?? 0) + e.amount;
            lastDamage = { seat: e.sourceSeat, card: e.source };
          }
        } else if (e.sourceSeat === seat && e.toSeat && e.toSeat !== seat) {
          st.damageDealt += e.amount;
          st.damageBySource[e.source] = (st.damageBySource[e.source] ?? 0) + e.amount;
        }
        break;
    }
  }
  closeTurn();
  closeRound(log.rounds);
  if (result === "lost") {
    st.eliminatedRound = zeroRound ?? (lastSeenRound || log.rounds);
    if (/life total|commander damage|damage/i.test(st.reason ?? "") && lastDamage) st.eliminatedBy = lastDamage;
    // After elimination, keep the final values instead of carrying them forward as if alive.
    st.landsByRound = st.landsByRound.slice(0, st.eliminatedRound);
    st.lifeByRound = st.lifeByRound.slice(0, st.eliminatedRound);
  }
  return st;
}

// ---------------------------------------------------------------- insights

export interface SimFinding {
  id: string;
  severity: "bad" | "warn" | "info" | "good";
  title: string;
  detail: string;
  /** Roles worth adding to address it (used to search for candidates when tuning). */
  roles?: Role[];
  /** Cards the finding is about (traceability). */
  cards?: string[];
  /** How many games showed it, out of how many it could have shown in. */
  support?: { games: number; of: number };
  /**
   * How much to trust it: "strong" (seen in most of 8+ games), "moderate" (at least half of 4+ games),
   * "hint" (too few games or too rare to act on). Tuning acts only on moderate and strong findings.
   */
  confidence?: "strong" | "moderate" | "hint";
}

/** Wilson 95% lower bound of a proportion. */
const wilsonLow = (k: number, n: number) => {
  if (!n) return 0;
  const z = 1.96;
  const p = k / n;
  return Math.max(0, (p + (z * z) / (2 * n) - z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / (1 + (z * z) / n));
};

export function findingConfidence(k: number, of: number): NonNullable<SimFinding["confidence"]> {
  if (of >= 8 && wilsonLow(k, of) >= 0.3) return "strong";
  if (of >= 4 && k / of >= 0.5) return "moderate";
  return "hint";
}

export interface CardPerformance {
  card: string;
  land: boolean;
  mv: number;
  /** Games in which it was cast at least once. */
  gamesCast: number;
  casts: number;
  /** Wins in games where it was cast. */
  winsWhenCast: number;
  avgRound?: number;
  timesDiscarded: number;
  damage: number;
}

export interface SeatInsights {
  seat: number;
  games: number;
  wins: number;
  draws: number;
  winRate: { rate: number; low: number; high: number };
  /** A fair share in a game of this many players, e.g. 25% for four. */
  baseline: number;
  avgRounds: number;
  losses: number;
  avgEliminationRound?: number;
  lossReasons: Array<{ reason: string; count: number }>;
  eliminatedBy: Array<{ seat: number; count: number }>;
  avgMulligans: number;
  avgLandsRound3: number;
  avgLandsRound5: number;
  avgMissedLandDrops: number;
  avgFirstSpellRound?: number;
  avgSpellsPerGame: number;
  avgCommanderFirstCast?: number;
  gamesWithoutCommander: number;
  avgCommanderCasts: number;
  avgDiscards: number;
  avgDamageDealt: number;
  avgDamageTaken: number;
  combatShareOfDamageTaken: number;
  avgPermanentsLost: number;
  cards: CardPerformance[];
  neverCast: string[];
  damageSources: Array<{ card: string; total: number }>;
  threats: Array<{ seat: number; card: string; total: number }>;
  findings: SimFinding[];
}

const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
const r1 = (x: number) => Math.round(x * 10) / 10;

/** Aggregate a seat's games into numbers and findings. */
export function simInsights(games: GameLog[], seat: number, info: SimSeatInfo): SeatInsights {
  const stats = games.map((g) => g.stats.find((s) => s.seat === seat)).filter((s): s is SeatGameStats => !!s);
  const n = stats.length;
  const wins = stats.filter((s) => s.result === "won").length;
  const draws = stats.filter((s) => s.result === "draw").length;
  const lost = stats.filter((s) => s.result === "lost");
  const seats = games[0]?.seats ?? 4;
  const commanders = new Set(info.commanders);
  const atRound = (arr: number[], r: number) => arr[Math.min(r, arr.length) - 1] ?? 0;

  const reasons = new Map<string, number>();
  for (const s of lost) reasons.set(s.reason ?? "unknown", (reasons.get(s.reason ?? "unknown") ?? 0) + 1);
  const by = new Map<number, number>();
  for (const s of lost) if (s.eliminatedBy?.seat) by.set(s.eliminatedBy.seat, (by.get(s.eliminatedBy.seat) ?? 0) + 1);

  const firstSpell = stats.map((s) => s.casts.find((c) => !commanders.has(c.card))?.round).filter((x): x is number => x !== undefined);
  const cmdFirst = stats.map((s) => s.commanderCasts[0]).filter((x): x is number => x !== undefined);

  // Card performance (deck cards, by Forge name).
  const perf = new Map<string, CardPerformance>();
  for (const c of info.cards) perf.set(c.name, { card: c.name, land: c.land, mv: c.mv, gamesCast: 0, casts: 0, winsWhenCast: 0, timesDiscarded: 0, damage: 0 });
  const rounds = new Map<string, number[]>();
  for (const s of stats) {
    const castHere = new Set<string>();
    for (const c of s.casts) {
      const p = perf.get(c.card);
      if (!p) continue;
      p.casts++;
      castHere.add(c.card);
      rounds.set(c.card, [...(rounds.get(c.card) ?? []), c.round]);
    }
    for (const name of castHere) {
      const p = perf.get(name)!;
      p.gamesCast++;
      if (s.result === "won") p.winsWhenCast++;
    }
    for (const d of s.discards) perf.get(d) && perf.get(d)!.timesDiscarded++;
    for (const [src, amt] of Object.entries(s.damageBySource)) if (perf.get(src)) perf.get(src)!.damage += amt;
  }
  for (const [name, rs] of rounds) perf.get(name)!.avgRound = r1(avg(rs));
  const cards = [...perf.values()];
  const spells = cards.filter((c) => !c.land && !commanders.has(c.card));
  const neverCast = spells.filter((c) => c.gamesCast === 0).map((c) => c.card);

  const dmg = new Map<string, number>();
  for (const s of stats) for (const [src, amt] of Object.entries(s.damageBySource)) dmg.set(src, (dmg.get(src) ?? 0) + amt);
  const threatsMap = new Map<string, number>();
  for (const s of stats) for (const [k, amt] of Object.entries(s.damageFrom)) threatsMap.set(k, (threatsMap.get(k) ?? 0) + amt);

  const totalTaken = stats.reduce((a, s) => a + s.damageTaken, 0);
  const combatTaken = stats.reduce((a, s) => a + s.combatDamageTaken, 0);
  const ins: SeatInsights = {
    seat,
    games: n,
    wins,
    draws,
    winRate: winRateInterval(wins, n),
    baseline: 1 / seats,
    avgRounds: r1(avg(games.map((g) => g.rounds))),
    losses: lost.length,
    avgEliminationRound: lost.length ? r1(avg(lost.map((s) => s.eliminatedRound ?? 0))) : undefined,
    lossReasons: [...reasons].map(([reason, count]) => ({ reason, count })).sort((a, b) => b.count - a.count),
    eliminatedBy: [...by].map(([s, count]) => ({ seat: s, count })).sort((a, b) => b.count - a.count),
    avgMulligans: r1(avg(stats.map((s) => s.mulligans))),
    avgLandsRound3: r1(avg(stats.map((s) => atRound(s.landsByRound, 3)))),
    avgLandsRound5: r1(avg(stats.map((s) => atRound(s.landsByRound, 5)))),
    avgMissedLandDrops: r1(avg(stats.map((s) => s.missedLandDrops))),
    avgFirstSpellRound: firstSpell.length ? r1(avg(firstSpell)) : undefined,
    avgSpellsPerGame: r1(avg(stats.map((s) => s.casts.length))),
    avgCommanderFirstCast: cmdFirst.length ? r1(avg(cmdFirst)) : undefined,
    gamesWithoutCommander: stats.filter((s) => !s.commanderCasts.length).length,
    avgCommanderCasts: r1(avg(stats.map((s) => s.commanderCasts.length))),
    avgDiscards: r1(avg(stats.map((s) => s.discards.length))),
    avgDamageDealt: r1(avg(stats.map((s) => s.damageDealt))),
    avgDamageTaken: r1(avg(stats.map((s) => s.damageTaken))),
    combatShareOfDamageTaken: totalTaken ? combatTaken / totalTaken : 0,
    avgPermanentsLost: r1(avg(stats.map((s) => s.permanentsLost))),
    cards: cards.sort((a, b) => b.gamesCast - a.gamesCast || b.damage - a.damage || a.card.localeCompare(b.card)),
    neverCast,
    damageSources: [...dmg].map(([card, total]) => ({ card, total })).sort((a, b) => b.total - a.total).slice(0, 8),
    threats: [...threatsMap]
      .map(([k, total]) => ({ seat: Number(k.split("|")[0]), card: k.slice(k.indexOf("|") + 1), total }))
      .sort((a, b) => b.total - a.total)
      .slice(0, 8),
    findings: [],
  };
  ins.findings = findingsFor(ins, info, stats).map((f) => withSupport(f, ins, stats, new Set(info.commanders)));
  return ins;
}

function findingsFor(ins: SeatInsights, info: SimSeatInfo, stats: SeatGameStats[]): SimFinding[] {
  const f: SimFinding[] = [];
  const n = ins.games;
  if (!n) return f;
  const pct = (x: number) => `${Math.round(x * 100)}%`;
  const few = n < 4 ? " (few games so far: treat as a hint)" : "";
  const mv = new Map(info.cards.map((c) => [c.name, c]));

  if (ins.winRate.low > ins.baseline) {
    f.push({ id: "winning", severity: "good", title: "Wins more than its share", detail: `Won ${ins.wins} of ${n} (${pct(ins.winRate.rate)}); a fair share at this table is ${pct(ins.baseline)}.` });
  } else if (ins.winRate.high < ins.baseline) {
    f.push({ id: "losing", severity: "bad", title: "Wins less than its share", detail: `Won ${ins.wins} of ${n} (${pct(ins.winRate.rate)}); a fair share at this table is ${pct(ins.baseline)}.` });
  }

  if (ins.avgMissedLandDrops >= 1) {
    f.push({
      id: "missed-lands",
      severity: ins.avgMissedLandDrops >= 2 ? "bad" : "warn",
      title: "Misses land drops early",
      detail: `Missed ${ins.avgMissedLandDrops} land drops per game in rounds 1–5 (${ins.avgLandsRound3} lands by round 3, ${ins.avgLandsRound5} by round 5).${few}`,
      roles: ["land", "ramp"],
    });
  }

  if (ins.avgFirstSpellRound !== undefined && ins.avgFirstSpellRound >= 3) {
    f.push({ id: "slow-start", severity: "warn", title: "Slow start", detail: `First spell (other than the commander) came in round ${ins.avgFirstSpellRound} on average.${few}`, roles: ["ramp"] });
  }

  if (ins.gamesWithoutCommander > 0 && ins.gamesWithoutCommander >= n / 4) {
    f.push({ id: "no-commander", severity: "warn", title: "Commander often not cast", detail: `The commander was never cast in ${ins.gamesWithoutCommander} of ${n} games.`, roles: ["ramp"] });
  } else if (ins.avgCommanderFirstCast !== undefined && ins.avgCommanderFirstCast > 5) {
    f.push({ id: "late-commander", severity: "warn", title: "Commander comes down late", detail: `First cast in round ${ins.avgCommanderFirstCast} on average.`, roles: ["ramp"] });
  }

  if (ins.avgCommanderCasts >= 2.5) {
    f.push({ id: "commander-removed", severity: "warn", title: "Commander keeps getting removed", detail: `Cast ${ins.avgCommanderCasts} times per game on average, so it is being killed or exiled.`, roles: ["protection"] });
  }

  if (ins.avgDiscards >= 1) {
    const discarded = new Map<string, number>();
    for (const s of stats) for (const d of s.discards) discarded.set(d, (discarded.get(d) ?? 0) + 1);
    const lands = [...discarded].filter(([c]) => mv.get(c)?.land).reduce((a, [, k]) => a + k, 0);
    const total = [...discarded.values()].reduce((a, b) => a + b, 0);
    const expensive = [...discarded].filter(([c]) => !mv.get(c)?.land && (mv.get(c)?.mv ?? 0) >= 5).map(([c]) => c);
    if (lands / total >= 0.6) {
      f.push({ id: "flood", severity: "warn", title: "Floods: discards extra lands", detail: `Discarded ${ins.avgDiscards} cards per game at hand size, mostly lands.`, roles: ["draw"], cards: [...discarded.keys()] });
    } else {
      f.push({
        id: "stuck-cards",
        severity: "warn",
        title: "Cards get stuck in hand",
        detail: `Discarded ${ins.avgDiscards} cards per game at hand size${expensive.length ? `, including expensive spells (${expensive.slice(0, 4).join(", ")})` : ""}.`,
        roles: ["ramp"],
        cards: [...discarded.keys()],
      });
    }
  }

  const lifeLosses = stats.filter((s) => s.result === "lost" && /life total/.test(s.reason ?? "")).length;
  if (ins.losses && lifeLosses / ins.losses >= 0.5 && ins.combatShareOfDamageTaken >= 0.6) {
    f.push({
      id: "dies-to-combat",
      severity: "bad",
      title: "Dies to creature attacks",
      detail: `${lifeLosses} of ${ins.losses} losses were to life total, and ${pct(ins.combatShareOfDamageTaken)} of damage taken was combat damage.`,
      roles: ["removal", "wipe"],
      cards: ins.threats.slice(0, 4).map((t) => t.card),
    });
  }
  if (ins.avgEliminationRound !== undefined && ins.losses >= 2 && ins.avgEliminationRound <= 6) {
    f.push({ id: "dies-early", severity: "bad", title: "Knocked out early", detail: `Losses came in round ${ins.avgEliminationRound} on average.`, roles: ["removal", "wipe", "protection"] });
  }

  const decked = stats.filter((s) => /empty library/.test(s.reason ?? "")).length;
  if (decked) f.push({ id: "decked", severity: "warn", title: "Ran out of cards", detail: `Lost ${decked} game(s) by drawing from an empty library.` });

  if (ins.avgPermanentsLost >= 8) {
    f.push({ id: "board-lost", severity: "info", title: "Loses a lot of permanents", detail: `${ins.avgPermanentsLost} of its permanents went to the graveyard per game.`, roles: ["protection"] });
  }

  if (ins.threats.length) {
    const t = ins.threats.slice(0, 3);
    f.push({ id: "threats", severity: "info", title: "Biggest threats", detail: t.map((x) => `${x.card} (${x.total} damage)`).join(", ") + ".", cards: t.map((x) => x.card) });
  }
  if (ins.damageSources.length) {
    const t = ins.damageSources.slice(0, 3);
    f.push({ id: "win-cards", severity: "good", title: "Did the damage", detail: t.map((x) => `${x.card} (${x.total})`).join(", ") + ".", cards: t.map((x) => x.card) });
  }
  if (n >= 4 && ins.neverCast.length) {
    f.push({
      id: "never-cast",
      severity: "info",
      title: "Never cast",
      detail: `${ins.neverCast.length} nonland cards were never cast in ${n} games (Forge doesn't log draws, so some were simply never drawn).`,
      cards: ins.neverCast,
    });
  }
  return f;
}

/** Per-game test for each finding, so its support is "seen in k of n games". */
function withSupport(f: SimFinding, ins: SeatInsights, stats: SeatGameStats[], commanderNames: Set<string>): SimFinding {
  const commanders = (s: SeatGameStats) => s.commanderCasts;
  const losses = stats.filter((s) => s.result === "lost");
  const count = (xs: SeatGameStats[], test: (s: SeatGameStats) => boolean) => ({ games: xs.filter(test).length, of: xs.length });
  const tests: Record<string, () => { games: number; of: number }> = {
    winning: () => count(stats, (s) => s.result === "won"),
    losing: () => count(stats, (s) => s.result !== "won"),
    "missed-lands": () => count(stats, (s) => s.missedLandDrops >= 1),
    "slow-start": () => count(stats, (s) => (s.casts.find((c) => !commanderNames.has(c.card))?.round ?? 99) >= 3),
    "no-commander": () => count(stats, (s) => !commanders(s).length),
    "late-commander": () => count(stats, (s) => (commanders(s)[0] ?? 99) > 5),
    "commander-removed": () => count(stats, (s) => commanders(s).length >= 3),
    flood: () => count(stats, (s) => s.discards.length >= 1),
    "stuck-cards": () => count(stats, (s) => s.discards.length >= 1),
    "dies-to-combat": () => count(losses, (s) => /life total/.test(s.reason ?? "") && s.damageTaken > 0 && s.combatDamageTaken / s.damageTaken >= 0.6),
    "dies-early": () => count(losses, (s) => (s.eliminatedRound ?? 99) <= 6),
    decked: () => count(stats, (s) => /empty library/.test(s.reason ?? "")),
    "board-lost": () => count(stats, (s) => s.permanentsLost >= 8),
  };
  const support = tests[f.id]?.() ?? { games: ins.games, of: ins.games };
  // A win rate outside the fair-share range is already a statistical statement.
  const confidence =
    f.id === "winning" || f.id === "losing"
      ? ins.games >= 8 ? "strong" : "moderate"
      : tests[f.id]
        ? findingConfidence(support.games, support.of)
        : ins.games >= 8 ? "strong" : ins.games >= 4 ? "moderate" : "hint";
  return { ...f, support, confidence };
}

/**
 * Split Forge output into finished game blocks (each ends with its "Game Result:" line) and the
 * unfinished remainder, so games can be stored as they finish.
 */
export function takeGameBlocks(buffer: string): { blocks: string[]; rest: string } {
  const blocks: string[] = [];
  let rest = buffer;
  for (;;) {
    const m = /^Game Result: .*\r?\n/m.exec(rest);
    if (!m) break;
    const end = m.index + m[0].length;
    blocks.push(rest.slice(0, end));
    rest = rest.slice(end);
  }
  return { blocks, rest };
}

/** Games a run (or pooled runs) needs before tuning acts on what they show. */
export const RELIABLE_GAMES = 16;

/**
 * Turn a seat's insights into evidence for the tuning prompt. `deckName` maps Forge names (front
 * faces) back to the deck's own card names. Below RELIABLE_GAMES nothing drives swaps: the games are
 * context only. "Never cast" is weak evidence (Forge doesn't log draws, and held cards look unused),
 * so it only counts with enough games and never for `exempt` cards (reactive cards, combo pieces…).
 */
export function simEvidence(
  ins: SeatInsights,
  seats: number,
  deckName: (forgeName: string) => string = (n) => n,
  opts: {
    exempt?: (deckCardName: string) => boolean;
    reliableGames?: number;
    /** Key cards of the win conditions the player chose (deck names): reported, never evidence to cut. */
    planCards?: string[];
  } = {},
): {
  evidence: SimEvidence;
  roles: Role[];
} {
  const reliable = ins.games >= (opts.reliableGames ?? RELIABLE_GAMES);
  // Act only on findings the games support; hints are mentioned but don't drive swaps.
  const flagged = ins.findings.filter((f) => f.severity === "bad" || f.severity === "warn");
  const problems = reliable ? flagged.filter((f) => f.confidence !== "hint") : [];
  const hints = flagged.filter((f) => !problems.includes(f));
  const roles = [...new Set(problems.flatMap((f) => f.roles ?? []))];
  const sup = (f: SimFinding) => (f.support ? ` [seen in ${f.support.games} of ${f.support.of} games; ${f.confidence}]` : "");
  const key = new Set<string>(ins.damageSources.slice(0, 5).map((d) => d.card));
  for (const c of ins.cards) if (!c.land && c.gamesCast >= 2 && c.winsWhenCast / c.gamesCast >= 0.5 && ins.wins > 0) key.add(c.card);
  const deckCards = new Set(ins.cards.map((c) => c.card));
  const exempt = opts.exempt ?? (() => false);
  const mapDeck = (xs: Iterable<string>) => [...xs].filter((x) => deckCards.has(x) && !key.has(x)).map(deckName);
  const plan = new Set(opts.planCards ?? []);
  const stuck = reliable ? mapDeck(ins.cards.filter((c) => !c.land && c.timesDiscarded >= 2).map((c) => c.card)).filter((n) => !exempt(n) && !plan.has(n)) : [];
  // How Forge's AI actually used the chosen plan's cards (it often plays engines and alternate wins poorly).
  const planUsage = ins.cards
    .filter((c) => plan.has(deckName(c.card)))
    .sort((a, b) => b.casts + b.timesDiscarded - (a.casts + a.timesDiscarded))
    .slice(0, 8)
    .map((c) => `${deckName(c.card)}: cast ${c.casts} time${c.casts === 1 ? "" : "s"} in ${c.gamesCast} of ${ins.games} games${c.timesDiscarded ? `, discarded ${c.timesDiscarded} time${c.timesDiscarded === 1 ? "" : "s"}` : ""}`);
  const unused = reliable ? mapDeck(ins.neverCast).filter((n) => !exempt(n) && !stuck.includes(n)) : [];
  return {
    evidence: {
      summary: `${ins.games} games at a ${seats}-player table: won ${ins.wins}${ins.draws ? `, ${ins.draws} draws` : ""}; a fair share is ${Math.round(100 / seats)}%.${
        ins.avgEliminationRound !== undefined ? ` Knocked out in round ${ins.avgEliminationRound} on average.` : ""
      }`,
      games: ins.games,
      reliable,
      problems: [
        ...problems.map((f) => `${f.title}: ${f.detail}${sup(f)}`),
        ...hints.map((f) => `(weak signal, do not act on it alone) ${f.title}${sup(f)}`),
      ],
      keyCards: [...key].filter((x) => deckCards.has(x)).map(deckName),
      stuckCards: stuck,
      unusedCards: unused.filter((n) => !plan.has(n)),
      planUsage,
      threats: ins.threats.slice(0, 5).map((t) => t.card),
      minSwaps: Math.min(6, Math.max(problems.length ? 2 : 0, problems.filter((f) => f.roles?.length).length * 2)),
    },
    roles,
  };
}
