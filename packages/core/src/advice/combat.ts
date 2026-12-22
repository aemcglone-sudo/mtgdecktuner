/**
 * Attack and block advice from what's on the table: power, toughness, damage already marked and the
 * combat keywords (flying, reach, menace, first/double strike, deathtouch, trample, indestructible,
 * vigilance, lifelink, defender). Rules of thumb, explained card by card; it can't see hands, tricks
 * or abilities that change combat.
 */

export interface Fighter {
  id: number;
  name: string;
  power: number;
  toughness: number;
  /** Damage already marked this turn. */
  damage?: number;
  keywords?: string[];
  commander?: boolean;
  token?: boolean;
  tapped?: boolean;
}

export interface Foe {
  id: number;
  name: string;
  life: number;
  /** Their creatures (tapped ones can't block, but can still attack you next turn). */
  creatures: Fighter[];
  /** Commander damage they've taken from each of your commanders, by name. */
  commanderDamage?: Record<string, number>;
}

export interface AttackInput {
  /** Your creatures that can attack now. */
  attackers: Fighter[];
  /** Your other untapped creatures (they stay home either way). */
  others: Fighter[];
  myLife: number;
  opponents: Foe[];
}

export interface AttackAdvice {
  /** The player to attack. */
  target?: { id: number; name: string };
  attack: Array<{ id: number; name: string; why: string }>;
  hold: Array<{ id: number; name: string; why: string }>;
  headline: string;
  lethal: boolean;
  notes: string[];
}

export interface BlockInput {
  /** Creatures attacking you. */
  attackers: Fighter[];
  /** Your creatures that can block. */
  blockers: Fighter[];
  myLife: number;
  /** Commander damage you've taken, by commander name. */
  commanderDamage?: Record<string, number>;
}

export interface BlockAdvice {
  blocks: Array<{ blocker: Fighter; attacker: Fighter; kind: "eat" | "trade" | "chump" | "stall"; why: string }>;
  /** Attackers you let through; repeats of the same creature are grouped (`count`). */
  through: Array<{ attacker: Fighter; why: string; count: number }>;
  headline: string;
  /** True when no set of blocks keeps you alive: the blocks shown save the most life. */
  dead?: boolean;
  /** Damage you take with these blocks, and your life after. */
  damage: number;
  lifeAfter: number;
}

const kw = (f: Fighter, k: string) => !!f.keywords?.some((x) => x.toLowerCase() === k.toLowerCase());
const first = (f: Fighter) => kw(f, "First Strike") || kw(f, "Double Strike");
const left = (f: Fighter) => Math.max(0, f.toughness - (f.damage ?? 0));
const short = (n: string) => n.split(",")[0]!.split(" // ")[0]!;
/** Rough value of a creature, to judge trades. Commanders are worth more than their stats. */
const value = (f: Fighter) => (f.token ? 0.5 : 1) * (f.power + f.toughness) + (f.commander ? 6 : 0) + (f.keywords?.length ?? 0);

/** Can `b` block `a` (alone)? */
export function canBlock(a: Fighter, b: Fighter): boolean {
  if (b.tapped) return false;
  if (kw(a, "Flying") && !kw(b, "Flying") && !kw(b, "Reach")) return false;
  return true;
}

/** What happens when `b` blocks `a`: who dies. */
export function fight(a: Fighter, b: Fighter): { attackerDies: boolean; blockerDies: boolean } {
  const lethal = (src: Fighter, dst: Fighter) => !kw(dst, "Indestructible") && src.power > 0 && (kw(src, "Deathtouch") || src.power >= left(dst));
  const aFirst = first(a) && !first(b);
  const bFirst = first(b) && !first(a);
  let blockerDies = lethal(a, b);
  let attackerDies = lethal(b, a);
  if (aFirst && blockerDies) attackerDies = false; // it dies before it deals damage
  if (bFirst && attackerDies) blockerDies = false; // the attacker dies before dealing damage
  // Double strike: a second hit after first-strike damage.
  if (kw(a, "Double Strike") && !blockerDies && !attackerDies) blockerDies = !kw(b, "Indestructible") && a.power * 2 >= left(b);
  return { attackerDies, blockerDies };
}

/** Damage `a` gets through if blocked by `b` (trample), or all of it if unblocked. */
const through = (a: Fighter, b?: Fighter) => {
  const hits = kw(a, "Double Strike") ? 2 : 1;
  if (!b) return a.power * hits;
  if (!kw(a, "Trample")) return 0;
  const need = kw(a, "Deathtouch") ? 1 : left(b);
  return Math.max(0, a.power * hits - need);
};

/** Worst case for one attacker against one opponent's untapped blockers. */
function judgeAttacker(a: Fighter, blockers: Fighter[]): { kind: "free" | "safe" | "trade" | "bad"; by?: Fighter } {
  const able = blockers.filter((b) => canBlock(a, b));
  if (!able.length || (kw(a, "Menace") && able.length < 2)) return { kind: "free" };
  let trade: Fighter | undefined;
  for (const b of able) {
    const r = fight(a, b);
    if (r.attackerDies && !r.blockerDies) return { kind: "bad", by: b };
    if (r.attackerDies && r.blockerDies && (!trade || value(b) < value(trade))) trade = b;
  }
  return trade ? { kind: "trade", by: trade } : { kind: "safe" };
}

/** Damage that gets through if the opponent blocks as well as they can (each blocker stops the biggest hit it can). */
function damageThrough(attackers: Fighter[], blockers: Fighter[]): number {
  const free = [...blockers];
  let dmg = 0;
  for (const a of [...attackers].sort((x, y) => through(y) - through(x))) {
    const k = free.findIndex((b) => canBlock(a, b));
    if (k < 0 || (kw(a, "Menace") && free.filter((b) => canBlock(a, b)).length < 2)) {
      dmg += through(a);
      continue;
    }
    const [b] = free.splice(k, 1);
    dmg += through(a, b);
  }
  return dmg;
}

export function adviseAttack(input: AttackInput): AttackAdvice {
  const notes: string[] = [];
  const living = input.opponents.filter((o) => o.life > 0);
  if (!input.attackers.length || !living.length) return { attack: [], hold: [], headline: "Nothing can attack.", lethal: false, notes };

  // Lethal anywhere? Check each opponent, including commander damage.
  for (const o of [...living].sort((x, y) => x.life - y.life)) {
    const blockers = o.creatures.filter((c) => !c.tapped);
    const dmg = damageThrough(input.attackers, blockers);
    const cmd = input.attackers.find((a) => a.commander && (o.commanderDamage?.[a.name] ?? 0) + through(a) >= 21 && judgeAttacker(a, blockers).kind === "free");
    if (dmg >= o.life || cmd) {
      return {
        target: { id: o.id, name: o.name },
        attack: input.attackers.map((a) => ({ id: a.id, name: a.name, why: "All in: this is lethal." })),
        hold: [],
        headline: cmd ? `Attack ${o.name} with ${short(cmd.name)}: 21 commander damage kills them.` : `Attack ${o.name} with everything: ${dmg} damage gets through even if they block well, and they're at ${o.life}.`,
        lethal: true,
        notes: cmd ? [`${o.name} has taken ${o.commanderDamage?.[cmd.name] ?? 0} from ${short(cmd.name)}; ${through(cmd)} more is lethal.`] : [],
      };
    }
  }

  // Pick the opponent where the most damage gets in safely; prefer lower life.
  const plans = living.map((o) => {
    const blockers = o.creatures.filter((c) => !c.tapped);
    const verdicts = input.attackers.map((a) => ({ a, ...judgeAttacker(a, blockers) }));
    // A creature with no power deals no damage: attacking only risks it.
    const go = verdicts.filter((v) => through(v.a) > 0).filter((v) => v.kind === "free" || v.kind === "safe" || (v.kind === "trade" && v.by && value(v.by) >= value(v.a)));
    // Swarm: cheap creatures that would lose a block still get in when there are more of them than blockers.
    const cheap = verdicts.filter((v) => !go.includes(v) && through(v.a) > 0 && !v.a.commander && value(v.a) <= 6);
    const stoppers = blockers.filter((b) => cheap.some((v) => canBlock(v.a, b)));
    let swarm: typeof cheap = [];
    if (cheap.length > stoppers.length) {
      const base = damageThrough(go.map((v) => v.a), blockers);
      const gain = damageThrough([...go, ...cheap].map((v) => v.a), blockers) - base;
      if (gain >= 2) swarm = cheap;
    }
    const all = [...go, ...swarm];
    const safeDmg = damageThrough(all.map((v) => v.a), blockers);
    return { o, verdicts, go: all, swarm: new Set(swarm.map((v) => v.a.id)), stoppers: stoppers.length, score: safeDmg * 10 + all.length - o.life / 10 };
  });
  plans.sort((x, y) => y.score - x.score);
  const best = plans[0]!;

  // Crack-back: keep enough home that the biggest opposing board can't kill you next turn.
  const threat = Math.max(0, ...input.opponents.filter((o) => o.life > 0).map((o) => o.creatures.reduce((s, c) => s + through(c), 0)));
  const attackIds = new Set(best.go.map((v) => v.a.id));
  const home = () => [...input.others, ...input.attackers.filter((a) => !attackIds.has(a.id) || kw(a, "Vigilance"))];
  const hold: AttackAdvice["hold"] = [];
  if (threat >= input.myLife) {
    // Keep back the best blockers among the attackers until the danger is covered or none are left.
    const candidates = best.go.filter((v) => !kw(v.a, "Vigilance")).map((v) => v.a).sort((x, y) => left(y) - left(x));
    for (const c of candidates) {
      const cover = home().reduce((s, h) => s + Math.min(h.toughness, 10), 0);
      if (threat - cover < input.myLife) break;
      attackIds.delete(c.id);
      hold.push({ id: c.id, name: c.name, why: `Keep it home to block: the biggest board can swing ${threat} at you and you're at ${input.myLife}.` });
    }
  }

  const attack: AttackAdvice["attack"] = [];
  for (const v of best.verdicts) {
    if (hold.some((h) => h.id === v.a.id)) continue;
    const vig = kw(v.a, "Vigilance") ? " It has vigilance, so it still blocks." : "";
    if (attackIds.has(v.a.id)) {
      const why = best.swarm.has(v.a.id)
        ? `Swarm: ${best.o.name} has only ${best.stoppers} creature${best.stoppers === 1 ? "" : "s"} that can block these, so most get through. You may lose ${best.stoppers === 1 ? "one" : `up to ${best.stoppers}`}.`
        : v.kind === "free"
          ? `Nothing ${best.o.name} has untapped can block it${kw(v.a, "Flying") ? " (flying)" : kw(v.a, "Menace") ? " (menace needs two blockers)" : ""}.`
          : v.kind === "safe"
            ? "No blocker of theirs can kill it."
            : `At worst it trades with ${short(v.by!.name)}, a good trade for you.`;
      attack.push({ id: v.a.id, name: v.a.name, why: why + vig });
    } else {
      hold.push({
        id: v.a.id,
        name: v.a.name,
        why: through(v.a) === 0 ? "It has no power, so it would deal no damage." : v.kind === "bad" ? `${short(v.by!.name)} would block and kill it without dying.` : `It would only trade down with ${short(v.by!.name)}.`,
      });
    }
  }
  const lifelink = attack.filter((x) => kw(input.attackers.find((a) => a.id === x.id)!, "Lifelink"));
  if (lifelink.length) notes.push(`${lifelink.map((x) => short(x.name)).join(", ")} gain${lifelink.length === 1 ? "s" : ""} you life when ${lifelink.length === 1 ? "it deals" : "they deal"} damage.`);
  if (living.length > 1 && attack.length) notes.push(`Pick ${best.o.name} under "Attack which player?" (glowing), then click your attackers.`);
  notes.push("It can't see tricks in hand: an untapped opponent with open mana can still surprise you.");

  const dmg = damageThrough(input.attackers.filter((a) => attack.some((x) => x.id === a.id)), best.o.creatures.filter((c) => !c.tapped));
  return {
    target: attack.length ? { id: best.o.id, name: best.o.name } : undefined,
    attack,
    hold,
    headline: attack.length
      ? `Attack ${best.o.name} with ${attack.map((x) => short(x.name)).join(", ")}${dmg ? `: about ${dmg} damage gets in` : ""}.`
      : "Don't attack this turn: every attack runs into a bad block.",
    lethal: false,
    notes,
  };
}

export function adviseBlock(input: BlockInput): BlockAdvice {
  const attackers = [...input.attackers].sort((x, y) => through(y) - through(x));
  const free = [...input.blockers];
  const blocks: BlockAdvice["blocks"] = [];
  const left2: Fighter[] = [];
  const total = attackers.reduce((s, a) => s + through(a), 0);

  const take = (b: Fighter) => free.splice(free.indexOf(b), 1)[0]!;
  // Good blocks first: eat an attacker (kill it and live), then fair trades.
  for (const a of attackers) {
    if (kw(a, "Menace")) {
      left2.push(a);
      continue;
    }
    const able = free.filter((b) => canBlock(a, b));
    const eat = able.filter((b) => { const r = fight(a, b); return r.blockerDies === false && r.attackerDies; }).sort((x, y) => value(x) - value(y))[0];
    if (eat) {
      blocks.push({ blocker: take(eat), attacker: a, kind: "eat", why: `${short(eat.name)} kills ${short(a.name)} and survives.` });
      continue;
    }
    const wall = able.filter((b) => { const r = fight(a, b); return !r.blockerDies && !r.attackerDies; }).sort((x, y) => value(x) - value(y))[0];
    const trade = able.filter((b) => { const r = fight(a, b); return r.blockerDies && r.attackerDies && value(b) <= value(a); }).sort((x, y) => value(x) - value(y))[0];
    if (trade) blocks.push({ blocker: take(trade), attacker: a, kind: "trade", why: `${short(trade.name)} trades with ${short(a.name)}, which is worth more.` });
    else if (wall && through(a, wall) < through(a)) blocks.push({ blocker: take(wall), attacker: a, kind: "stall", why: `${short(wall.name)} stops it and both survive.` });
    else left2.push(a);
  }

  // Then survival: chump the biggest hits if the rest would kill you, or stop lethal commander damage.
  let damage = left2.reduce((s, a) => s + through(a), 0) + blocks.reduce((s, x) => s + through(x.attacker, x.blocker), 0);
  const unblocked: Array<{ attacker: Fighter; why: string }> = [];
  for (const a of [...left2]) {
    const cmdLethal = a.commander && (input.commanderDamage?.[a.name] ?? 0) + through(a) >= 21;
    const needed = damage >= input.myLife || cmdLethal;
    const able = free.filter((b) => canBlock(a, b));
    if (needed && able.length && !kw(a, "Menace")) {
      const chump = able.sort((x, y) => value(x) - value(y))[0]!;
      take(chump);
      const before = damage;
      damage -= through(a) - through(a, chump);
      blocks.push({ blocker: chump, attacker: a, kind: "chump", why: cmdLethal ? `Block or ${short(a.name)} deals lethal commander damage.` : `Chump block: without it you take ${before} and die.` });
    } else unblocked.push({ attacker: a, why: whyThrough(a, able.length > 0, input.blockers.some((b) => canBlock(a, b))) });
  }

  // Still dead? Then forget value and block to save the most life (it may still matter for a lifegain draw or a fog).
  let dead = false;
  if (damage >= input.myLife && input.attackers.length) {
    const saved = saveMost(attackers, input.blockers);
    if (saved.damage < damage) {
      blocks.length = 0;
      blocks.push(...saved.blocks);
      unblocked.length = 0;
      const used = new Set(saved.blocks.map((b) => b.attacker.id));
      for (const a of attackers) if (!used.has(a.id)) unblocked.push({ attacker: a, why: whyThrough(a, false, input.blockers.some((b) => canBlock(a, b))) });
      damage = saved.damage;
    }
    dead = damage >= input.myLife;
  }

  // Group repeats (a pile of goblin tokens is one line, not twelve).
  const through2: BlockAdvice["through"] = [];
  for (const u of unblocked) {
    const same = through2.find((t) => t.attacker.name === u.attacker.name && t.why === u.why && t.attacker.power === u.attacker.power && t.attacker.toughness === u.attacker.toughness);
    if (same) same.count++;
    else through2.push({ ...u, count: 1 });
  }
  const lifeAfter = input.myLife - damage;
  const list = blocks.map((b) => `${short(b.blocker.name)} blocks ${short(b.attacker.name)}`).join("; ");
  return {
    blocks,
    through: through2,
    damage,
    lifeAfter,
    dead: dead || undefined,
    headline: !input.attackers.length
      ? "Nothing is attacking you."
      : dead
        ? blocks.length
          ? `This attack is lethal whatever you do (${damage} gets through at best). Blocks that save the most: ${list}.`
          : `This attack is lethal and you have no blocks that help: take ${total}.`
        : blocks.length
          ? `${list}. You take ${damage} (to ${lifeAfter}).`
          : `No blocks: take ${total} (to ${input.myLife - total}).`,
  };
}

function whyThrough(a: Fighter, couldBlock: boolean, anyCould: boolean): string {
  if (kw(a, "Menace")) return "Menace: it needs two blockers, not worth it here.";
  if (couldBlock) return "No good block: take it.";
  if (anyCould) return "Your blockers are busy with bigger threats.";
  if (kw(a, "Flying")) return "Flying: nothing of yours can block it.";
  return "Nothing of yours can block it.";
}

/** Blocks that stop the most damage, ignoring what dies: each blocker takes the biggest hit it can stop. */
function saveMost(attackers: Fighter[], blockers: Fighter[]): { blocks: BlockAdvice["blocks"]; damage: number } {
  const free = [...blockers];
  const blocks: BlockAdvice["blocks"] = [];
  let damage = 0;
  for (const a of attackers) {
    if (kw(a, "Menace")) {
      damage += through(a);
      continue;
    }
    // Prefer the blocker that stops the most; on ties, one that kills it or lives, then the cheapest.
    const able = free.filter((b) => canBlock(a, b)).map((b) => ({ b, stop: through(a) - through(a, b), r: fight(a, b) }));
    able.sort((x, y) => y.stop - x.stop || Number(!!y.r.attackerDies) - Number(!!x.r.attackerDies) || Number(!y.r.blockerDies) - Number(!x.r.blockerDies) || value(x.b) - value(y.b));
    const pick = able[0];
    if (!pick || pick.stop <= 0) {
      damage += through(a);
      continue;
    }
    free.splice(free.indexOf(pick.b), 1);
    damage += through(a, pick.b);
    const kind = pick.r.attackerDies && !pick.r.blockerDies ? "eat" : pick.r.attackerDies ? "trade" : pick.r.blockerDies ? "chump" : "stall";
    blocks.push({ blocker: pick.b, attacker: a, kind, why: `Stops ${pick.stop} damage.` });
  }
  return { blocks, damage };
}
