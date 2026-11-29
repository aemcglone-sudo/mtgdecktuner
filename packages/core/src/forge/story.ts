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

export type WinMethod = "combat damage" | "non-combat damage" | "mixed damage" | "commander damage" | "poison" | "decking" | "combo" | "alternate win" | "outlasted the table";

export interface DeckStory {
  games: number;
  wins: number;
  /** How each win happened. */
  methods: Array<{ method: WinMethod; count: number; detail?: string }>;
  /** Cards that dealt the most damage to opponents in games it won. */
  winCards: Array<{ card: string; damage: number }>;
  /** Why it lost, and who knocked it out. */
  losses: Array<{ reason: string; count: number }>;
  knockedOutBy: Array<{ seat: number; count: number }>;
}

/** How one game was won by `seat` (call only for games it won). */
export function classifyWin(g: GameLog, seat: number, combos: ComboSpec[] = [], isPermanent: (name: string) => boolean = () => true): { method: WinMethod; detail?: string } {
  const losers = g.stats.filter((s) => s.result === "lost");
  // Judge the win by the players this seat knocked out; another opponent's poison isn't its win route.
  const knocked = losers.filter((s) => s.eliminatedBy?.seat === seat);
  const credited = knocked.length || losers.some((s) => s.eliminatedBy?.seat) ? knocked : losers;
  const reasons = credited.map((s) => s.reason ?? "");
  const dmg = g.events.filter((e): e is Extract<SimEvent, { t: "damage" }> => e.t === "damage" && e.sourceSeat === seat && !!e.toSeat && e.toSeat !== seat);
  const total = dmg.reduce((a, e) => a + e.amount, 0);
  const combat = dmg.filter((e) => e.combat).reduce((a, e) => a + e.amount, 0);
  const taken = losers.reduce((a, s) => a + s.damageTaken, 0);
  const outcome = g.events.find((e): e is Extract<SimEvent, { t: "outcome" }> => e.t === "outcome" && e.seat === seat && e.won);
  const combo = combos.length ? trackCombos([g], seat, combos, isPermanent).find((t) => t.assembled && t.avgRound !== undefined && g.rounds - t.avgRound <= 1) : undefined;
  if (outcome && !/all opponents have lost/i.test(outcome.reason)) return { method: "alternate win", detail: outcome.reason };
  if (reasons.some((r) => /poison/i.test(r))) return { method: "poison" };
  if (reasons.some((r) => /commander/i.test(r))) return { method: "commander damage" };
  if (combo) return { method: "combo", detail: combos.find((c) => c.id === combo.id)?.cards.join(" + ") };
  if (reasons.length && reasons.every((r) => /empty library/i.test(r))) return { method: "decking" };
  if (!credited.length || (taken > 0 && total / taken < 0.3)) return { method: "outlasted the table" };
  if (total && combat / total >= 0.6) return { method: "combat damage" };
  if (total && (total - combat) / total >= 0.6) return { method: "non-combat damage" };
  return { method: "mixed damage" };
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
        if (me.eliminatedBy?.seat) by.set(me.eliminatedBy.seat, (by.get(me.eliminatedBy.seat) ?? 0) + 1);
      }
      continue;
    }
    wins++;
    for (const e of g.events) if (e.t === "damage" && e.sourceSeat === seat && e.toSeat && e.toSeat !== seat) winDamage.set(e.source, (winDamage.get(e.source) ?? 0) + e.amount);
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
  /** Damage it dealt to opponents this game. */
  dealt: { total: number; combat: number; top: Array<{ card: string; amount: number }> };
  /** Opponents it knocked out itself. */
  knockedOut: Array<{ seat: number; round?: number; card?: string }>;
  /** Losses: Forge's reason, plain ("life total reached 0" etc.). */
  reason?: string;
  /** Losses: who dealt the final blow. */
  finalBlow?: { seat?: number; card?: string };
  /** Damage it took this game, by opponent, with that opponent's top cards. */
  taken: { total: number; combat: number; bySeat: Array<{ seat: number; total: number; top: Array<{ card: string; amount: number }> }> };
}

export function explainGames(games: GameLog[], seat: number, combos: ComboSpec[] = [], isPermanent: (name: string) => boolean = () => true): GameExplanation[] {
  return games.map((g) => {
    const me = g.stats.find((s) => s.seat === seat);
    const dmgOut = g.events.filter((e): e is Extract<SimEvent, { t: "damage" }> => e.t === "damage" && e.sourceSeat === seat && !!e.toSeat && e.toSeat !== seat);
    const dmgIn = g.events.filter((e): e is Extract<SimEvent, { t: "damage" }> => e.t === "damage" && e.toSeat === seat && !!e.sourceSeat && e.sourceSeat !== seat);
    const top = (xs: Array<Extract<SimEvent, { t: "damage" }>>) => {
      const m = new Map<string, number>();
      for (const e of xs) m.set(e.source, (m.get(e.source) ?? 0) + e.amount);
      return [...m].map(([card, amount]) => ({ card, amount })).sort((a, b) => b.amount - a.amount).slice(0, 3);
    };
    const bySeat = new Map<number, Array<Extract<SimEvent, { t: "damage" }>>>();
    for (const e of dmgIn) bySeat.set(e.sourceSeat!, [...(bySeat.get(e.sourceSeat!) ?? []), e]);
    const result: GameExplanation["result"] = g.winnerSeat === seat ? "won" : me?.result === "lost" ? "lost" : "draw";
    const win = result === "won" ? classifyWin(g, seat, combos, isPermanent) : undefined;
    return {
      game: g.game,
      result,
      round: result === "lost" ? (me?.eliminatedRound ?? g.rounds) : g.rounds,
      ...(win ? { method: win.method, ...(win.detail ? { methodDetail: win.detail } : {}) } : {}),
      dealt: { total: dmgOut.reduce((a, e) => a + e.amount, 0), combat: dmgOut.filter((e) => e.combat).reduce((a, e) => a + e.amount, 0), top: top(dmgOut) },
      knockedOut: g.stats.filter((s) => s.result === "lost" && s.eliminatedBy?.seat === seat).map((s) => ({ seat: s.seat, round: s.eliminatedRound, card: s.eliminatedBy?.card })),
      ...(result === "lost" ? { reason: me?.reason, finalBlow: me?.eliminatedBy } : {}),
      taken: {
        total: dmgIn.reduce((a, e) => a + e.amount, 0),
        combat: dmgIn.filter((e) => e.combat).reduce((a, e) => a + e.amount, 0),
        bySeat: [...bySeat].map(([s, xs]) => ({ seat: s, total: xs.reduce((a, e) => a + e.amount, 0), top: top(xs) })).sort((a, b) => b.total - a.total),
      },
    };
  });
}
