/**
 * After-game review: what the Coach said at each decision against what you did, how the game plan went, and the few
 * lessons worth taking into the next game. The table page records the game (`GameRecord`); this turns it into a review.
 * The Coach can be wrong, so a difference is shown with what happened next, not as a mistake.
 */

/** Turn numbers here are yours: your 1st turn, 2nd turn… (an opponent's turn counts as the round it falls in). */
export interface GameRecord {
  /** null: draw or unknown. */
  won: boolean | null;
  /** How many turns you took. */
  turns: number;
  keeps: Array<{ mulligans: number; coach: "keep" | "mulligan"; close: boolean; why: string; you: "keep" | "mulligan" }>;
  /** Your main phases: what the Coach suggested at the start of the turn and what you played that turn. */
  plays: Array<{ turn: number; suggested: string[]; summary: string; played: string[]; landInHand: boolean; landPlayed: boolean }>;
  attacks: Array<{
    turn: number;
    coach: { names: string[]; ids: number[]; target?: string; headline: string; lethal: boolean };
    you: { names: string[]; ids: number[] };
    /** Your creatures from this combat that were gone by the end of the turn. */
    died: string[];
  }>;
  blocks: Array<{
    turn: number;
    coach: { pairs: Array<{ blocker: string; attacker: string; blockerId: number; attackerId: number }>; headline: string; damage: number; dead: boolean };
    you: { pairs: Array<{ blocker: string; attacker: string; blockerId: number; attackerId: number }> };
    lifeBefore: number;
    lifeAfter: number;
    died: string[];
  }>;
  mills: Array<{ turn: number; coach: boolean | null; headline: string; you: boolean }>;
  /** Shocklands: pay 2 life or enter tapped. coach null: a close call. */
  shocks?: Array<{ turn: number; land: string; coach: boolean | null; headline: string; you: boolean }>;
  /** Spells you cast and lands you played, by your turn. */
  cast: Array<{ turn: number; name: string }>;
  /** Cards you held in hand at some point. */
  drawn: string[];
  /** Your life at the end of each round. */
  life: Array<{ turn: number; life: number }>;
  plan?: { title: string; keyCards: string[]; finishers: string[]; commanders: Array<{ name: string; mv: number }> };
}

export interface ReviewItem {
  turn: number;
  kind: "keep" | "plays" | "attack" | "block" | "mill" | "shock";
  agree: boolean;
  coach: string;
  you: string;
  /** What happened, when it's known. */
  outcome?: string;
}

export interface GameReview {
  headline: string;
  /** Decisions where you matched the Coach, out of those it gave advice on. */
  agreed: number;
  total: number;
  items: ReviewItem[];
  plan?: {
    title: string;
    cards: Array<{ name: string; status: "cast" | "drawn" | "unseen"; turn?: number; finisher: boolean }>;
    commanders: Array<{ name: string; turn?: number; onCurve: number }>;
  };
  landDrops: { missed: number[]; made: number };
  /** The most useful things to try next game, most important first. */
  lessons: string[];
}

const list = (xs: string[]) => (xs.length <= 1 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}`);
const short = (n: string) => n.split(",")[0]!.split(" // ")[0]!.trim();
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;

/** Every name in `want` (with repeats) appears in `got`. */
function covers(got: string[], want: string[]): boolean {
  const left = [...got];
  for (const w of want) {
    const i = left.indexOf(w);
    if (i < 0) return false;
    left.splice(i, 1);
  }
  return true;
}

const pairKey = (p: { blockerId: number; attackerId: number }) => `${p.blockerId}>${p.attackerId}`;
const pairText = (ps: Array<{ blocker: string; attacker: string }>) => (ps.length ? list(ps.map((p) => `${short(p.blocker)} on ${short(p.attacker)}`)) : "no blocks");

export function reviewGame(g: GameRecord): GameReview {
  const items: ReviewItem[] = [];

  for (const k of g.keeps) {
    items.push({
      turn: 0,
      kind: "keep",
      agree: k.close || k.coach === k.you,
      coach: `${k.coach === "keep" ? "Keep" : "Mulligan"}${k.close ? " (close call)" : ""}${k.mulligans ? ` after ${plural(k.mulligans, "mulligan")}` : ""}: ${k.why}`,
      you: k.you === "keep" ? "Kept" : "Mulliganed",
    });
  }

  for (const p of g.plays) {
    if (!p.suggested.length) continue;
    const agree = covers(p.played, p.suggested);
    const missing = p.suggested.filter((n, i) => !covers(p.played, p.suggested.slice(0, i + 1).filter((x) => x === n)));
    items.push({
      turn: p.turn,
      kind: "plays",
      agree,
      coach: `Play ${list(p.suggested.map(short))}.`,
      you: p.played.length ? `Played ${list(p.played.map(short))}.` : "Played nothing.",
      outcome: agree ? undefined : `Not played: ${list([...new Set(missing)].map(short))}.`,
    });
  }

  for (const a of g.attacks) {
    const coach = new Set(a.coach.ids);
    const you = new Set(a.you.ids);
    const agree = coach.size === you.size && [...coach].every((i) => you.has(i));
    const extra = a.you.names.filter((_, i) => !coach.has(a.you.ids[i]!));
    const held = a.coach.names.filter((_, i) => !you.has(a.coach.ids[i]!));
    const lostExtra = extra.filter((n) => a.died.includes(n));
    const outcome = agree
      ? undefined
      : [
          held.length ? `You kept back ${list(held.map(short))}.` : "",
          extra.length ? `You also sent ${list(extra.map(short))}${lostExtra.length ? `, and lost ${list(lostExtra.map(short))}` : ", and nothing of yours died"}.` : "",
          a.coach.lethal && held.length ? "The Coach saw lethal here." : "",
        ].filter(Boolean).join(" ");
    items.push({
      turn: a.turn,
      kind: "attack",
      agree,
      coach: a.coach.ids.length ? a.coach.headline : "Don't attack.",
      you: a.you.ids.length ? `Attacked with ${list(a.you.names.map(short))}.` : "Didn't attack.",
      outcome,
    });
  }

  for (const b of g.blocks) {
    if (!b.coach.pairs.length && !b.you.pairs.length) continue;
    const ck = new Set(b.coach.pairs.map(pairKey));
    const yk = new Set(b.you.pairs.map(pairKey));
    const agree = ck.size === yk.size && [...ck].every((k) => yk.has(k));
    const took = b.lifeBefore - b.lifeAfter;
    items.push({
      turn: b.turn,
      kind: "block",
      agree,
      coach: b.coach.pairs.length ? `Block: ${pairText(b.coach.pairs)} (take ${b.coach.damage}).` : "No blocks.",
      you: b.you.pairs.length ? `Blocked: ${pairText(b.you.pairs)}.` : "Didn't block.",
      outcome: agree ? undefined : `You took ${took}${took !== b.coach.damage ? ` (the Coach expected ${b.coach.damage})` : ""}${b.died.length ? `; lost ${list(b.died.map(short))}` : ""}.`,
    });
  }

  for (const m of g.mills) {
    items.push({
      turn: m.turn,
      kind: "mill",
      agree: m.coach === null || m.coach === m.you,
      coach: m.headline,
      you: m.you ? "Milled." : "Didn't mill.",
    });
  }
  for (const k of g.shocks ?? []) {
    items.push({
      turn: k.turn,
      kind: "shock",
      agree: k.coach === null || k.coach === k.you,
      coach: k.headline,
      you: k.you ? `Paid 2 life for ${k.land}.` : `Let ${k.land} enter tapped.`,
    });
  }
  items.sort((x, y) => x.turn - y.turn);
  const agreed = items.filter((i) => i.agree).length;

  // The plan: did its key cards show up, and when did you cast them?
  let plan: GameReview["plan"];
  if (g.plan) {
    const castTurn = (n: string) => g.cast.find((c) => c.name === n)?.turn;
    const cmdrs = new Set(g.plan.commanders.map((c) => c.name));
    const names = [...new Set([...g.plan.keyCards, ...g.plan.finishers])].filter((n) => !cmdrs.has(n));
    plan = {
      title: g.plan.title,
      cards: names.map((name) => {
        const turn = castTurn(name);
        return { name, turn, status: turn !== undefined ? "cast" : g.drawn.includes(name) ? "drawn" : "unseen", finisher: g.plan!.finishers.includes(name) } as const;
      }),
      commanders: g.plan.commanders.map((c) => ({ name: c.name, turn: castTurn(c.name), onCurve: c.mv })),
    };
  }

  // Land drops: a turn where you had a land and played none. The Coach's land suggestion is the evidence you had one.
  const missed = g.plays.filter((p) => p.landInHand && !p.landPlayed).map((p) => p.turn);
  const made = g.plays.filter((p) => p.landPlayed).length;

  const lessons: string[] = [];
  if (missed.length) lessons.push(`You missed ${plural(missed.length, "land drop")} (turn ${list(missed.map(String))}) with a land in hand. Play a land every turn unless you have a reason to hold it.`);
  const skipped = items.filter((i) => i.kind === "plays" && !i.agree);
  if (skipped.length >= 2) lessons.push(`On ${plural(skipped.length, "turn")} you left the Coach's suggested plays in hand. Using all your mana each turn is how a deck gets ahead.`);
  const timid = g.attacks.filter((a) => a.coach.ids.some((i) => !a.you.ids.includes(i)));
  const timidDmg = timid.length;
  if (timidDmg >= 2) lessons.push(`You held back attackers the Coach would have sent ${plural(timid.length, "time")}. Unblocked damage adds up: chip in when the blocks are bad for them.`);
  const rash = g.attacks.filter((a) => a.died.some((n) => !a.coach.names.includes(n) && a.you.names.includes(n)));
  if (rash.length) lessons.push(`${list([...new Set(rash.flatMap((a) => a.died.filter((n) => !a.coach.names.includes(n))))].map(short))} died attacking when the Coach would have kept ${rash.length === 1 && rash[0]!.died.length === 1 ? "it" : "them"} home. Check which blockers they have untapped first.`);
  const lethalMissed = g.attacks.filter((a) => a.coach.lethal && !(a.coach.ids.every((i) => a.you.ids.includes(i))));
  if (lethalMissed.length) lessons.unshift(`On turn ${list(lethalMissed.map((a) => String(a.turn)))} you had lethal on board and didn't take it. Count the damage before you pass.`);
  const badBlocks = items.filter((i) => i.kind === "block" && !i.agree);
  if (badBlocks.length >= 2) lessons.push(`Your blocks differed from the Coach's ${plural(badBlocks.length, "time")}: block to kill attackers and survive first, trade when it's even, chump only to stay alive.`);
  const paidForNothing = (g.shocks ?? []).filter((k) => k.you && k.coach === false);
  if (paidForNothing.length) lessons.push(`You paid 2 life for a shockland ${paidForNothing.length === 1 ? "once" : `${paidForNothing.length} times`} when nothing that turn needed it untapped (${paidForNothing.map((k) => `turn ${k.turn}`).join(", ")}). Let it enter tapped and keep the life.`);
  const keeps = items.filter((i) => i.kind === "keep" && !i.agree);
  if (keeps.length) lessons.push(`Your keep/mulligan went against the Coach: ${keeps[0]!.coach}`);
  if (plan) {
    const late = plan.commanders.filter((c) => c.turn !== undefined && c.turn > c.onCurve + 1);
    for (const c of late) lessons.push(`${short(c.name)} came down on turn ${c.turn}; with ${c.onCurve} mana it can be out by turn ${c.onCurve}. Ramp early to get it there.`);
    const never = plan.commanders.filter((c) => c.turn === undefined && g.turns >= c.onCurve + 1);
    for (const c of never) lessons.push(`You never cast ${short(c.name)}. Your plan is built around it, so make room for it.`);
    const sat = plan.cards.filter((c) => c.status === "drawn");
    // Only in a game long enough to have cast them.
    if (sat.length && g.turns >= 6) lessons.push(`${list(sat.map((c) => short(c.name)))} ${sat.length === 1 ? "was" : "were"} in your hand but never cast. ${sat.length === 1 ? "It's" : "They're"} key to ${plan.title.toLowerCase()}.`);
  }
  if (!lessons.length) lessons.push(agreed === items.length && items.length ? "You played it the way the Coach would have. Look at the turns where the game turned against you, if any, for draws or plays it can't see." : "Nothing big stood out: no missed land drops, lethal, or repeated differences with the Coach. Check the table below for the one-offs.");

  const rate = items.length ? agreed / items.length : 1;
  const result = g.won === true ? "You won" : g.won === false ? "You lost" : "Game over";
  const headline = `${result} in ${plural(g.turns, "turn")}. ${items.length ? `You matched the Coach on ${agreed} of ${plural(items.length, "decision")}${rate >= 0.8 ? "." : rate >= 0.5 ? ", with a few differences to look at." : ": the differences below are worth a look."}` : "The Coach had no advice to compare this game."}`;

  return { headline, agreed, total: items.length, items, plan, landDrops: { missed, made }, lessons: lessons.slice(0, 5) };
}
