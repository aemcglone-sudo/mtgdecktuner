import type { GameLog, SimEvent } from "./gamelog";

/**
 * What actually happened for one deck across simulated games: which known combos it put together
 * (and whether it then won), and how its wins and losses came about. Counted from the game logs.
 */

export interface ComboSpec {
  id: string;
  /** Card names as Forge prints them (front faces). */
  cards: string[];
}

export interface ComboTrack {
  id: string;
  games: number;
  /** Games in which every piece was available at once. */
  assembled: number;
  winsWhenAssembled: number;
  /** Mean round it was first assembled. */
  avgRound?: number;
  /** False when a piece is an instant or sorcery: counted when the permanents were out and the spell had been cast. */
  exact: boolean;
}

/**
 * For each combo, find the games where the seat had all pieces available at once. Permanents are
 * tracked on the battlefield from casts, land plays and leave events; an instant or sorcery piece
 * counts once it has been cast that game (so those combos are approximate).
 */
export function trackCombos(games: GameLog[], seat: number, combos: ComboSpec[], isPermanent: (name: string) => boolean): ComboTrack[] {
  const result = combos.map((c) => ({ id: c.id, games: games.length, assembled: 0, winsWhenAssembled: 0, rounds: [] as number[], exact: c.cards.every(isPermanent) }));
  for (const g of games) {
    const field = new Map<string, number>();
    const castSpells = new Set<string>();
    const first = new Map<string, number>();
    const check = (round: number) => {
      combos.forEach((c) => {
        if (first.has(c.id)) return;
        const ok = c.cards.every((n) => (isPermanent(n) ? (field.get(n) ?? 0) > 0 : castSpells.has(n)));
        if (ok) first.set(c.id, round);
      });
    };
    for (const e of g.events) {
      if (e.t === "land" && e.seat === seat) field.set(e.card, (field.get(e.card) ?? 0) + 1);
      else if (e.t === "cast" && e.seat === seat) {
        if (isPermanent(e.card)) field.set(e.card, (field.get(e.card) ?? 0) + 1);
        else castSpells.add(e.card);
      } else if (e.t === "leave" && e.owner === seat && (field.get(e.card) ?? 0) > 0) field.set(e.card, field.get(e.card)! - 1);
      else continue;
      check(e.round);
    }
    const won = g.winnerSeat === seat;
    combos.forEach((c, i) => {
      const r = first.get(c.id);
      if (r === undefined) return;
      result[i]!.assembled++;
      result[i]!.rounds.push(r);
      if (won) result[i]!.winsWhenAssembled++;
    });
  }
  return result.map(({ rounds, ...r }) => ({ ...r, ...(rounds.length ? { avgRound: Math.round((rounds.reduce((a, b) => a + b, 0) / rounds.length) * 10) / 10 } : {}) }));
}

export type WinMethod =
  | "combat damage"
  | "non-combat damage"
  | "life drain"
  | "mixed damage"
  | "commander damage"
  | "poison"
  | "decking"
  | "combo"
  | "alternate win"
  | "finished the table"
  | "knocked each other out"
  | "last one standing";

export interface DeckStory {
  games: number;
  wins: number;
  /** How each win happened. */
  methods: Array<{ method: WinMethod; count: number; detail?: string }>;
  /** Cards that took the most life from opponents (damage and drain) in games it won. */
  winCards: Array<{ card: string; damage: number }>;
  /** Why it lost, and who knocked it out. */
  losses: Array<{ reason: string; count: number }>;
  knockedOutBy: Array<{ seat: number; count: number }>;
}

/** One drop in a player's life total, with what caused it. */
export interface LifeLoss {
  turn: number;
  round: number;
  seat: number;
  amount: number;
  /** combat / non-combat damage; "drain" = life loss from another player's card (not damage); "self" = paid or lost to its own cards. */
  kind: "combat" | "non-combat" | "drain" | "self";
  source?: string;
  sourceSeat?: number;
}

/**
 * Every life drop in a game, explained. Damage is logged as its own line; a drop that damage doesn't
 * account for is life loss ("each opponent loses 1 life"), credited to the card most recently put on
 * the stack that turn: it resolves first, and Forge logs the life change just before it resolves.
 * Works on stored games too, since it only reads the parsed events.
 */
export function lifeLosses(g: GameLog): LifeLoss[] {
  const out: LifeLoss[] = [];
  const pending = new Map<number, Array<Extract<SimEvent, { t: "damage" }>>>();
  let stack: Array<{ seat: number; card: string }> = [];
  for (const e of g.events) {
    if (e.t === "turn") stack = [];
    else if (e.t === "cast" || e.t === "trigger" || e.t === "activate") stack.push({ seat: e.seat, card: e.card });
    else if (e.t === "damage" && e.toSeat) pending.set(e.toSeat, [...(pending.get(e.toSeat) ?? []), e]);
    else if (e.t === "life") {
      const dmg = pending.get(e.seat) ?? [];
      pending.delete(e.seat);
      const drop = e.from - e.to;
      if (drop <= 0) continue;
      let explained = 0;
      for (const d of dmg) {
        explained += d.amount;
        const own = d.sourceSeat === e.seat;
        out.push({ turn: e.turn, round: e.round, seat: e.seat, amount: d.amount, kind: own ? "self" : d.combat ? "combat" : "non-combat", source: d.source, ...(d.sourceSeat ? { sourceSeat: d.sourceSeat } : {}) });
      }
      const rest = drop - explained;
      if (rest <= 0) continue;
      const top = stack.at(-1);
      if (top && top.seat !== e.seat) out.push({ turn: e.turn, round: e.round, seat: e.seat, amount: rest, kind: "drain", source: top.card, sourceSeat: top.seat });
      else out.push({ turn: e.turn, round: e.round, seat: e.seat, amount: rest, kind: "self", ...(top ? { source: top.card, sourceSeat: top.seat } : {}) });
    }
  }
  return out;
}

/** Who knocked a player out: the last other player's card to take life from them (poison and the like fall back to Forge's guess). */
export function finalBlow(g: GameLog, losses: LifeLoss[], seat: number): { seat?: number; card?: string } | undefined {
  const st = g.stats.find((s) => s.seat === seat);
  if (!st || !/life total/i.test(st.reason ?? "")) return st?.eliminatedBy;
  const last = losses.filter((l) => l.seat === seat && l.kind !== "self" && l.round <= (st.eliminatedRound ?? Infinity)).at(-1);
  return last ? { seat: last.sourceSeat, card: last.source } : st.eliminatedBy;
}

/** One player knocked out, in game order, with who did it as far as the log shows. */
export interface Elimination {
  seat: number;
  round: number;
  how: "life" | "poison" | "decked" | "commander damage" | "alternate win" | "other";
  /** The player credited: from the log, or (poison and unlogged blows) the only other player still alive. */
  bySeat?: number;
  card?: string;
  /** True when the credit is inferred (the only player left who could have done it). */
  inferred?: boolean;
}

/**
 * Who went out, when, how and to whom. Forge doesn't log whose poison counters they were (nor
 * some blows), so when only one other player was still in the game, it's credited to them. A player
 * who decks out is never credited to anyone: the log can't tell self-milling from being milled.
 */
export function eliminations(g: GameLog, losses: LifeLoss[] = lifeLosses(g)): Elimination[] {
  const losers = g.stats.filter((s) => s.result === "lost").sort((a, b) => (a.eliminatedRound ?? 0) - (b.eliminatedRound ?? 0));
  return losers.map((s) => {
    const r = s.reason ?? "";
    const how: Elimination["how"] = /poison/i.test(r) ? "poison" : /empty library/i.test(r) ? "decked" : /commander|generals/i.test(r) ? "commander damage" : /won by spell/i.test(r) ? "alternate win" : /life total/i.test(r) ? "life" : "other";
    const round = s.eliminatedRound ?? g.rounds;
    const fb = how === "decked" ? undefined : finalBlow(g, losses, s.seat);
    if (fb?.seat && fb.seat !== s.seat) return { seat: s.seat, round, how, bySeat: fb.seat, ...(fb.card ? { card: fb.card } : {}) };
    const spell = /won by spell '([^']+)'/i.exec(r)?.[1];
    const stillIn = g.stats.filter((o) => o.seat !== s.seat && (o.result !== "lost" || (o.eliminatedRound ?? 0) > round));
    if (how !== "decked" && stillIn.length === 1) return { seat: s.seat, round, how, bySeat: stillIn[0]!.seat, ...(spell ? { card: spell } : fb?.card ? { card: fb.card } : {}), inferred: true };
    return { seat: s.seat, round, how, ...(spell ? { card: spell } : {}) };
  });
}

export interface WinLabel {
  method: WinMethod;
  detail?: string;
  /** The card that took the last opponent out, when the log says. */
  finisher?: string;
  /** What it took from opponents, by kind. */
  dealt: { combat: number; nonCombat: number; drain: number };
  /** Its cards that took the most life from opponents (damage and drain). */
  top: Array<{ card: string; amount: number }>;
  /** The card that did most of the work the method names (most combat damage in a combat win, most drain in a drain win…). */
  lead?: string;
}

/** How one game was won by `seat` (call only for games it won). */
export function classifyWin(g: GameLog, seat: number, combos: ComboSpec[] = [], isPermanent: (name: string) => boolean = () => true, losses: LifeLoss[] = lifeLosses(g)): WinLabel {
  const losers = g.stats.filter((s) => s.result === "lost");
  const elim = eliminations(g, losses);
  const blows = new Map(elim.map((e) => [e.seat, { seat: e.bySeat, card: e.card }]));
  // Judge the win by the players this seat knocked out; another opponent's poison isn't its win route.
  const knocked = losers.filter((s) => blows.get(s.seat)?.seat === seat);
  const credited = knocked.length || losers.some((s) => blows.get(s.seat)?.seat) ? knocked : losers;
  const reasons = credited.map((s) => s.reason ?? "");
  const mine = losses.filter((l) => l.sourceSeat === seat && l.seat !== seat && l.kind !== "self");
  const sumOf = (k: LifeLoss["kind"]) => mine.filter((l) => l.kind === k).reduce((a, l) => a + l.amount, 0);
  const dealt = { combat: sumOf("combat"), nonCombat: sumOf("non-combat"), drain: sumOf("drain") };
  const total = dealt.combat + dealt.nonCombat + dealt.drain;
  const loserSeats = new Set(losers.map((s) => s.seat));
  const taken = losses.filter((l) => loserSeats.has(l.seat)).reduce((a, l) => a + l.amount, 0);
  const bySource = new Map<string, number>();
  for (const l of mine) if (l.source) bySource.set(l.source, (bySource.get(l.source) ?? 0) + l.amount);
  const top = [...bySource].map(([card, amount]) => ({ card, amount })).sort((a, b) => b.amount - a.amount).slice(0, 3);
  const lastOut = [...knocked].sort((a, b) => (a.eliminatedRound ?? 0) - (b.eliminatedRound ?? 0)).at(-1);
  const finisher = lastOut ? blows.get(lastOut.seat)?.card : undefined;
  const base = { dealt, top, ...(finisher ? { finisher } : {}) };
  const outcome = g.events.find((e): e is Extract<SimEvent, { t: "outcome" }> => e.t === "outcome" && e.seat === seat && e.won);
  const combo = combos.length ? trackCombos([g], seat, combos, isPermanent).find((t) => t.assembled && t.avgRound !== undefined && g.rounds - t.avgRound <= 1) : undefined;
  if (outcome && !/all opponents have lost/i.test(outcome.reason)) return { ...base, method: "alternate win", detail: outcome.reason };
  const spell = reasons.map((r) => /won by spell '([^']+)'/i.exec(r)?.[1]).find(Boolean);
  if (spell) return { ...base, method: "alternate win", detail: spell, finisher: spell };
  if (reasons.some((r) => /poison/i.test(r))) return { ...base, method: "poison" };
  if (reasons.some((r) => /commander|generals/i.test(r))) return { ...base, method: "commander damage" };
  if (combo) return { ...base, method: "combo", detail: combos.find((c) => c.id === combo.id)?.cards.join(" + ") };
  if (reasons.length && reasons.every((r) => /empty library/i.test(r))) return { ...base, method: "decking" };
  if (!knocked.length || (taken > 0 && total / taken < 0.3)) {
    // It didn't do most of the work. Say who did the last of it.
    const lastRound = Math.max(...elim.map((e) => e.round));
    const last = elim.filter((e) => e.round === lastRound);
    if (last.some((e) => e.bySeat === seat)) return { ...base, method: "finished the table", detail: `the others had done ${Math.round((1 - total / Math.max(1, taken)) * 100)}% of the damage` };
    if (last.every((e) => e.how === "decked")) return { ...base, method: "decking", detail: "the last opponent ran out of cards" };
    const by = last.find((e) => e.bySeat && e.bySeat !== seat);
    if (by) return { ...base, method: "knocked each other out", detail: `seat ${by.bySeat}${by.card ? `'s ${by.card}` : ""} knocked out the last opponent${last.length > 1 ? "s" : ""}` };
    return { ...base, method: "last one standing" };
  }
  const lead = (k?: LifeLoss["kind"]) => {
    const m = new Map<string, number>();
    for (const l of mine) if (l.source && (!k || l.kind === k)) m.set(l.source, (m.get(l.source) ?? 0) + l.amount);
    return [...m].sort((a, b) => b[1] - a[1])[0]?.[0];
  };
  if (total && dealt.combat / total >= 0.6) return { ...base, method: "combat damage", lead: lead("combat") };
  if (total && dealt.drain / total >= 0.6) return { ...base, method: "life drain", lead: lead("drain") };
  if (total && dealt.nonCombat / total >= 0.6) return { ...base, method: "non-combat damage", lead: lead("non-combat") };
  return { ...base, method: "mixed damage", lead: lead() };
}

/** Classify each win (and tally losses) for a seat. */
export function deckStory(games: GameLog[], seat: number, combos: ComboSpec[] = [], isPermanent: (name: string) => boolean = () => true): DeckStory {
  const methods = new Map<WinMethod, { count: number; detail?: string }>();
  const winDamage = new Map<string, number>();
  const losses = new Map<string, number>();
  const by = new Map<number, number>();
  let wins = 0;
  for (const g of games) {
    const me = g.stats.find((s) => s.seat === seat);
    if (!me) continue;
    if (g.winnerSeat !== seat) {
      if (me.result === "lost") {
        losses.set(me.reason ?? "unknown", (losses.get(me.reason ?? "unknown") ?? 0) + 1);
        const fb = eliminations(g).find((e) => e.seat === seat);
        if (fb?.bySeat) by.set(fb.bySeat, (by.get(fb.bySeat) ?? 0) + 1);
      }
      continue;
    }
    wins++;
    for (const l of lifeLosses(g)) if (l.sourceSeat === seat && l.seat !== seat && l.kind !== "self" && l.source) winDamage.set(l.source, (winDamage.get(l.source) ?? 0) + l.amount);
    const { method, detail } = classifyWin(g, seat, combos, isPermanent);
    const cur = methods.get(method);
    methods.set(method, { count: (cur?.count ?? 0) + 1, detail: cur?.detail ?? detail });
  }
  return {
    games: games.length,
    wins,
    methods: [...methods].map(([method, v]) => ({ method, ...v })).sort((a, b) => b.count - a.count),
    winCards: [...winDamage].map(([card, damage]) => ({ card, damage })).sort((a, b) => b.damage - a.damage).slice(0, 6),
    losses: [...losses].map(([reason, count]) => ({ reason, count })).sort((a, b) => b.count - a.count),
    knockedOutBy: [...by].map(([s, count]) => ({ seat: s, count })).sort((a, b) => b.count - a.count),
  };
}

/** One game from one seat's point of view: why it won or lost, with the cards responsible. */
export interface GameExplanation {
  game: number;
  result: "won" | "lost" | "draw";
  /** Round it won, was knocked out, or the game ended. */
  round: number;
  /** Wins: how. */
  method?: WinMethod;
  methodDetail?: string;
  /** Wins: a short name for this win, e.g. "Life drain · Northern Air Temple". */
  label?: string;
  /** Wins: the card that took the last opponent out. */
  finisher?: string;
  /** Life it took from opponents this game: damage (total, combat) and drain, with its top cards. */
  dealt: { total: number; combat: number; drain: number; top: Array<{ card: string; amount: number }> };
  /** Opponents it knocked out itself. */
  knockedOut: Array<{ seat: number; round?: number; card?: string }>;
  /** Losses: Forge's reason, plain ("life total reached 0" etc.). */
  reason?: string;
  /** Losses: who dealt the final blow. */
  finalBlow?: { seat?: number; card?: string };
  /** Life it lost to opponents this game (damage and drain), by opponent, with that opponent's top cards. */
  taken: { total: number; combat: number; drain: number; bySeat: Array<{ seat: number; total: number; top: Array<{ card: string; amount: number }> }> };
  /** Everyone knocked out this game, in order, with how and by whom. */
  eliminations?: Elimination[];
  /** Its own cards it cast this game (each once), and the round its commander first came down. */
  cast?: string[];
  commanderRound?: number;
}

/** A win's method in a few words, for labels. */
export const WIN_METHOD_NAME: Record<WinMethod, string> = {
  "combat damage": "Combat",
  "non-combat damage": "Burn",
  "life drain": "Life drain",
  "mixed damage": "Combat and spells",
  "commander damage": "Commander damage",
  poison: "Poison",
  decking: "Decking",
  combo: "Combo",
  "alternate win": "Alternate win",
  "finished the table": "Finished off the table",
  "knocked each other out": "Opponents knocked each other out",
  "last one standing": "Last one standing",
};

export function winLabel(w: Pick<WinLabel, "method" | "detail" | "finisher" | "top" | "lead">): string {
  const key = w.method === "combo" || w.method === "alternate win" ? (w.detail ?? w.finisher) : (w.lead ?? w.finisher ?? w.top[0]?.card);
  const withCard = w.method !== "knocked each other out" && w.method !== "last one standing" && !(w.method === "decking" && !w.finisher);
  return key && withCard ? `${WIN_METHOD_NAME[w.method]} · ${key}` : WIN_METHOD_NAME[w.method];
}

export function explainGames(games: GameLog[], seat: number, combos: ComboSpec[] = [], isPermanent: (name: string) => boolean = () => true): GameExplanation[] {
  return games.map((g) => {
    const me = g.stats.find((s) => s.seat === seat);
    const losses = lifeLosses(g).filter((l) => l.kind !== "self");
    const out = losses.filter((l) => l.sourceSeat === seat && l.seat !== seat);
    const inn = losses.filter((l) => l.seat === seat && !!l.sourceSeat && l.sourceSeat !== seat);
    const top = (xs: LifeLoss[]) => {
      const m = new Map<string, number>();
      for (const e of xs) if (e.source) m.set(e.source, (m.get(e.source) ?? 0) + e.amount);
      return [...m].map(([card, amount]) => ({ card, amount })).sort((a, b) => b.amount - a.amount).slice(0, 3);
    };
    const sum = (xs: LifeLoss[], k?: LifeLoss["kind"]) => xs.filter((l) => !k || l.kind === k).reduce((a, l) => a + l.amount, 0);
    const bySeat = new Map<number, LifeLoss[]>();
    for (const e of inn) bySeat.set(e.sourceSeat!, [...(bySeat.get(e.sourceSeat!) ?? []), e]);
    const result: GameExplanation["result"] = g.winnerSeat === seat ? "won" : me?.result === "lost" ? "lost" : "draw";
    const win = result === "won" ? classifyWin(g, seat, combos, isPermanent, losses) : undefined;
    const elim = eliminations(g, losses);
    const blows = new Map(elim.map((e) => [e.seat, { seat: e.bySeat, card: e.card }]));
    return {
      game: g.game,
      result,
      round: result === "lost" ? (me?.eliminatedRound ?? g.rounds) : g.rounds,
      ...(win ? { method: win.method, ...(win.detail ? { methodDetail: win.detail } : {}), label: winLabel(win), ...(win.finisher ? { finisher: win.finisher } : {}) } : {}),
      dealt: { total: sum(out), combat: sum(out, "combat"), drain: sum(out, "drain"), top: top(out) },
      knockedOut: g.stats
        .filter((s) => s.result === "lost" && blows.get(s.seat)?.seat === seat)
        .map((s) => ({ seat: s.seat, round: s.eliminatedRound, card: blows.get(s.seat)?.card })),
      ...(result === "lost" ? { reason: me?.reason, finalBlow: blows.get(seat) } : {}),
      taken: {
        total: sum(inn),
        combat: sum(inn, "combat"),
        drain: sum(inn, "drain"),
        bySeat: [...bySeat].map(([s, xs]) => ({ seat: s, total: sum(xs), top: top(xs) })).sort((a, b) => b.total - a.total),
      },
      eliminations: elim,
      ...(me ? { cast: [...new Set(me.casts.map((c) => c.card))], ...(me.commanderCasts.length ? { commanderRound: me.commanderCasts[0] } : {}) } : {}),
    };
  });
}

export interface WinPattern {
  id: string;
  tone: "good" | "bad" | "info";
  title: string;
  detail: string;
  cards?: string[];
}

/**
 * What repeats across games for one deck: how it usually wins, which card closes games, which
 * cards show up when it wins (or loses), whether an early commander matters, and how fast it wins.
 * Only reports a pattern with enough games behind it; everything is counted from the explanations.
 */
export function winPatterns(why: GameExplanation[]): WinPattern[] {
  const out: WinPattern[] = [];
  const won = why.filter((g) => g.result === "won");
  const decided = why.filter((g) => g.result !== "draw");
  const n = why.length;
  if (won.length < 2 || n < 4) return out;
  const pct = (x: number) => `${Math.round(x * 100)}%`;
  const of = (a: number, b: number) => `${a} of ${b}`;

  // 1. Main route.
  const methods = new Map<WinMethod, number>();
  for (const g of won) methods.set(g.method!, (methods.get(g.method!) ?? 0) + 1);
  const ranked = [...methods].sort((a, b) => b[1] - a[1]);
  const [m0, c0] = ranked[0]!;
  if (c0 / won.length >= 0.6)
    out.push({ id: "route", tone: "info", title: `Usually wins by ${WIN_METHOD_NAME[m0].toLowerCase()}`, detail: `${of(c0, won.length)} wins.${ranked.length > 1 ? ` The rest: ${ranked.slice(1).map(([m, c]) => `${WIN_METHOD_NAME[m].toLowerCase()} (${c})`).join(", ")}.` : ""}` });
  else out.push({ id: "route", tone: "info", title: "Wins more than one way", detail: ranked.map(([m, c]) => `${WIN_METHOD_NAME[m].toLowerCase()} ${c}`).join(", ") + "." });

  // 2. Leaning on the table.
  const notClosed = (methods.get("knocked each other out") ?? 0) + (methods.get("last one standing") ?? 0);
  const finished = methods.get("finished the table") ?? 0;
  if (notClosed >= 2 && notClosed / won.length >= 0.4)
    out.push({ id: "outlasted", tone: "bad", title: "Often wins without closing", detail: `In ${of(notClosed, won.length)} wins another deck knocked out the last opponent; it dealt little of the damage itself. Against a table that leaves it alone, it may not finish games.` });
  else if (finished + notClosed >= 2 && (finished + notClosed) / won.length >= 0.4)
    out.push({ id: "outlasted", tone: "info", title: "Wins by finishing what others started", detail: `In ${of(finished + notClosed, won.length)} wins the other decks did most of the damage${finished ? `; it dealt the final blow in ${finished} of them` : ""}. It survives well but doesn't build much pressure of its own.` });

  // 3. The closer.
  const fin = new Map<string, number>();
  for (const g of won) if (g.finisher) fin.set(g.finisher, (fin.get(g.finisher) ?? 0) + 1);
  const topFin = [...fin].sort((a, b) => b[1] - a[1])[0];
  if (topFin && topFin[1] >= 2 && topFin[1] / won.length >= 0.3)
    out.push({ id: "finisher", tone: "good", title: `${topFin[0]} closes games`, detail: `It dealt the final blow in ${of(topFin[1], won.length)} wins.`, cards: [topFin[0]] });

  // 4. Cards that show up in wins, and in losses.
  const withCast = decided.filter((g) => g.cast);
  if (withCast.length >= 6) {
    const stats = new Map<string, { games: number; wins: number }>();
    for (const g of withCast) for (const c of g.cast!) {
      const s = stats.get(c) ?? { games: 0, wins: 0 };
      s.games++;
      if (g.result === "won") s.wins++;
      stats.set(c, s);
    }
    const totalWins = withCast.filter((g) => g.result === "won").length;
    const rows = [...stats].map(([card, s]) => {
      const notGames = withCast.length - s.games;
      const notWins = totalWins - s.wins;
      return { card, ...s, rate: s.wins / s.games, notGames, notRate: notGames ? notWins / notGames : 0 };
    });
    const good = rows
      .filter((r) => r.games >= 3 && r.wins >= 2 && r.notGames >= 2 && r.rate >= Math.max(r.notRate * 1.5, r.notRate + 0.2))
      .sort((a, b) => b.rate - b.notRate - (a.rate - a.notRate) || b.games - a.games)
      .slice(0, 3);
    if (good.length)
      out.push({
        id: "win-cards",
        tone: "good",
        title: "Cards that show up when it wins",
        detail: good.map((r) => `${r.card}: won ${of(r.wins, r.games)} games it was cast (${pct(r.rate)}), ${pct(r.notRate)} without it`).join("; ") + ". Keep these; consider protecting or tutoring for them.",
        cards: good.map((r) => r.card),
      });
    const bad = rows
      .filter((r) => r.games >= 4 && r.notGames >= 2 && r.notRate >= 0.2 && r.rate <= Math.min(r.notRate / 2, r.notRate - 0.2))
      .sort((a, b) => b.notRate - b.rate - (a.notRate - a.rate) || b.games - a.games)
      .slice(0, 3);
    if (bad.length)
      out.push({
        id: "loss-cards",
        tone: "bad",
        title: "Cards cast in games it loses",
        detail: bad.map((r) => `${r.card}: won ${of(r.wins, r.games)} games it was cast (${pct(r.rate)}), ${pct(r.notRate)} without it`).join("; ") + ". That can be the game state rather than the card (ramp gets cast when behind), so treat it as a lead, not a verdict.",
        cards: bad.map((r) => r.card),
      });
  }

  // 5. Early commander.
  const early = decided.filter((g) => g.commanderRound !== undefined && g.commanderRound <= 4);
  const late = decided.filter((g) => g.cast && (g.commanderRound === undefined || g.commanderRound > 4));
  if (early.length >= 3 && late.length >= 3) {
    const er = early.filter((g) => g.result === "won").length / early.length;
    const lr = late.filter((g) => g.result === "won").length / late.length;
    if (er - lr >= 0.2)
      out.push({ id: "commander", tone: "info", title: "Wins when the commander comes down early", detail: `With the commander out by round 4 it won ${pct(er)} of ${early.length} games; later or never, ${pct(lr)} of ${late.length}.` });
    else if (lr - er >= 0.2)
      out.push({ id: "commander", tone: "info", title: "An early commander doesn't help", detail: `With the commander out by round 4 it won ${pct(er)} of ${early.length} games; later or never, ${pct(lr)} of ${late.length}. It may be drawing removal early.` });
  }

  // 6. Speed.
  const lost = why.filter((g) => g.result === "lost");
  if (lost.length >= 2) {
    const avg = (xs: GameExplanation[]) => xs.reduce((a, g) => a + g.round, 0) / xs.length;
    const w = avg(won);
    const l = avg(lost);
    const r1 = (x: number) => Math.round(x * 10) / 10;
    if (w >= l + 2) out.push({ id: "speed", tone: "info", title: "Wins the long game", detail: `Its wins came in round ${r1(w)} on average; it was knocked out in round ${r1(l)}. Surviving the early turns is what it needs.` });
    else if (w <= l - 2) out.push({ id: "speed", tone: "info", title: "Wins early or not at all", detail: `Its wins came in round ${r1(w)} on average, but its losses lasted to round ${r1(l)}: when the fast start fails it runs out of steam.` });
  }
  return out;
}
