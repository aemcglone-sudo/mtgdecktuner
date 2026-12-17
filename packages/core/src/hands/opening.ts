import type { Role } from "../audit/roles";
import type { Color } from "../types";

/**
 * Opening hand statistics for a Commander deck, by simulation: shuffle the library many times, deal
 * seven, apply a simple keep-or-mulligan rule (London mulligan, first mulligan free as in multiplayer
 * Commander), then draw for the first turns. Everything is counted; nothing is estimated by a model.
 */

export interface HandCard {
  name: string;
  qty: number;
  land: boolean;
  mv: number;
  roles: Role[];
  /** Colors of mana it provides (lands and mana rocks/dorks/fetchers), as the audit counts them. */
  colors: Color[];
}

export interface HandOptions {
  trials?: number;
  seed?: number;
  /** Turns to follow after the keep (default 6). */
  turns?: number;
  /** Your commanders' mana value (the cheapest is used for "commander on curve"). */
  commanderMv?: number[];
  /** Colors in the commander's identity, for color-source odds. */
  identity?: Color[];
}

export interface SampleHand {
  cards: string[];
  lands: number;
  keep: boolean;
  why: string;
}

export interface HandStats {
  trials: number;
  library: number;
  lands: number;
  /** Share of opening sevens with exactly k lands (index = k). */
  landsInSeven: number[];
  /** Share of first sevens the keep rule keeps. */
  keepSeven: number;
  /** Share of games by the hand size finally kept (7 includes the free mulligan). */
  keptSize: Array<{ size: number; share: number }>;
  avgMulligans: number;
  /** Share of games (on the play) with at least t lands by your turn t. */
  landDrops: Array<{ turn: number; play: number; draw: number }>;
  /** Share of games (on the play) with at least one card of each role in hand by turn t (index 0 = opening hand). */
  roles: Array<{ role: Role; cards: number; byTurn: number[] }>;
  /** Share of games (on the play) with a source of each color by turn t (index 0 = turn 1). */
  colors: Array<{ color: Color; sources: number; byTurn: number[] }>;
  /** Share of games (on the play) with enough mana (lands + cheap ramp) to cast the commander on its turn. */
  commanderOnCurve?: { mv: number; play: number; draw: number };
  samples: SampleHand[];
}

/** Small, fast, seedable PRNG (mulberry32). */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const isRamp = (c: HandCard) => !c.land && (c.roles.includes("ramp") || c.colors.length > 0) && c.mv <= 3;
const cheap = (c: HandCard) => !c.land && c.mv <= 2;

/**
 * The keep rule, roughly how experienced players goldfish: keep 3–5 lands; keep 2 lands with a cheap
 * ramp piece or two spells costing 2 or less; keep 6 lands with ramp or card draw. After the free
 * mulligan, any 2–5 lander is kept, and at five cards anything is kept.
 */
export function judgeHand(hand: HandCard[], size: number): { keep: boolean; why: string } {
  const lands = hand.filter((c) => c.land).length;
  const ramp = hand.filter((c) => isRamp(c) && c.mv <= 2).length;
  const cheapSpells = hand.filter(cheap).length;
  if (size <= 5) return { keep: true, why: "five cards: keep" };
  if (lands <= 1) return { keep: false, why: lands ? "only 1 land" : "no lands" };
  if (size < 7 && lands <= 5) return { keep: true, why: `${lands} lands after mulligan` };
  if (lands >= 3 && lands <= 5) return { keep: true, why: `${lands} lands` };
  if (lands === 2) return ramp || cheapSpells >= 2 ? { keep: true, why: ramp ? "2 lands + cheap ramp" : "2 lands + cheap spells" } : { keep: false, why: "2 lands, nothing cheap" };
  if (lands === 6 && hand.some((c) => !c.land && (c.roles.includes("ramp") || c.roles.includes("draw")))) return { keep: true, why: "6 lands + ramp or draw" };
  return { keep: false, why: `${lands} lands` };
}

/** London mulligan: put `n` cards on the bottom, keeping the hand closest to 3–4 lands and cheap spells. */
function bottom(hand: HandCard[], n: number): HandCard[] {
  const keep = [...hand];
  for (let i = 0; i < n; i++) {
    const lands = keep.filter((c) => c.land).length;
    const spells = keep.filter((c) => !c.land);
    let k: number;
    if (lands > 4 || !spells.length) k = keep.findIndex((c) => c.land);
    else {
      const worst = spells.reduce((a, b) => (b.mv > a.mv ? b : a));
      k = keep.indexOf(worst);
    }
    keep.splice(k, 1);
  }
  return keep;
}

export function openingHandStats(cards: HandCard[], opts: HandOptions = {}): HandStats {
  const trials = opts.trials ?? 10000;
  const turns = opts.turns ?? 6;
  const rand = rng(opts.seed ?? 1);
  const library: HandCard[] = cards.flatMap((c) => Array.from({ length: Math.max(0, c.qty) }, () => c));
  const L = library.length;
  const roleList: Role[] = ["ramp", "draw", "removal", "tutor", "protection", "wipe"];
  const identity = opts.identity ?? [];
  const cmdMv = opts.commanderMv?.length ? Math.min(...opts.commanderMv) : undefined;

  const landsInSeven = Array(8).fill(0) as number[];
  let keepSeven = 0;
  let mulls = 0;
  const kept = new Map<number, number>();
  const drops = Array.from({ length: turns }, () => ({ play: 0, draw: 0 }));
  const roleHits = roleList.map(() => Array(turns + 1).fill(0) as number[]);
  const colorHits = identity.map(() => Array(turns).fill(0) as number[]);
  let cmdPlay = 0;
  let cmdDraw = 0;
  const samples: SampleHand[] = [];

  const deck = library.slice();
  const shuffle = () => {
    for (let i = deck.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      [deck[i], deck[j]] = [deck[j]!, deck[i]!];
    }
  };

  for (let t = 0; t < trials; t++) {
    shuffle();
    const first = deck.slice(0, 7);
    landsInSeven[Math.min(7, first.filter((c) => c.land).length)]!++;
    const j7 = judgeHand(first, 7);
    if (j7.keep) keepSeven++;
    if (samples.length < 8) samples.push({ cards: first.map((c) => c.name), lands: first.filter((c) => c.land).length, keep: j7.keep, why: j7.why });

    // Mulligans: the first is free (multiplayer Commander), then one card to the bottom per mulligan.
    let hand = first;
    let rest = deck.slice(7);
    let m = 0;
    let size = 7;
    while (!judgeHand(hand, size).keep) {
      m++;
      shuffle();
      size = 7 - Math.max(0, m - 1);
      hand = bottom(deck.slice(0, 7), 7 - size);
      rest = deck.slice(7);
    }
    mulls += m;
    kept.set(size, (kept.get(size) ?? 0) + 1);

    // On the play you draw from turn 2; on the draw from turn 1. `seen(k)` = hand plus the top k draws.
    const seen = (k: number) => hand.concat(rest.slice(0, k));
    for (let turn = 1; turn <= turns; turn++) {
      const play = seen(turn - 1);
      const draw = seen(turn);
      if (play.filter((c) => c.land).length >= turn) drops[turn - 1]!.play++;
      if (draw.filter((c) => c.land).length >= turn) drops[turn - 1]!.draw++;
      identity.forEach((col, i) => {
        if (play.some((c) => c.colors.includes(col) && (c.land || c.mv < turn))) colorHits[i]![turn - 1]!++;
      });
    }
    for (let k = 0; k <= turns; k++) {
      const s = k === 0 ? hand : seen(k);
      roleList.forEach((r, i) => {
        if (s.some((c) => c.roles.includes(r))) roleHits[i]![k]!++;
      });
    }
    if (cmdMv !== undefined && cmdMv > 0) {
      // Mana on the commander's turn: a land a turn (if you have them), plus one ramp piece a turn on
      // earlier turns whenever it's affordable with the mana you had then.
      const mana = (s: HandCard[]) => {
        const lands = s.filter((c) => c.land).length;
        const ramp = s.filter(isRamp).map((c) => c.mv).sort((a, b) => a - b);
        let extra = 0;
        for (let k = 1; k < cmdMv && ramp.length; k++) {
          const have = Math.min(k, lands) + extra;
          if (ramp[0]! <= have) {
            ramp.shift();
            extra++;
          }
        }
        return Math.min(cmdMv, lands) + extra;
      };
      if (mana(seen(cmdMv - 1)) >= cmdMv) cmdPlay++;
      if (mana(seen(cmdMv)) >= cmdMv) cmdDraw++;
    }
  }

  const share = (n: number) => n / trials;
  return {
    trials,
    library: L,
    lands: library.filter((c) => c.land).length,
    landsInSeven: landsInSeven.map(share),
    keepSeven: share(keepSeven),
    keptSize: [...kept].sort((a, b) => b[0] - a[0]).map(([size, n]) => ({ size, share: share(n) })),
    avgMulligans: Math.round((mulls / trials) * 100) / 100,
    landDrops: drops.map((d, i) => ({ turn: i + 1, play: share(d.play), draw: share(d.draw) })),
    roles: roleList
      .map((role, i) => ({ role, cards: library.filter((c) => c.roles.includes(role)).length, byTurn: roleHits[i]!.map(share) }))
      .filter((r) => r.cards > 0),
    colors: identity.map((color, i) => ({ color, sources: library.filter((c) => c.colors.includes(color)).length, byTurn: colorHits[i]!.map(share) })),
    commanderOnCurve: cmdMv !== undefined && cmdMv > 0 ? { mv: cmdMv, play: share(cmdPlay), draw: share(cmdDraw) } : undefined,
    samples,
  };
}

/** Chance to have seen at least one of `copies` cards among the top `seen` of a `library`-card library. */
export function chanceToSee(copies: number, seen: number, library: number): number {
  if (copies <= 0) return 0;
  if (seen >= library) return 1;
  let miss = 1;
  for (let i = 0; i < seen; i++) miss *= (library - copies - i) / (library - i);
  return 1 - Math.max(0, miss);
}
