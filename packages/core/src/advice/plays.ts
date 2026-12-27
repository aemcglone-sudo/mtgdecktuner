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
  /** Lands played this turn and the most you may play (from the rules engine); otherwise landPlayed and your extra-land permanents decide. */
  landsPlayed?: number;
  maxLandPlays?: number;
  /** The top card of your library when an effect lets you play it (Muad'Dib with delirium, Future Sight). */
  top?: string;
  /** Exiled cards you may play now (Rocco, Street Chef; Light Up the Stage; Prosper): played like cards in hand, before they expire. */
  exile?: string[];
  /** Cards in your graveyard you may cast with retrace (their own, or Six's): each costs its mana plus a land card discarded from hand. */
  graveyard?: string[];
}

export interface Advice {
  /** The first land to play (same as lands[0]). */
  land?: { name: string; why: string; fromTop?: boolean; fromExile?: boolean; afterCasts?: boolean; afterCast?: string };
  /**
   * Every land to play this turn, in order. afterCasts: once the spells that grant extra land plays are out.
   * afterCast: right after casting that spell (a landfall card cast first so the land triggers it).
   */
  lands: Array<{ name: string; why: string; fromTop?: boolean; fromExile?: boolean; afterCasts?: boolean; afterCast?: string }>;
  casts: Array<{ name: string; why: string; x?: number; fromCommand?: boolean; fromTop?: boolean; fromExile?: boolean; fromGrave?: boolean; discard?: string }>;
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
  /** How many {X} the cost has (Astral Cornucopia: 3). */
  x?: number;
}

/** The smallest X worth casting an X spell for: at X=0 or 1 most do little (no counters, one damage, one mana). */
export const MIN_X = 2;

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
    else if (sym === "X") out.x = (out.x ?? 0) + 1;
    // Other symbols cost nothing here.
  }
  return out;
}
const costTotal = (c: Cost) => c.generic + Object.values(c.pips).reduce((a, b) => a + (b ?? 0), 0) + c.hybrid.length;
const addCost = (a: Cost, b: Cost): Cost => {
  const pips = { ...a.pips };
  for (const [k, v] of Object.entries(b.pips)) pips[k as Color] = (pips[k as Color] ?? 0) + (v ?? 0);
  return { generic: a.generic + b.generic, pips, hybrid: [...a.hybrid, ...b.hybrid], ...(a.x || b.x ? { x: (a.x ?? 0) + (b.x ?? 0) } : {}) };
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
/** A one-shot mana spell (Dark Ritual, Cabal Ritual): its mana is gone at the end of the step, so it's only worth casting
 * when it pays for something else this turn. */
export const isRitual = (c: AdviceCard) => !isLand(c) && /\b(Instant|Sorcery)\b/.test(c.typeLine.split(" // ")[0]!) && c.producedMana.length > 0 && /\badd \{/.test(text(c));
/** What casting a ritual costs you on its own: the card. */
const RITUAL_SCORE = -2;
/** A card in exile is now or never (a hand card keeps for later turns), so it beats even early ramp from hand. */
const EXILE_BONUS = 20;
const WORDS: Record<string, number> = { an: 1, one: 1, two: 2, three: 3 };
/** Extra land plays a card gives you (Azusa: 2, Exploration: 1). */
export function extraLandPlays(c: AdviceCard | undefined): number {
  const m = c && text(c).match(/play (an|one|two|three) additional lands?/);
  return m ? WORDS[m[1]!]! : 0;
}
/** A landfall trigger: "Landfall" or "whenever a land you control enters". */
export const isLandfall = (c: AdviceCard | undefined) => !!c && /landfall|whenever a land (?:you control )?enters/.test(text(c));
const ordinal = (n: number) => (n === 2 ? "2nd" : n === 3 ? "3rd" : `${n}th`);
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

/** Why a card in hand can't be played right now, in a few words (undefined when nothing obvious stops it). */
export function castBlocker(
  c: AdviceCard,
  ready: Array<{ colors: Color[]; amount: number }>,
  o: { myTurn: boolean; main: boolean; stackEmpty: boolean; landsLeft: number },
): string | undefined {
  const sorcerySpeed = !/\bInstant\b/.test(c.typeLine) && !/\bflash\b/i.test(c.oracleText);
  if (isLand(c)) {
    if (!o.myTurn) return "Your turn only";
    if (o.landsLeft <= 0) return "Land drop used";
    if (!o.main || !o.stackEmpty) return "Main phase only";
    return undefined;
  }
  const cost = parseCost(c.manaCost);
  if (!canPay(cost, ready)) {
    const have = ready.reduce((n, s) => n + s.amount, 0);
    const short = costTotal(cost) - have;
    if (short > 0) return `Needs ${short} more mana`;
    const missing = [...Object.keys(cost.pips), ...cost.hybrid.flat()].filter((k) => !ready.some((s) => s.colors.includes(k as Color)));
    return missing.length ? `Needs ${[...new Set(missing)].map((k) => `{${k}}`).join("")}` : "Needs other colors";
  }
  // X spells: castable at X=0 isn't worth it; say what X of MIN_X costs.
  if (cost.x) {
    const atMin = { ...cost, generic: cost.generic + MIN_X * cost.x };
    if (!canPay(atMin, ready)) {
      const short = costTotal(atMin) - ready.reduce((n, s) => n + s.amount, 0);
      return `X=${MIN_X} needs ${Math.max(1, short)} more`;
    }
  }
  if (sorcerySpeed && !o.myTurn) return "Your turn only";
  if (sorcerySpeed && (!o.main || !o.stackEmpty)) return "Main phase only";
  return undefined;
}

/** Six: during your turn, nonland permanent cards in your graveyard have retrace. Also any card with retrace itself. */
export function retraceCards(graveyard: string[], battlefield: string[], cards: Map<string, AdviceCard>, yourTurn: boolean): string[] {
  const six = yourTurn && battlefield.some((n) => /nonland permanent cards in your graveyard have retrace/i.test(cards.get(n)?.oracleText ?? ""));
  return graveyard.filter((n) => {
    const c = cards.get(n);
    if (!c || isLand(c)) return false;
    if (/\bretrace\b/i.test(c.oracleText)) return true;
    return six && /\b(Artifact|Creature|Enchantment|Planeswalker|Battle)\b/.test(c.typeLine.split(" // ")[0]!);
  });
}

/** Does this deck turn spare lands into spells (retrace cards, or Six)? */
export function usesRetrace(deck: string[], cards: Map<string, AdviceCard>): boolean {
  return deck.some((n) => /\bretrace\b/i.test(cards.get(n)?.oracleText ?? ""));
}

/**
 * Lands to discard for retrace, best first: an extra basic you have plenty of, a land that enters tapped, and never your
 * only source of a color the spells need.
 */
export function retraceDiscards(handLands: AdviceCard[], battlefield: string[], spells: Array<{ cost: Cost }>, cards: Map<string, AdviceCard>, identity: Color[]): string[] {
  const need = new Set<Color>(spells.flatMap((s) => [...(Object.keys(s.cost.pips) as Color[]), ...s.cost.hybrid.flat()]));
  const have = new Map<Color, number>();
  for (const n of battlefield) {
    const c = cards.get(n);
    if (c && (isLand(c) || c.producedMana.length)) for (const x of colorsOf(c, identity)) have.set(x, (have.get(x) ?? 0) + 1);
  }
  const keepScore = (l: AdviceCard) => {
    const cs = colorsOf(l, identity);
    let k = 0;
    for (const x of cs) if (need.has(x) && !(have.get(x) ?? 0)) k += 10; // the only source of a color you need
    if (!/\bBasic\b/.test(l.typeLine)) k += 2; // duals and utility lands are worth more
    if (entersTapped(l)) k -= 1;
    k -= Math.min(3, cs.reduce((n, x) => n + (have.get(x) ?? 0), 0) / 3);
    return k;
  };
  return [...handLands].sort((a, b) => keepScore(a) - keepScore(b)).map((l) => l.name);
}

/** One permanent that makes mana: its colors, how much per tap, and whether it can tap now. */
export interface ManaSource {
  name: string;
  colors: Color[];
  amount: number;
  /** Untapped and not a summoning-sick creature. */
  ready: boolean;
  tapped: boolean;
  /** A creature that came in this turn (can't tap for mana yet). */
  sick: boolean;
}

/** Every mana maker you control (lands, rocks, dorks), tapped or not, in battlefield order. */
export function manaSources(battlefield: AdviceInput["battlefield"], cards: Map<string, AdviceCard>, identity: Color[] = []): ManaSource[] {
  const out: ManaSource[] = [];
  for (const p of battlefield) {
    const c = cards.get(p.name);
    if (!c) continue;
    let src: Source | undefined;
    let sick = false;
    if (isLand(c)) {
      if (isFetch(c)) src = { colors: identity, amount: 1 };
      else if (c.producedMana.length) src = { colors: colorsOf(c, identity), amount: manaAmount(c) };
    } else if (c.producedMana.length) {
      src = { colors: colorsOf(c, identity), amount: manaAmount(c) };
      sick = !!p.sick && /\bCreature\b/.test(c.typeLine);
    }
    if (src) out.push({ name: p.name, ...src, tapped: !!p.tapped, sick, ready: !p.tapped && !sick });
  }
  return out;
}

export function recommendPlays(input: AdviceInput, cards: Map<string, AdviceCard>, identity: Color[] = []): Advice {
  const card = (n: string) => cards.get(n);
  const allowed = input.playable ? new Set(input.playable) : undefined;
  const ok = (n: string) => !allowed || allowed.has(n);

  // Mana this turn: untapped lands, rocks and non-sick creatures that make mana, plus the pool.
  const named: Array<Source & { name?: string }> = manaSources(input.battlefield, cards, identity).filter((x) => x.ready);
  const base: Source[] = named.map(({ colors, amount }) => ({ colors, amount }));
  for (const [k, v] of Object.entries(input.pool ?? {}))
    if (v > 0) {
      base.push({ colors: k === "C" ? [] : [k as Color], amount: v });
      named.push({ colors: k === "C" ? [] : [k as Color], amount: v });
    }

  const fromTop = (n: string) => !!input.top && n === input.top && !input.hand.includes(n);
  // Exiled cards you may play: they count as cards you hold, but they expire, so they go first.
  // A name in both hand and exile (a basic land) means two copies: the exiled one is played first.
  const exiled = (input.exile ?? []).filter((n) => n !== input.top);
  const fromExile = (n: string) => exiled.includes(n);
  const hand = [...input.hand, ...(input.top ? [input.top] : []), ...exiled].map(card).filter((c): c is AdviceCard => !!c);
  const lands = hand.filter((c) => isLand(c) && ok(c.name));
  const spells: Array<{ c: AdviceCard; cost: Cost; kind: Kind; fromCommand?: boolean; fromGrave?: boolean }> = [];
  for (const c of hand) if (!isLand(c)) spells.push({ c, cost: parseCost(c.manaCost), kind: kindOf(c, false) });
  // Retrace: each graveyard cast also discards a land card from your hand.
  for (const n of input.graveyard ?? []) {
    const c = card(n);
    if (c && !isLand(c)) spells.push({ c, cost: parseCost(c.manaCost), kind: kindOf(c, false), fromGrave: true });
  }
  for (const cmd of input.command) {
    const c = card(cmd.name);
    if (!c) continue;
    const cost = parseCost(c.manaCost);
    cost.generic += 2 * (cmd.casts ?? 0);
    spells.push({ c, cost, kind: kindOf(c, true), fromCommand: true });
  }
  const proactive = spells.filter((s) => !REACTIVE.includes(s.kind) && !(isInstantSpeed(s.c) && s.kind !== "ramp" && s.kind !== "draw") && ok(s.c.name));

  // Retrace fuel: land cards in hand you won't play this turn (your land drop comes first).
  const handLands = input.hand.map(card).filter((c): c is AdviceCard => !!c && isLand(c));
  const dropsNow = Math.max(0, (input.maxLandPlays ?? 1 + input.battlefield.reduce((n, p) => n + extraLandPlays(card(p.name)), 0)) - (input.landsPlayed ?? (input.landPlayed ? 1 : 0)));
  const topLand =
    (input.top && !input.hand.includes(input.top) && isLand(card(input.top) ?? ({ typeLine: "" } as AdviceCard)) ? 1 : 0) +
    exiled.filter((n) => isLand(card(n) ?? ({ typeLine: "" } as AdviceCard))).length;
  const fuel = Math.max(0, handLands.length - Math.max(0, dropsNow - topLand));
  // Best set of spells for a given land choice: try every subset (hands are small), rocks first.
  const plan = (sources: Source[]) => {
    let best = { picks: [] as typeof proactive, value: 0, used: 0, x: 0 };
    const n = Math.min(proactive.length, 12);
    for (let mask = 1; mask < 1 << n; mask++) {
      const picks = proactive.filter((_, i) => mask & (1 << i));
      if (picks.filter((p) => p.fromGrave).length > fuel) continue;
      // Rocks are cast first and then add their mana.
      // Rituals only on top of something else: on their own they waste a card.
      if (picks.every((p) => isRitual(p.c))) continue;
      // …and only when its mana is needed for a spell that isn't ramp: a card spent to get a Signet out a turn early is a bad trade.
      if (picks.some((p) => isRitual(p.c))) {
        const payoff = picks.filter((p) => !isRitual(p.c) && p.kind !== "ramp");
        if (!payoff.length) continue;
        if (!payoff.some((p) => p.cost.x) && canPay(payoff.reduce((t, p) => addCost(t, p.cost), { generic: 0, pips: {}, hybrid: [] } as Cost), sources)) continue;
      }
      const first = (c: AdviceCard) => Number(fastRock(c) || isRitual(c));
      const ordered = [...picks].sort((a, b) => first(b.c) - first(a.c) || costTotal(a.cost) - costTotal(b.cost));
      let avail = sources.slice();
      let total: Cost = { generic: 0, pips: {}, hybrid: [] };
      let feasible = true;
      for (const p of ordered) {
        total = addCost(total, p.cost);
        if (!canPay(total, avail)) {
          feasible = false;
          break;
        }
        if ((fastRock(p.c) || isRitual(p.c)) && !p.cost.x) avail = [...avail, { colors: colorsOf(p.c, identity), amount: manaAmount(p.c) }];
      }
      if (!feasible) continue;
      // An X spell takes the mana left over (one per plan), and only when X reaches MIN_X.
      const xs = picks.filter((p) => p.cost.x);
      if (xs.length > 1) continue;
      let xVal = 0;
      if (xs.length) {
        const per = xs[0]!.cost.x!;
        xVal = Math.floor((avail.reduce((n, s) => n + s.amount, 0) - costTotal(total)) / per);
        while (xVal >= MIN_X && !canPay({ ...total, generic: total.generic + xVal * per }, avail)) xVal--;
        if (xVal < MIN_X) continue;
        total = { ...total, generic: total.generic + xVal * per };
      }
      // Mana spent on rituals comes straight back, so it doesn't count as using your mana.
      const used = costTotal(total) - picks.filter((p) => isRitual(p.c)).reduce((n, p) => n + costTotal(p.cost), 0);
      // A graveyard cast also spends a land card, so a hand card of the same worth goes first.
      const value =
        picks.reduce((a, p) => a + (isRitual(p.c) ? RITUAL_SCORE : score(p.kind, p.c.mv + (p.cost.x ? xVal * p.cost.x : 0), input.turn)) - (p.fromGrave ? 0.5 : 0) + (fromExile(p.c.name) && !isRitual(p.c) ? EXILE_BONUS : 0), 0) + used * 1.5;
      if (value > best.value || (value === best.value && used > best.used)) best = { picks: ordered, value, used, x: xVal };
    }
    return best;
  };

  const sourceOf = (l: AdviceCard): Source | undefined =>
    entersTapped(l) ? undefined : isFetch(l) ? { colors: identity, amount: 1 } : l.producedMana.length ? { colors: colorsOf(l, identity), amount: 1 } : undefined;
  // Land drops left this turn: the input's count, or 1 plus extra-land effects you control (Azusa, Exploration).
  const maxLands = input.maxLandPlays ?? 1 + input.battlefield.reduce((n, p) => n + extraLandPlays(card(p.name)), 0);
  const played = input.landsPlayed ?? (input.landPlayed ? 1 : 0);
  let drops = Math.max(0, maxLands - played);
  const extraFrom = input.battlefield.map((p) => card(p.name)).filter((c): c is AdviceCard => !!c && extraLandPlays(c) > 0).map((c) => c.name);
  // Landfall: what each land you play will trigger.
  const landfallOn = (names: string[]) => names.filter((n) => isLandfall(card(n)));
  const fieldLandfall = landfallOn(input.battlefield.map((p) => p.name));

  // Lands before casting: each chosen for the plays it enables, then tapped lands on turns you don't need the mana, then colors.
  const landPicks: Array<{ c: AdviceCard; why: string }> = [];
  let best = plan(base);
  let avail = [...base];
  const left = [...lands];
  const wanted = new Set<Color>();
  for (const s of spells) for (const c of [...Object.keys(s.cost.pips), ...s.cost.hybrid.flat()] as Color[]) if (!base.some((b) => b.colors.includes(c))) wanted.add(c);
  while (drops > 0 && left.length) {
    let pick: AdviceCard | undefined;
    let pickPlan = best;
    let bestKey = -Infinity;
    for (const l of left) {
      const src = sourceOf(l);
      const p = src ? plan([...avail, src]) : best;
      const fixes = colorsOf(l, identity).filter((c) => wanted.has(c)).length;
      // A land in exile goes before one from hand: the one in hand keeps, the exiled one expires.
      const key = p.value * 100 + (fromExile(l.name) ? 50 : 0) + (entersTapped(l) && p.used === best.used ? 30 : 0) + fixes * 10 + (isFetch(l) ? 1 : 0);
      if (key > bestKey) {
        bestKey = key;
        pick = l;
        pickPlan = p;
      }
    }
    if (!pick) break;
    const fixes = colorsOf(pick, identity).filter((c) => wanted.has(c));
    const extra = played + landPicks.length > 0 ? `Your ${ordinal(played + landPicks.length + 1)} land this turn (${extraFrom.join(", ") || "extra land plays"}). ` : "";
    const why =
      extra +
      (fromExile(pick.name)
        ? `Play ${pick.name} from exile: you can only play it for a limited time${handLands.length ? ", and the land in your hand keeps" : ""}.`
        : entersTapped(pick)
        ? `${pick.name} enters tapped, so play it on a turn you don't need all your mana.`
        : pickPlan.used > best.used
          ? `${pick.name} gives the mana for this turn's plays.`
          : fixes.length
            ? `${pick.name} adds ${fixes.join("")}, which your hand needs.`
            : `Make your land drop: ${pick.name}.`) +
      (fieldLandfall.length ? ` Landfall: triggers ${fieldLandfall.join(", ")}.` : "");
    landPicks.push({ c: pick, why });
    for (const x of colorsOf(pick, identity)) wanted.delete(x);
    const src = sourceOf(pick);
    if (src) avail = [...avail, src];
    best = pickPlan;
    left.splice(left.indexOf(pick), 1);
    drops--;
  }
  const landPick = landPicks[0]?.c;

  // Landfall cards you're casting this turn: if the mana you already have pays for them, cast them first and play the
  // land after, so it triggers them (Sabotender pings each opponent, a landfall creature grows…).
  let landfallFirst: string | undefined;
  if (landPicks.length) {
    const lf = best.picks.filter((p) => isLandfall(p.c));
    if (lf.length) {
      const cost = lf.reduce<Cost>((a, p) => addCost(a, p.cost), { generic: 0, pips: {}, hybrid: [] });
      if (canPay(cost, base)) {
        best = { ...best, picks: [...lf, ...best.picks.filter((p) => !lf.includes(p))] };
        landfallFirst = lf.at(-1)!.c.name;
        const names = lf.map((p) => p.c.name).join(" and ");
        for (const lp of landPicks) lp.why = `Cast ${names} first, then play ${lp.c.name}: its landfall triggers on this land. ${lp.why}`;
      }
    }
  }

  // Spells cast this turn that give more land plays (Azusa, Explore): play the extra lands after them.
  const castExtra = best.picks.filter((p) => extraLandPlays(p.c) > 0);
  drops += castExtra.reduce((n, p) => n + extraLandPlays(p.c), 0);
  const afterLands: Array<{ c: AdviceCard; why: string }> = [];
  // Lands the rules engine won't let you play yet count here: casting the spell is what allows them.
  if (castExtra.length) for (const l of hand.filter(isLand)) if (!left.includes(l) && !landPicks.some((p) => p.c === l)) left.push(l);
  const castLandfall = landfallOn(best.picks.map((p) => p.c.name));
  while (castExtra.length && drops > 0 && left.length) {
    const l = left.sort((x, y) => Number(entersTapped(x)) - Number(entersTapped(y)))[0]!;
    const trig = [...fieldLandfall, ...castLandfall];
    afterLands.push({ c: l, why: `${castExtra.map((p) => p.c.name).join(", ")} lets you play more lands this turn: play ${l.name} too.${trig.length ? ` Landfall: triggers ${trig.join(", ")}.` : ""}` });
    left.shift();
    drops--;
  }

  // What to tap: start from every source and drop the most flexible ones while the plays stay payable.
  const tap: string[] = [];
  if (best.picks.length) {
    let pool: Array<Source & { name?: string }> = [...named];
    for (const { c } of landPicks) {
      const src = sourceOf(c);
      if (src) pool.push({ ...src, name: c.name });
    }
    for (const p of best.picks) if (fastRock(p.c)) pool.push({ colors: colorsOf(p.c, identity), amount: manaAmount(p.c), name: p.c.name });
    const sum = best.picks.reduce<Cost>((a, p) => addCost(a, p.cost), { generic: 0, pips: {}, hybrid: [] });
    const total = { ...sum, generic: sum.generic + best.x * (sum.x ?? 0) };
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

  const manaAvailable = avail.reduce((a, s) => a + s.amount, 0);
  // Lands to discard for retrace: the ones you need least, never the land you're playing this turn.
  const spareLands = [...handLands];
  for (const { c } of [...landPicks, ...afterLands]) {
    const i = spareLands.indexOf(c);
    if (i >= 0 && !fromTop(c.name) && !fromExile(c.name)) spareLands.splice(i, 1);
  }
  const spare = retraceDiscards(spareLands, input.battlefield.map((p) => p.name), best.picks, cards, identity);
  let k = 0;
  const casts = best.picks.map((p): Advice["casts"][number] => {
    if (p.fromGrave) {
      const discard = spare[k++];
      return { name: p.c.name, why: `Cast ${p.c.name} from your graveyard with retrace: pay its mana and discard ${discard ?? "a land card"}.`, fromGrave: true, ...(discard ? { discard } : {}) };
    }
    const xNote = p.cost.x ? ` Cast it with X=${best.x} (${best.x * p.cost.x} mana for the X).` : "";
    const why = isRitual(p.c)
      ? `${p.c.name}'s mana pays for ${best.picks.filter((q) => !isRitual(q.c)).map((q) => q.c.name).join(" and ")} this turn: cast it right before them (the mana is gone at the end of the step).`
      : WHY[p.kind](p.c.name, input.turn);
    const exileNote = !p.fromCommand && fromExile(p.c.name) ? " It's in exile and won't stay playable for long, so use it now." : "";
    return { name: p.c.name, why: why + xNote + exileNote, ...(p.c.manaCost.includes("{X}") ? { x: best.x } : {}), ...(p.fromCommand ? { fromCommand: true } : {}), ...(!p.fromCommand && fromTop(p.c.name) ? { fromTop: true } : {}), ...(!p.fromCommand && fromExile(p.c.name) ? { fromExile: true } : {}) };
  });
  const chosen = new Set(best.picks.map((p) => p.c.name));
  const hold = spells
    .filter((s) => !s.fromGrave && !chosen.has(s.c.name) && (REACTIVE.includes(s.kind) || (isInstantSpeed(s.c) && s.kind !== "ramp" && s.kind !== "draw")))
    .map((s) => ({ name: s.c.name, why: REACTIVE.includes(s.kind) ? WHY[s.kind](s.c.name, input.turn) : `${s.c.name} has flash or is an instant: cast it at the end of an opponent's turn if the mana is free.` }));
  // Colors you'll have from now on: every land and mana permanent you control (tapped or not) plus this turn's land.
  const haveColors = new Set<Color>(base.flatMap((s) => s.colors));
  for (const p of input.battlefield) {
    const c = card(p.name);
    if (c && (isLand(c) || c.producedMana.length)) for (const x of isFetch(c) ? identity : colorsOf(c, identity)) haveColors.add(x);
  }
  for (const { c } of [...landPicks, ...afterLands]) for (const x of isFetch(c) ? identity : colorsOf(c, identity)) haveColors.add(x);
  const waiting = spells
    .filter((s) => !s.fromGrave && !chosen.has(s.c.name) && !hold.some((h) => h.name === s.c.name))
    .map((s) => {
      const colorsMissing = [...Object.keys(s.cost.pips)].filter((c) => !haveColors.has(c as Color));
      const xMin = s.cost.x ? costTotal(s.cost) + MIN_X * s.cost.x : 0;
      const why = isRitual(s.c) && !colorsMissing.length
        ? "only makes mana for this step: keep it for a turn when it lets you cast something you otherwise couldn't"
        : colorsMissing.length
        ? `needs ${colorsMissing.map((c) => `{${c}}`).join("")} and you have no source of it yet`
        : xMin && xMin > manaAvailable
          ? `has X in its cost: worth casting at X=${MIN_X} or more, which takes ${xMin} mana; you have ${manaAvailable}`
          : costTotal(s.cost) > manaAvailable
          ? `costs ${costTotal(s.cost)}${fmtColors(s.cost) ? ` (${fmtColors(s.cost)})` : ""}; you have ${manaAvailable} mana`
          : "doesn't fit with the better plays this turn";
      return { name: s.c.name, why: `${s.fromCommand ? "Commander: " : ""}${why}.` };
    });

  const parts: string[] = [];
  const TOP = " from the top of your library";
  const EXILE = " from exile";
  const landNames = (ls: Array<{ c: AdviceCard }>) => ls.map(({ c }) => `${c.name}${fromTop(c.name) ? TOP : fromExile(c.name) ? EXILE : ""}`).join(" and ");
  const castText = (cs: typeof casts) => `cast ${cs.map((c) => `${c.name}${c.x !== undefined ? ` (X=${c.x})` : ""}${c.fromTop ? TOP : c.fromExile ? EXILE : c.fromGrave ? ` from your graveyard (discard ${c.discard ?? "a land"})` : ""}`).join(", then ")}`;
  if (landfallFirst && landPicks.length) {
    const k = casts.findIndex((c) => c.name === landfallFirst) + 1;
    parts.push(castText(casts.slice(0, k)));
    parts.push(`play ${landNames(landPicks)} (landfall)`);
    if (casts.length > k) parts.push(castText(casts.slice(k)));
  } else {
    if (landPicks.length) parts.push(`play ${landNames(landPicks)}`);
    if (casts.length) parts.push(castText(casts));
  }
  if (afterLands.length) parts.push(`play ${landNames(afterLands)} (extra land${afterLands.length > 1 ? "s" : ""} from ${castExtra.map((p) => p.c.name).join(", ")})`);
  const summary = parts.length
    ? `${parts.join(", then ")[0]!.toUpperCase()}${parts.join(", then ").slice(1)}${manaAvailable - best.used > 0 && casts.length ? ` (${manaAvailable - best.used} mana left over)` : ""}.`
    : drops === 0 && !hand.some((c) => !isLand(c))
      ? "Nothing to cast: pass the turn."
      : hand.length
        ? "No good play this turn: pass and keep your cards."
        : "Your hand is empty: pass the turn.";
  const asLand = ({ c, why }: { c: AdviceCard; why: string }, after?: boolean) => ({ name: c.name, why, ...(fromTop(c.name) ? { fromTop: true } : {}), ...(fromExile(c.name) ? { fromExile: true } : {}), ...(after ? { afterCasts: true } : {}), ...(!after && landfallFirst ? { afterCast: landfallFirst } : {}) });
  const allLands = [...landPicks.map((l) => asLand(l)), ...afterLands.map((l) => asLand(l, true))];
  return { land: allLands[0], lands: allLands, casts, hold, waiting, manaAvailable, manaUsed: best.used, tap, summary };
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
    const played = [...a.lands.map((l) => l.name), ...a.casts.map((c) => c.name)];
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
  // A ritual's mana lasts one step: it doesn't grow your mana for the turns ahead, so it's not ramp for a keep.
  const producers = spells.filter((c) => !isRitual(c) && (c.producedMana.length > 0 || c.roles.includes("ramp")));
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
