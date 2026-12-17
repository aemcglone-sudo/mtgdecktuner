/**
 * The free-form sandbox: a tabletop for your deck where you move the cards yourself. No rules are
 * enforced; the turn helper only does the routine parts (untap everything, draw a card). The state is
 * plain data and every action is a pure function, so the page can keep an undo history and save it.
 */

export type SbZone = "library" | "hand" | "battlefield" | "graveyard" | "exile" | "command";
export const SB_ZONES: SbZone[] = ["library", "hand", "battlefield", "graveyard", "exile", "command"];
export const SB_ZONE_NAMES: Record<SbZone, string> = {
  library: "Library",
  hand: "Hand",
  battlefield: "Battlefield",
  graveyard: "Graveyard",
  exile: "Exile",
  command: "Command zone",
};

export interface SbCard {
  uid: number;
  name: string;
  land: boolean;
  commander?: boolean;
  token?: boolean;
  /** A token's power/toughness or note, as typed. */
  note?: string;
  tapped?: boolean;
  /** Showing its back face (double-faced cards). */
  flipped?: boolean;
  counters?: Record<string, number>;
  /** The turn it entered the battlefield (creatures can't tap for mana or attack that turn). */
  enteredTurn?: number;
  /** Commanders: times cast from the command zone (each adds {2} of tax). */
  casts?: number;
}

export interface SbState {
  /** 0 while choosing an opening hand. */
  turn: number;
  life: number;
  zones: Record<SbZone, SbCard[]>;
  nextUid: number;
  seed: number;
  /** Mulligans taken; after a mulligan this many cards minus one (the free one) go to the bottom. */
  mulligans: number;
  /** Cards still to put on the bottom for the current mulligan. */
  toBottom: number;
  onPlay: boolean;
  landsThisTurn: number;
  /** Newest last. */
  log: string[];
}

export interface SbDeckCard {
  name: string;
  qty: number;
  land: boolean;
  commander?: boolean;
}

export type SbAction =
  | { t: "draw"; n: number }
  | { t: "mulligan" }
  | { t: "keep"; onPlay: boolean }
  | { t: "nextTurn" }
  | { t: "move"; uid: number; to: SbZone; bottom?: boolean }
  | { t: "tap"; uid: number }
  | { t: "untapAll" }
  | { t: "counter"; uid: number; kind: string; delta: number }
  | { t: "flip"; uid: number }
  | { t: "token"; name: string; note?: string; count: number; tapped?: boolean }
  | { t: "copy"; uid: number }
  | { t: "shuffle" }
  | { t: "arrange"; top: number[]; away: number[]; to: "bottom" | "graveyard"; kind: "Scry" | "Surveil" }
  | { t: "mill"; n: number }
  | { t: "life"; delta: number };

/** mulberry32: small, seedable. Returns the next state and a number in [0, 1). */
function next(seed: number): [number, number] {
  const a = (seed + 0x6d2b79f5) >>> 0;
  let t = a;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return [a, ((t ^ (t >>> 14)) >>> 0) / 4294967296];
}

function shuffled<T>(xs: T[], seed: number): [T[], number] {
  const out = xs.slice();
  let s = seed;
  for (let i = out.length - 1; i > 0; i--) {
    const [ns, r] = next(s);
    s = ns;
    const j = Math.floor(r * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return [out, s];
}

const clean = (c: SbCard): SbCard => ({ uid: c.uid, name: c.name, land: c.land, ...(c.commander ? { commander: true, casts: c.casts } : {}), ...(c.token ? { token: true, note: c.note } : {}) });
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;

/** A new game: the 99 shuffled, commanders in the command zone, seven cards in hand. */
export function newSandbox(deck: SbDeckCard[], seed = Date.now() % 2147483647): SbState {
  let uid = 1;
  const command: SbCard[] = [];
  const library: SbCard[] = [];
  for (const c of deck)
    for (let i = 0; i < c.qty; i++) (c.commander ? command : library).push({ uid: uid++, name: c.name, land: c.land, ...(c.commander ? { commander: true } : {}) });
  const [lib, s] = shuffled(library, seed);
  return {
    turn: 0,
    life: 40,
    zones: { library: lib.slice(7), hand: lib.slice(0, 7), battlefield: [], graveyard: [], exile: [], command },
    nextUid: uid,
    seed: s,
    mulligans: 0,
    toBottom: 0,
    onPlay: true,
    landsThisTurn: 0,
    log: [`Shuffled and drew 7 (${lib.slice(0, 7).filter((c) => c.land).length} lands).`],
  };
}

export function findCard(s: SbState, uid: number): { zone: SbZone; card: SbCard; index: number } | undefined {
  for (const zone of SB_ZONES) {
    const index = s.zones[zone].findIndex((c) => c.uid === uid);
    if (index >= 0) return { zone, card: s.zones[zone][index]!, index };
  }
  return undefined;
}

const withLog = (s: SbState, line: string): SbState => ({ ...s, log: [...s.log, s.turn ? `T${s.turn}: ${line}` : line].slice(-200) });

function drawN(s: SbState, n: number): SbState {
  const k = Math.min(n, s.zones.library.length);
  const drawn = s.zones.library.slice(0, k);
  const st = { ...s, zones: { ...s.zones, library: s.zones.library.slice(k), hand: [...s.zones.hand, ...drawn] } };
  return withLog(st, k ? `Drew ${drawn.map((c) => c.name).join(", ")}.` : "Tried to draw from an empty library.");
}

export function sandboxReducer(s: SbState, a: SbAction): SbState {
  switch (a.t) {
    case "draw":
      return drawN(s, Math.max(1, a.n));
    case "mulligan": {
      const back = [...s.zones.library, ...s.zones.hand];
      const [lib, seed] = shuffled(back, s.seed);
      const mulligans = s.mulligans + 1;
      const st: SbState = { ...s, seed, mulligans, toBottom: Math.max(0, mulligans - 1), zones: { ...s.zones, library: lib.slice(7), hand: lib.slice(0, 7) } };
      return withLog(st, `Mulligan ${mulligans}: drew a new 7 (${lib.slice(0, 7).filter((c) => c.land).length} lands)${st.toBottom ? `; put ${st.toBottom} on the bottom` : " (free)"}.`);
    }
    case "keep": {
      const st = { ...s, turn: 1, onPlay: a.onPlay, landsThisTurn: 0, toBottom: 0 };
      const kept = withLog(s, `Kept ${s.zones.hand.length} cards, ${a.onPlay ? "on the play" : "on the draw"}.`);
      const started = { ...st, log: kept.log };
      return a.onPlay ? withLog(started, "Your first turn (no draw on the play).") : drawN(started, 1);
    }
    case "nextTurn": {
      const turn = s.turn + 1;
      const tapped = s.zones.battlefield.filter((c) => c.tapped).length;
      const st = { ...s, turn, landsThisTurn: 0, zones: { ...s.zones, battlefield: s.zones.battlefield.map((c) => (c.tapped ? { ...c, tapped: false } : c)) } };
      return drawN(withLog(st, `Untapped ${plural(tapped, "permanent")}.`), 1);
    }
    case "move": {
      const f = findCard(s, a.uid);
      if (!f || (f.zone === a.to && a.to !== "library")) return s;
      const zones = { ...s.zones, [f.zone]: s.zones[f.zone].filter((c) => c.uid !== a.uid) } as SbState["zones"];
      // Tokens cease to exist when they leave the battlefield; anything leaving it loses tapped and counters.
      if (f.card.token && a.to !== "battlefield") return withLog({ ...s, zones }, `${f.card.name} token left the battlefield and is gone.`);
      let card = f.zone === "battlefield" ? clean(f.card) : f.card;
      if (a.to === "battlefield") card = { ...card, enteredTurn: s.turn };
      if (f.zone === "command" && card.commander) card = { ...card, casts: (card.casts ?? 0) + 1 };
      zones[a.to] = a.to === "library" && !a.bottom ? [card, ...zones[a.to]] : [...zones[a.to], card];
      let landsThisTurn = s.landsThisTurn;
      if (f.zone === "hand" && a.to === "battlefield" && card.land) landsThisTurn++;
      let toBottom = s.toBottom;
      if (toBottom > 0 && f.zone === "hand" && a.to === "library" && a.bottom) toBottom--;
      const where = a.to === "library" ? (a.bottom ? "the bottom of your library" : "the top of your library") : a.to === "battlefield" ? "the battlefield" : `your ${SB_ZONE_NAMES[a.to].toLowerCase()}`;
      const verb = (f.zone === "hand" || f.zone === "command") && a.to === "battlefield" ? (card.land ? "Played" : "Cast") : "Moved";
      const extra = verb === "Played" && landsThisTurn > 1 ? ` (land ${landsThisTurn} this turn)` : "";
      return withLog({ ...s, zones, landsThisTurn, toBottom }, verb === "Moved" ? `Moved ${card.name} from ${SB_ZONE_NAMES[f.zone].toLowerCase()} to ${where}.` : `${verb} ${card.name}${extra}.`);
    }
    case "tap": {
      const f = findCard(s, a.uid);
      if (!f || f.zone !== "battlefield") return s;
      const battlefield = s.zones.battlefield.map((c) => (c.uid === a.uid ? { ...c, tapped: !c.tapped } : c));
      return withLog({ ...s, zones: { ...s.zones, battlefield } }, `${f.card.tapped ? "Untapped" : "Tapped"} ${f.card.name}.`);
    }
    case "untapAll": {
      const battlefield = s.zones.battlefield.map((c) => (c.tapped ? { ...c, tapped: false } : c));
      return withLog({ ...s, zones: { ...s.zones, battlefield } }, "Untapped everything.");
    }
    case "counter": {
      const f = findCard(s, a.uid);
      if (!f || f.zone !== "battlefield" || !a.kind.trim()) return s;
      const kind = a.kind.trim();
      const battlefield = s.zones.battlefield.map((c) => {
        if (c.uid !== a.uid) return c;
        const counters = { ...(c.counters ?? {}) };
        const n = Math.max(0, (counters[kind] ?? 0) + a.delta);
        if (n) counters[kind] = n;
        else delete counters[kind];
        return { ...c, counters };
      });
      return withLog({ ...s, zones: { ...s.zones, battlefield } }, `${a.delta > 0 ? "Put" : "Removed"} ${plural(Math.abs(a.delta), `${kind} counter`)} ${a.delta > 0 ? "on" : "from"} ${f.card.name}.`);
    }
    case "flip": {
      const f = findCard(s, a.uid);
      if (!f) return s;
      const zones = { ...s.zones, [f.zone]: s.zones[f.zone].map((c) => (c.uid === a.uid ? { ...c, flipped: !c.flipped } : c)) } as SbState["zones"];
      return withLog({ ...s, zones }, `Turned ${f.card.name} over.`);
    }
    case "token": {
      const n = Math.max(1, Math.min(50, a.count));
      const name = a.name.trim() || "Token";
      const made: SbCard[] = Array.from({ length: n }, (_, i) => ({ uid: s.nextUid + i, name, land: false, token: true, enteredTurn: s.turn, ...(a.note ? { note: a.note } : {}), ...(a.tapped ? { tapped: true } : {}) }));
      return withLog({ ...s, nextUid: s.nextUid + n, zones: { ...s.zones, battlefield: [...s.zones.battlefield, ...made] } }, `Created ${n} ${name}${a.note ? ` ${a.note}` : ""} token${n === 1 ? "" : "s"}.`);
    }
    case "copy": {
      const f = findCard(s, a.uid);
      if (!f) return s;
      const copy: SbCard = { uid: s.nextUid, name: f.card.name, land: f.card.land, token: true, enteredTurn: s.turn, ...(f.card.note ? { note: f.card.note } : {}) };
      return withLog({ ...s, nextUid: s.nextUid + 1, zones: { ...s.zones, battlefield: [...s.zones.battlefield, copy] } }, `Created a token copy of ${f.card.name}.`);
    }
    case "shuffle": {
      const [library, seed] = shuffled(s.zones.library, s.seed);
      return withLog({ ...s, seed, zones: { ...s.zones, library } }, "Shuffled your library.");
    }
    case "arrange": {
      const ids = new Set([...a.top, ...a.away]);
      const byId = new Map(s.zones.library.map((c) => [c.uid, c]));
      const top = a.top.map((u) => byId.get(u)).filter((c): c is SbCard => !!c);
      const away = a.away.map((u) => byId.get(u)).filter((c): c is SbCard => !!c);
      const rest = s.zones.library.filter((c) => !ids.has(c.uid));
      const zones = a.to === "graveyard"
        ? { ...s.zones, library: [...top, ...rest], graveyard: [...s.zones.graveyard, ...away] }
        : { ...s.zones, library: [...top, ...rest, ...away] };
      const where = a.to === "graveyard" ? "into your graveyard" : "on the bottom";
      return withLog({ ...s, zones }, `${a.kind} ${top.length + away.length}: ${plural(top.length, "card")} on top${away.length ? `, ${away.map((c) => c.name).join(", ")} ${where}` : ""}.`);
    }
    case "mill": {
      const k = Math.min(a.n, s.zones.library.length);
      const milled = s.zones.library.slice(0, k);
      return withLog({ ...s, zones: { ...s.zones, library: s.zones.library.slice(k), graveyard: [...s.zones.graveyard, ...milled] } }, `Milled ${milled.map((c) => c.name).join(", ") || "nothing"}.`);
    }
    case "life":
      return withLog({ ...s, life: s.life + a.delta }, `Life ${s.life} → ${s.life + a.delta}.`);
  }
}
