import type { Role } from "../audit/roles";
import type { Color } from "../types";
import { COLORS } from "../types";
import { judgeHand } from "../hands/opening";

/**
 * Play advice: which land to play and which spells to cast this turn, from your hand, your mana and
 * the turn. A rules-of-thumb planner (ramp early, commander on curve, then card draw and threats,
 * use your mana, hold interaction), computed by code from the card data; it never sees opponents'
 * boards, so it can't judge when to use removal and only says to hold it.
 */

export interface AdviceCard {
  name: string;
  /** The cost you pay (front face for double-faced cards). */
  manaCost: string;
  mv: number;
  typeLine: string;
  oracleText: string;
  producedMana: string[];
  roles: Role[];
}

export interface AdviceInput {
  /** Your Nth turn (1 = first). */
  turn: number;
  hand: string[];
  /** Your permanents: tapped ones and summoning-sick creatures make no mana this turn. */
  battlefield: Array<{ name: string; tapped?: boolean; sick?: boolean }>;
  /** Commanders you can cast from the command zone, with times cast so far (for tax). */
  command: Array<{ name: string; casts?: number }>;
  landPlayed: boolean;
  /** Mana already floating, by color letter (C = colorless). */
  pool?: Record<string, number>;
  /** Restrict to these cards (e.g. what the rules engine says you can play now). */
  playable?: string[];
}

export interface Advice {
  land?: { name: string; why: string };
  casts: Array<{ name: string; why: string; fromCommand?: boolean }>;
  hold: Array<{ name: string; why: string }>;
  /** Cards you can't cast yet, and what they need. */
  waiting: Array<{ name: string; why: string }>;
  manaAvailable: number;
  manaUsed: number;
  /** Permanents to tap for the suggested plays (by name; a name repeats for each copy), keeping your most flexible mana up. */
  tap: string[];
  summary: string;
}

interface Cost {
  generic: number;
  pips: Partial<Record<Color, number>>;
  /** Hybrid pips: one of these colors each. */
  hybrid: Color[][];
}

export function parseCost(manaCost: string): Cost {
  const out: Cost = { generic: 0, pips: {}, hybrid: [] };
  for (const m of manaCost.matchAll(/\{([^}]+)\}/g)) {
    const sym = m[1]!;
    if (/^\d+$/.test(sym)) out.generic += Number(sym);
    else if ((COLORS as readonly string[]).includes(sym)) out.pips[sym as Color] = (out.pips[sym as Color] ?? 0) + 1;
    else if (sym === "C" || sym.endsWith("/P") || /^\d\//.test(sym)) out.generic += 1; // colorless, Phyrexian (pay life) and {2/W} as generic
    else if (sym.includes("/")) {
      const cs = sym.split("/").filter((x): x is Color => (COLORS as readonly string[]).includes(x));
      if (cs.length) out.hybrid.push(cs);
    }
    // X and other symbols cost nothing here.
  }
  return out;
}
const costTotal = (c: Cost) => c.generic + Object.values(c.pips).reduce((a, b) => a + (b ?? 0), 0) + c.hybrid.length;
const addCost = (a: Cost, b: Cost): Cost => {
  const pips = { ...a.pips };
  for (const [k, v] of Object.entries(b.pips)) pips[k as Color] = (pips[k as Color] ?? 0) + (v ?? 0);
  return { generic: a.generic + b.generic, pips, hybrid: [...a.hybrid, ...b.hybrid] };
};

/** A mana source: the colors it can make (empty = colorless) and how much. */
interface Source {
  colors: Color[];
  amount: number;
}

/** Can these sources pay this cost? Colored pips first (scarce sources first), then hybrid, then generic. */
export function canPay(cost: Cost, sources: Source[]): boolean {
  const units: Color[][] = sources.flatMap((s) => Array.from({ length: s.amount }, () => s.colors));
  if (units.length < costTotal(cost)) return false;
  const need: Color[][] = [];
  for (const [c, n] of Object.entries(cost.pips)) for (let i = 0; i < (n ?? 0); i++) need.push([c as Color]);
  need.push(...cost.hybrid);
  // Bipartite matching of colored needs to mana units (small: a turn's mana).
  const match = new Array<number>(units.length).fill(-1);
  const tryAssign = (i: number, seen: boolean[]): boolean => {
    for (let u = 0; u < units.length; u++) {
      if (seen[u] || !units[u]!.some((c) => need[i]!.includes(c))) continue;
      seen[u] = true;
      if (match[u] === -1 || tryAssign(match[u]!, seen)) {
        match[u] = i;
        return true;
      }
    }
    return false;
  };
  for (let i = 0; i < need.length; i++) if (!tryAssign(i, new Array<boolean>(units.length).fill(false))) return false;
  return true;
}

const isLand = (c: AdviceCard) => /\bLand\b/.test(c.typeLine.split(" // ")[0]!);
const text = (c: AdviceCard) => c.oracleText.toLowerCase();
/** Lands that always enter tapped (not "unless …", which usually can come in untapped). */
export function entersTapped(c: AdviceCard): boolean {
  const t = text(c).split("\n//\n")[0]!;
  return /enters (?:the battlefield )?tapped\./.test(t) && !/unless|you may pay|if you control|as .* enters/.test(t);
}
const isFetch = (c: AdviceCard) => isLand(c) && !c.producedMana.length && /search your library for/.test(text(c));
/** How much mana one activation makes ("Add {C}{C}" = 2). */
function manaAmount(c: AdviceCard): number {
  const m = /add ((?:\{[^}]+\})+)/.exec(text(c));
  if (!m) return 1;
  const syms = m[1]!.match(/\{[^}]+\}/g) ?? [];
  return Math.max(1, syms.length);
}
const colorsOf = (c: AdviceCard, identity: Color[]): Color[] => {
  if (/commander'?s color identity|any color/.test(text(c))) return identity.length ? identity : [...COLORS];
  return COLORS.filter((x) => c.producedMana.includes(x));
};
/** A permanent that makes mana right away when it resolves (rocks; not creatures, which are summoning sick). */
const fastRock = (c: AdviceCard) => !isLand(c) && /\bArtifact\b/.test(c.typeLine) && !/\bCreature\b/.test(c.typeLine) && c.producedMana.length > 0 && !entersTapped(c);
const isInstantSpeed = (c: AdviceCard) => /\bInstant\b/.test(c.typeLine) || /\bflash\b/.test(text(c));

type Kind = "ramp" | "commander" | "draw" | "wincon" | "threat" | "tutor" | "other" | "removal" | "wipe" | "counter" | "protection";

function kindOf(c: AdviceCard, commander: boolean): Kind {
  if (commander) return "commander";
  if (/counter target (?:spell|activated|triggered)/.test(text(c))) return "counter";
  if (c.roles.includes("wipe")) return "wipe";
  if (c.roles.includes("ramp") || (!isLand(c) && c.producedMana.length > 0)) return "ramp";
  // Permanents that remove or protect (Flickerwisp, a Honden) are deployed like threats; only spells and flash cards are held.
  const spell = /\b(?:Instant|Sorcery)\b/.test(c.typeLine) || isInstantSpeed(c);
  if (c.roles.includes("removal") && spell) return "removal";
  if (c.roles.includes("protection") && spell && !/\bCreature\b/.test(c.typeLine)) return "protection";
  if (c.roles.includes("draw")) return "draw";
  if (c.roles.includes("wincon")) return "wincon";
  if (c.roles.includes("tutor")) return "tutor";
  if (/\bCreature\b|\bPlaneswalker\b/.test(c.typeLine)) return "threat";
  return "other";
}

/** Reactive cards: better held until there's something to answer. */
const REACTIVE: Kind[] = ["removal", "wipe", "counter", "protection"];

function score(kind: Kind, mv: number, turn: number): number {
  switch (kind) {
    case "ramp":
      return turn <= 4 ? 30 - mv : turn <= 7 ? 12 : 4;
    case "commander":
      return 24;
    case "draw":
      return 14;
    case "wincon":
      return turn >= 5 ? 20 : 11;
    case "tutor":
      return 9;
    case "threat":
      return 10 + mv;
    case "other":
      return 6 + mv / 2;
    default:
      return 0;
  }
}

const WHY: Record<Kind, (c: string, turn: number) => string> = {
  ramp: (c, t) => (t <= 4 ? `Ramp early: ${c} puts you a turn ahead on mana.` : `${c} adds mana for bigger turns.`),
  commander: (c) => `Your commander, on curve: ${c} is the card the deck is built around.`,
  draw: (c) => `${c} refills your hand; card draw early keeps the land drops and plays coming.`,
  wincon: (c) => `${c} is one of the deck's ways to win.`,
  threat: (c) => `${c} develops your board and uses your mana.`,
  tutor: (c) => `${c} finds the piece you need next.`,
  other: (c) => `${c} uses mana you'd otherwise waste.`,
  removal: (c) => `Hold ${c} for a threat worth answering.`,
  wipe: (c) => `Hold ${c} until opponents' boards are worth more than yours.`,
  counter: (c) => `Keep mana up for ${c} on an opponent's turn instead.`,
  protection: (c) => `Hold ${c} for the turn you need it.`,
};

const fmtColors = (cost: Cost) =>
  Object.entries(cost.pips)
    .map(([c, n]) => `{${c}}`.repeat(n ?? 0))
    .join("") + cost.hybrid.map((h) => `{${h.join("/")}}`).join("");

export function recommendPlays(input: AdviceInput, cards: Map<string, AdviceCard>, identity: Color[] = []): Advice {
  const card = (n: string) => cards.get(n);
  const allowed = input.playable ? new Set(input.playable) : undefined;
  const ok = (n: string) => !allowed || allowed.has(n);

  // Mana this turn: untapped lands, rocks and non-sick creatures that make mana, plus the pool.
  const base: Source[] = [];
  const named: Array<Source & { name?: string }> = [];
  for (const p of input.battlefield) {
    const c = card(p.name);
    if (!c || p.tapped) continue;
    let src: Source | undefined;
    if (isLand(c)) {
      if (isFetch(c)) src = { colors: identity, amount: 1 };
      else if (c.producedMana.length) src = { colors: colorsOf(c, identity), amount: manaAmount(c) };
    } else if (c.producedMana.length && !(p.sick && /\bCreature\b/.test(c.typeLine))) src = { colors: colorsOf(c, identity), amount: manaAmount(c) };
    if (src) {
      base.push(src);
      named.push({ ...src, name: p.name });
    }
  }
  for (const [k, v] of Object.entries(input.pool ?? {}))
    if (v > 0) {
      base.push({ colors: k === "C" ? [] : [k as Color], amount: v });
      named.push({ colors: k === "C" ? [] : [k as Color], amount: v });
    }

  const hand = input.hand.map(card).filter((c): c is AdviceCard => !!c);
  const lands = hand.filter((c) => isLand(c) && ok(c.name));
  const spells: Array<{ c: AdviceCard; cost: Cost; kind: Kind; fromCommand?: boolean }> = [];
  for (const c of hand) if (!isLand(c)) spells.push({ c, cost: parseCost(c.manaCost), kind: kindOf(c, false) });
  for (const cmd of input.command) {
    const c = card(cmd.name);
    if (!c) continue;
    const cost = parseCost(c.manaCost);
    cost.generic += 2 * (cmd.casts ?? 0);
    spells.push({ c, cost, kind: kindOf(c, true), fromCommand: true });
  }
  const proactive = spells.filter((s) => !REACTIVE.includes(s.kind) && !(isInstantSpeed(s.c) && s.kind !== "ramp" && s.kind !== "draw") && ok(s.c.name));

  // Best set of spells for a given land choice: try every subset (hands are small), rocks first.
  const plan = (sources: Source[]) => {
    let best = { picks: [] as typeof proactive, value: 0, used: 0 };
    const n = Math.min(proactive.length, 12);
    for (let mask = 1; mask < 1 << n; mask++) {
      const picks = proactive.filter((_, i) => mask & (1 << i));
      // Rocks are cast first and then add their mana.
      const ordered = [...picks].sort((a, b) => Number(fastRock(b.c)) - Number(fastRock(a.c)) || costTotal(a.cost) - costTotal(b.cost));
      let avail = sources.slice();
      let total: Cost = { generic: 0, pips: {}, hybrid: [] };
      let feasible = true;
      for (const p of ordered) {
        total = addCost(total, p.cost);
        if (!canPay(total, avail)) {
          feasible = false;
          break;
        }
        if (fastRock(p.c)) avail = [...avail, { colors: colorsOf(p.c, identity), amount: manaAmount(p.c) }];
      }
      if (!feasible) continue;
      const used = costTotal(total);
      const value = picks.reduce((a, p) => a + score(p.kind, p.c.mv, input.turn), 0) + used * 1.5;
      if (value > best.value || (value === best.value && used > best.used)) best = { picks: ordered, value, used };
    }
    return best;
  };

  const sourceOf = (l: AdviceCard): Source | undefined =>
    entersTapped(l) ? undefined : isFetch(l) ? { colors: identity, amount: 1 } : l.producedMana.length ? { colors: colorsOf(l, identity), amount: 1 } : undefined;
  let landPick: AdviceCard | undefined;
  let best = plan(base);
  let landWhy = "";
  if (!input.landPlayed && lands.length) {
    // Colors the rest of the hand still needs, for breaking ties between lands.
    const wanted = new Set<Color>();
    for (const s of spells) for (const c of [...Object.keys(s.cost.pips), ...s.cost.hybrid.flat()] as Color[]) if (!base.some((b) => b.colors.includes(c))) wanted.add(c);
    let bestKey = -Infinity;
    for (const l of lands) {
      const src = sourceOf(l);
      const p = src ? plan([...base, src]) : best;
      const fixes = colorsOf(l, identity).filter((c) => wanted.has(c)).length;
      // Use mana now first; then play tapped lands on turns you don't need the mana; then fix colors.
      const key = p.value * 100 + (entersTapped(l) && p.used === best.used ? 30 : 0) + fixes * 10 + (isFetch(l) ? 1 : 0);
      if (key > bestKey) {
        bestKey = key;
        landPick = l;
        best = p;
      }
    }
    if (landPick) {
      const fixes = colorsOf(landPick, identity).filter((c) => wanted.has(c));
      landWhy = entersTapped(landPick)
        ? `${landPick.name} enters tapped, so play it on a turn you don't need all your mana.`
        : best.used > plan(base).used
          ? `${landPick.name} gives the mana for this turn's plays.`
          : fixes.length
            ? `${landPick.name} adds ${fixes.join("")}, which your hand needs.`
            : `Make your land drop: ${landPick.name}.`;
    }
  }

  // What to tap: start from every source and drop the most flexible ones while the plays stay payable.
  const tap: string[] = [];
  if (best.picks.length) {
    let pool: Array<Source & { name?: string }> = [...named];
    const landSrc = landPick && sourceOf(landPick);
    if (landPick && landSrc) pool.push({ ...landSrc, name: landPick.name });
    for (const p of best.picks) if (fastRock(p.c)) pool.push({ colors: colorsOf(p.c, identity), amount: manaAmount(p.c), name: p.c.name });
    const total = best.picks.reduce<Cost>((a, p) => addCost(a, p.cost), { generic: 0, pips: {}, hybrid: [] });
    // Floating mana is spent first, so it is never dropped.
    const order = pool.map((x, i) => i).filter((i) => pool[i]!.name).sort((a, b) => pool[b]!.colors.length - pool[a]!.colors.length || pool[b]!.amount - pool[a]!.amount);
    const dropped = new Set<number>();
    for (const i of order) {
      dropped.add(i);
      if (!canPay(total, pool.filter((_, j) => !dropped.has(j)))) dropped.delete(i);
    }
    pool = pool.filter((_, j) => !dropped.has(j));
    for (const x of pool) if (x.name) tap.push(x.name);
  }

  const manaAvailable = base.reduce((a, s) => a + s.amount, 0) + (landPick && sourceOf(landPick) ? 1 : 0);
  const casts = best.picks.map((p) => ({ name: p.c.name, why: WHY[p.kind](p.c.name, input.turn), ...(p.fromCommand ? { fromCommand: true } : {}) }));
  const chosen = new Set(best.picks.map((p) => p.c.name));
  const hold = spells
    .filter((s) => !chosen.has(s.c.name) && (REACTIVE.includes(s.kind) || (isInstantSpeed(s.c) && s.kind !== "ramp" && s.kind !== "draw")))
    .map((s) => ({ name: s.c.name, why: REACTIVE.includes(s.kind) ? WHY[s.kind](s.c.name, input.turn) : `${s.c.name} has flash or is an instant: cast it at the end of an opponent's turn if the mana is free.` }));
  // Colors you'll have from now on: every land and mana permanent you control (tapped or not) plus this turn's land.
  const haveColors = new Set<Color>(base.flatMap((s) => s.colors));
  for (const p of input.battlefield) {
    const c = card(p.name);
    if (c && (isLand(c) || c.producedMana.length)) for (const x of isFetch(c) ? identity : colorsOf(c, identity)) haveColors.add(x);
  }
  if (landPick) for (const x of isFetch(landPick) ? identity : colorsOf(landPick, identity)) haveColors.add(x);
  const waiting = spells
    .filter((s) => !chosen.has(s.c.name) && !hold.some((h) => h.name === s.c.name))
    .map((s) => {
      const colorsMissing = [...Object.keys(s.cost.pips)].filter((c) => !haveColors.has(c as Color));
      const why = colorsMissing.length
        ? `needs ${colorsMissing.map((c) => `{${c}}`).join("")} and you have no source of it yet`
        : costTotal(s.cost) > manaAvailable
          ? `costs ${costTotal(s.cost)}${fmtColors(s.cost) ? ` (${fmtColors(s.cost)})` : ""}; you have ${manaAvailable} mana`
          : "doesn't fit with the better plays this turn";
      return { name: s.c.name, why: `${s.fromCommand ? "Commander: " : ""}${why}.` };
    });

  const parts: string[] = [];
  if (landPick) parts.push(`play ${landPick.name}`);
  if (casts.length) parts.push(`cast ${casts.map((c) => c.name).join(", then ")}`);
  const summary = parts.length
    ? `${parts.join(", then ")[0]!.toUpperCase()}${parts.join(", then ").slice(1)}${manaAvailable - best.used > 0 && casts.length ? ` (${manaAvailable - best.used} mana left over)` : ""}.`
    : input.landPlayed && !hand.some((c) => !isLand(c))
      ? "Nothing to cast: pass the turn."
      : hand.length
        ? "No good play this turn: pass and keep your cards."
        : "Your hand is empty: pass the turn.";
  return { land: landPick ? { name: landPick.name, why: landWhy } : undefined, casts, hold, waiting, manaAvailable, manaUsed: best.used, tap, summary };
}

/** A plan for the first turns of an opening hand, assuming no useful draws: what you'd play each turn. */
export function planOpening(hand: string[], command: string[], cards: Map<string, AdviceCard>, identity: Color[] = [], turns = 3): Array<{ turn: number; summary: string; casts: string[] }> {
  let inHand = [...hand];
  let field: Array<{ name: string; sick?: boolean }> = [];
  let cmd = command.map((name) => ({ name, casts: 0 }));
  const out: Array<{ turn: number; summary: string; casts: string[] }> = [];
  for (let t = 1; t <= turns; t++) {
    field = field.map((p) => ({ name: p.name }));
    const a = recommendPlays({ turn: t, hand: inHand, battlefield: field, command: cmd, landPlayed: false }, cards, identity);
    out.push({ turn: t, summary: a.summary, casts: a.casts.map((c) => c.name) });
    const played = [a.land?.name, ...a.casts.map((c) => c.name)].filter((x): x is string => !!x);
    for (const n of played) {
      const i = inHand.indexOf(n);
      if (i >= 0) inHand.splice(i, 1);
      field.push({ name: n, sick: true });
    }
    cmd = cmd.filter((c) => !played.includes(c.name));
    inHand = [...inHand];
  }
  return out;
}

export interface KeepInput {
  hand: string[];
  /** The cards left in your library (names; a name repeats per copy), for the odds of drawing lands. */
  library: string[];
  /** Your commanders (in the command zone). */
  command: string[];
  /** Mulligans already taken (0 for the opening seven). The first mulligan is free in multiplayer Commander. */
  mulligans: number;
  /** Cards you'll put on the bottom if you keep this hand (London mulligan). */
  toBottom?: number;
  /** Undefined when not decided yet (then the odds are on the play, the harder case). */
  onPlay?: boolean;
}

export interface KeepAdvice {
  keep: boolean;
  /** Borderline: reasonable players would differ. */
  close: boolean;
  /** "Keep", "Mulligan", or either with "(close call)". */
  headline: string;
  /** The rationale, strongest points first: good (+), bad (−) or neutral facts. */
  reasons: Array<{ tone: "good" | "bad" | "info"; text: string }>;
  /** Turns 1–3 if you keep and draw nothing useful. */
  plan: Array<{ turn: number; summary: string; casts: string[] }>;
}

/** P(at least k successes in n draws without replacement from a population with `good` successes in `pop`). */
export function atLeast(k: number, n: number, good: number, pop: number): number {
  if (k <= 0) return 1;
  if (n <= 0 || good <= 0 || pop <= 0) return 0;
  const lnC = (a: number, b: number) => {
    if (b < 0 || b > a) return -Infinity;
    let r = 0;
    for (let i = 1; i <= b; i++) r += Math.log(a - b + i) - Math.log(i);
    return r;
  };
  let miss = 0;
  for (let i = 0; i < k; i++) miss += Math.exp(lnC(good, i) + lnC(pop - good, n - i) - lnC(pop, n));
  return Math.max(0, Math.min(1, 1 - miss));
}

const pct = (x: number) => `${Math.round(x * 100)}%`;

/** Keep or mulligan this hand, and why: lands, colors, early plays, the commander, the odds of land drops and what a mulligan costs. */
export function adviseKeep(input: KeepInput, cards: Map<string, AdviceCard>, identity: Color[] = []): KeepAdvice {
  const hand = input.hand.map((n) => cards.get(n)).filter((c): c is AdviceCard => !!c);
  const keepSize = input.hand.length - (input.toBottom ?? 0);
  const lands = hand.filter(isLand);
  const spells = hand.filter((c) => !isLand(c));
  const producers = spells.filter((c) => c.producedMana.length > 0 || c.roles.includes("ramp"));
  const cheapRamp = producers.filter((c) => c.mv <= 2);
  const roles = (c: AdviceCard) => c.roles;
  const base = judgeHand(
    hand.map((c) => ({ name: c.name, qty: 1, land: isLand(c), mv: c.mv, roles: roles(c), colors: colorsOf(c, identity) })),
    keepSize,
  );
  const reasons: KeepAdvice["reasons"] = [];

  // Lands.
  const n = lands.length;
  const landTone = n >= 3 && n <= 4 ? "good" : n === 2 && cheapRamp.length ? "info" : "bad";
  reasons.push({
    tone: landTone,
    text:
      n === 0
        ? "No lands: you can't cast anything unless you draw them."
        : n === 1
          ? `Only 1 land (${lands[0]!.name}).`
          : n >= 6
            ? `${n} lands and ${spells.length} spell${spells.length === 1 ? "" : "s"}: likely to flood.`
            : `${n} lands${n === 2 ? (cheapRamp.length ? `, plus ${cheapRamp.map((c) => c.name).join(" and ")} for mana` : ", and no cheap ramp") : n === 5 ? ": a little land-heavy" : ": a good mana base to start"}.`,
  });

  // Odds of the land drops from the library.
  const lib = input.library.map((x) => cards.get(x));
  const libLands = lib.filter((c) => c && isLand(c)).length;
  const onPlay = input.onPlay ?? true;
  const draws3 = onPlay ? 2 : 3;
  if (input.library.length && n >= 1 && n <= 4) {
    const need3 = Math.max(0, 3 - n - cheapRamp.length);
    const p3 = atLeast(Math.max(0, 3 - n), draws3, libLands, input.library.length);
    const p4 = atLeast(Math.max(0, 4 - n), draws3 + 1, libLands, input.library.length);
    const parts = [] as string[];
    if (n < 3) parts.push(`${pct(p3)} to have a 3rd land by turn 3`);
    parts.push(`${pct(p4)} to have ${n < 4 ? "a 4th" : "a 5th"} land by turn 4`);
    if (n >= 4) parts[0] = `${pct(atLeast(5 - n, draws3 + 1, libLands, input.library.length))} to have a 5th land by turn 4`;
    reasons.push({
      tone: n < 3 ? (p3 >= 0.75 || need3 === 0 ? "info" : "bad") : "info",
      text: `${parts.join("; ")} (${libLands} lands in ${input.library.length} cards left, ${onPlay ? "on the play" : "on the draw"}).`,
    });
  }

  // Colors: what the spells need against what the hand makes.
  // Lands' colors, then mana from ramp you can cast with them (Rampant Growth needs a green source first).
  const have = new Set<Color>();
  for (const c of lands) for (const x of isFetch(c) ? identity : colorsOf(c, identity)) have.add(x);
  let pending = [...producers];
  for (let grew = true; grew; ) {
    grew = false;
    for (const c of pending) {
      const cost = parseCost(c.manaCost);
      const payable = (Object.keys(cost.pips) as Color[]).every((x) => have.has(x)) && cost.hybrid.every((h) => h.some((x) => have.has(x as Color)));
      if (!payable) continue;
      for (const x of colorsOf(c, identity)) have.add(x);
      pending = pending.filter((p) => p !== c);
      grew = true;
    }
  }
  const missing = new Map<Color, string[]>();
  for (const c of [...spells, ...input.command.map((x) => cards.get(x)).filter((c): c is AdviceCard => !!c)]) {
    const cost = parseCost(c.manaCost);
    for (const col of Object.keys(cost.pips) as Color[]) if (!have.has(col)) missing.set(col, [...(missing.get(col) ?? []), c.name]);
  }
  if (missing.size && n > 0) {
    const stuck = new Set([...missing.values()].flat());
    reasons.push({
      tone: stuck.size >= Math.max(2, spells.length / 2) ? "bad" : "info",
      text: `No source of ${[...missing.keys()].map((c) => `{${c}}`).join("")} yet: ${[...stuck].slice(0, 3).join(", ")}${stuck.size > 3 ? ` and ${stuck.size - 3} more` : ""} wait${stuck.size === 1 ? "s" : ""} on drawing one.`,
    });
  } else if (n > 0 && spells.length) reasons.push({ tone: "good", text: "Your lands make every color your spells need." });

  // Early plays and the commander, if you keep and draw nothing.
  const plan = planOpening(input.hand, input.command, cards, identity, 3);
  const early = spells.filter((c) => c.mv <= 3 && !/\b(?:Instant)\b/.test(c.typeLine)).length;
  const castT3 = plan.flatMap((p) => p.casts);
  if (castT3.length) reasons.push({ tone: "good", text: `Plays by turn 3 without help: ${castT3.join(", ")}.` });
  else if (spells.length) reasons.push({ tone: "bad", text: `Nothing to cast in the first three turns without drawing${early ? " more mana" : " cheaper spells"}.` });
  const draw = spells.filter((c) => c.roles.includes("draw")).length;
  if (draw) reasons.push({ tone: "good", text: `${draw === 1 ? "A card draw spell" : `${draw} card draw spells`} to find what's missing.` });
  for (const cmd of input.command) {
    const c = cards.get(cmd);
    if (!c) continue;
    const cast = castT3.includes(cmd);
    reasons.push({
      tone: cast ? "good" : "info",
      text: cast ? `${cmd} comes down by turn 3.` : `${cmd} needs ${c.mv} mana; this hand ${n + cheapRamp.length >= c.mv ? "has the mana for it once the lands are down" : `gets to ${Math.min(c.mv - 1, n + cheapRamp.length)} on its own`}.`,
    });
  }

  // Verdict, adjusted for the colors and the price of a mulligan.
  let keep = base.keep;
  let close = false;
  const colorBad = reasons.some((r) => r.tone === "bad" && r.text.startsWith("No source"));
  if (keep && colorBad && keepSize >= 7) close = true;
  if (keep && n === 2 && keepSize >= 7) close = true;
  if (!keep && n === 2 && input.mulligans >= 1 && atLeast(1, draws3, libLands, input.library.length || 1) >= 0.7) close = true;
  if (!keep && n >= 6 && input.mulligans >= 1) close = true;
  // A free mulligan tips close calls toward shuffling; after that, a smaller hand tips them toward keeping.
  if (close) keep = input.mulligans === 0 ? keep && !colorBad : true;
  reasons.push({
    tone: "info",
    text:
      input.mulligans === 0
        ? keep && !close
          ? "Your first mulligan is free (you draw seven again), but this hand doesn't need it."
          : "Your first mulligan is free (you draw seven again), so a shaky hand is worth sending back."
        : `Another mulligan leaves you ${keepSize - 1} card${keepSize - 1 === 1 ? "" : "s"}${keepSize - 1 <= 5 ? ", a big cost in Commander" : ""}.`,
  });

  // The points behind the verdict first, then the ones against it, then the facts.
  const rank = (t: "good" | "bad" | "info") => (t === "info" ? 2 : (t === "good") === keep ? 0 : 1);
  const sorted = [...reasons].sort((a, b) => rank(a.tone) - rank(b.tone));
  return { keep, close, headline: `${keep ? "Keep" : "Mulligan"}${close ? " (close call)" : ""}`, reasons: sorted, plan };
}
