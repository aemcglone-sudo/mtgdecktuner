import { stripReminder } from "../audit/roles";
import { WIN_AXES, type WinProfile } from "../forge/winProfile";
import type { WinCon } from "../tuning/wincons";
import type { AdviceCard } from "./plays";

/**
 * A short game plan for a deck: how it wins, what to do early, mid and late, what your commander
 * does, what a keepable hand looks like, and how the deck really wins in simulations. Built from the
 * deck's cards and its win plans (the ones you chose, else the app's reading), so it's instant.
 */

export interface GamePlanInput {
  commanders: string[];
  /** Every card with its count (basics included). */
  cards: Array<{ name: string; quantity: number }>;
  /** Win plans, best first. `chosen` when you picked them on the deck page. */
  winCons: WinCon[];
  chosen: boolean;
  /** Combos in the deck (Commander Spellbook): their cards and what they make. */
  combos?: Array<{ cards: string[]; produces: string[] }>;
  /** How it won in simulations, and in how many games. */
  record?: { profile: WinProfile; games: number };
}

export interface GamePlan {
  headline: string;
  plans: Array<{ role: "Main plan" | "Backup"; title: string; how: string; keyCards: string[]; finishers: string[] }>;
  /** Where the plans came from. */
  source: "chosen" | "suggested" | "none";
  commanders: Array<{ name: string; mv: number; abilities: Array<{ kind: "Static" | "Trigger" | "Ability" | "Condition"; text: string }> }>;
  phases: Array<{ name: string; steps: string[] }>;
  mulligan: string[];
  record?: string;
}

const isLand = (c?: AdviceCard) => !!c && /\bLand\b/.test(c.typeLine.split(" // ")[0]!);
const has = (c: AdviceCard | undefined, r: string) => !!c && c.roles.includes(r as AdviceCard["roles"][number]);
const list = (xs: string[], n = 4) => (xs.length <= n ? xs.join(", ") : `${xs.slice(0, n).join(", ")} and ${xs.length - n} more`);
const pct = (x: number) => `${Math.round(x * 100)}%`;

/** Split a commander's text into abilities, each tagged by how it works. */
export function commanderAbilities(oracle: string): GamePlan["commanders"][number]["abilities"] {
  return stripReminder(oracle)
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
    // Deck-building keywords (Partner, Companion…) say nothing about how to play.
    .filter((l) => !/^(partner|companion|choose a background|friends forever|doctor's companion)\b/i.test(l))
    .map((text) => {
      // "Landfall — Whenever…" and "Delirium — As long as…": the ability word is just a label.
      const body = text.replace(/^[A-Z][\w' -]+ — /, "");
      const kind = /^as long as/i.test(body) || /^(delirium|threshold|metalcraft|ferocious|coven|hellbent|revolt)\b/i.test(text)
        ? "Condition"
        : /^(whenever|when|at the beginning|at end of)/i.test(body)
          ? "Trigger"
          : /^[^.]*(\{T\}|\{[0-9WUBRGCX]\})[^.]*:/.test(body) || /^[^"]*: /.test(body)
            ? "Ability"
            : "Static";
      return { kind, text };
    });
}

export function gamePlan(input: GamePlanInput, cards: Map<string, AdviceCard>): GamePlan {
  const deck = input.cards.map((x) => ({ ...x, card: cards.get(x.name) }));
  const nonCmd = deck.filter((x) => !input.commanders.includes(x.name));
  const names = (pred: (c: AdviceCard) => boolean, sortByMv = true) =>
    nonCmd
      .filter((x) => x.card && pred(x.card))
      .sort((a, b) => (sortByMv ? a.card!.mv - b.card!.mv : 0))
      .map((x) => x.name);
  const lands = nonCmd.filter((x) => isLand(x.card)).reduce((a, x) => a + x.quantity, 0);
  const ramp = names((c) => has(c, "ramp") && !isLand(c));
  const cheapRamp = names((c) => has(c, "ramp") && !isLand(c) && c.mv <= 2);
  const draw = names((c) => has(c, "draw"));

  // Plans: strategies first, then finishes; the first is the main plan.
  const ordered = input.chosen ? input.winCons : [...input.winCons].sort((a, b) => (a.kind === "strategy" ? 0 : 1) - (b.kind === "strategy" ? 0 : 1));
  const plans = ordered.slice(0, 3).map((w, i) => ({
    role: (i === 0 ? "Main plan" : "Backup") as "Main plan" | "Backup",
    title: w.title,
    how: w.how,
    keyCards: w.keyCards,
    finishers: w.finishers?.length ? w.finishers : w.keyCards.slice(0, 3),
  }));
  const main = plans[0];
  // Cards that drive the main plan aren't "removal to hold" even when they can remove (a blink spell, say).
  const engine = new Set(main?.keyCards.filter((n) => !main.finishers.includes(n)) ?? []);
  const removal = names((c) => has(c, "removal") && !engine.has(c.name));
  const wipes = names((c) => has(c, "wipe"));
  const tutors = names((c) => has(c, "tutor"));
  const protection = names((c) => has(c, "protection") && !engine.has(c.name));
  const finishers = [...new Set(plans.flatMap((p) => p.finishers))].filter((n) => !input.commanders.includes(n));

  const commanders = input.commanders.map((n) => {
    const c = cards.get(n);
    return { name: n, mv: c?.mv ?? 0, abilities: c ? commanderAbilities(c.oracleText) : [] };
  });

  // Early game.
  const early: string[] = [];
  early.push("Make your land drop every turn: it matters more than anything else in the first three turns.");
  if (cheapRamp.length) early.push(`Cast cheap ramp first: ${list(cheapRamp)}.`);
  else if (ramp.length) early.push(`Ramp when you can: ${list(ramp)}.`);
  for (const c of commanders) {
    if (!c.mv) continue;
    const onCurve = c.mv;
    early.push(
      c.mv <= 4
        ? `Cast ${c.name.split(",")[0]} on turn ${onCurve}${cheapRamp.length && onCurve > 2 ? ` (turn ${onCurve - 1} with ramp)` : ""}: the deck is built around it.`
        : `${c.name.split(",")[0]} costs ${c.mv}: ramp toward it rather than waiting.`,
    );
  }

  // Mid game.
  const mid: string[] = [];
  if (main) {
    const setup = main.keyCards.filter((n) => !main.finishers.includes(n) && !input.commanders.includes(n));
    mid.push(`Build toward the main plan, ${main.title.toLowerCase().startsWith("combo") ? "the combo" : `"${main.title}"`}${setup.length ? `: get ${list(setup)} working` : ""}.`);
  }
  if (draw.length) mid.push(`Keep your hand full with ${list(draw, 3)}.`);
  if (removal.length) mid.push(`Save removal (${list(removal, 3)}) for what threatens you or blocks your plan, not the first creature you see.`);
  if (wipes.length) mid.push(`A board wipe (${list(wipes, 2)}) is for when you're behind on board, ideally before you commit your own creatures.`);

  // Late game.
  const late: string[] = [];
  if (finishers.length) late.push(`Close with ${list(finishers)}.`);
  if (tutors.length && finishers.length) late.push(`Tutors (${list(tutors, 3)}): fetch a finisher or the missing piece of a combo, not more value.`);
  for (const combo of (input.combos ?? []).slice(0, 2)) {
    if (combo.cards.length) late.push(`Combo: ${combo.cards.join(" + ")}${combo.produces.length ? ` (${combo.produces.slice(0, 2).join(", ")})` : ""}.`);
  }
  if (protection.length) late.push(`When you go for the win, hold up protection: ${list(protection, 3)}.`);
  if (!late.length) late.push("Turn your board into damage: attack where the table is weakest, and don't overextend into a wipe.");

  // Keepable hands.
  const mulligan = [
    `Keep 3–4 lands (the deck has ${lands}), or 2 with cheap ramp${cheapRamp.length ? ` like ${list(cheapRamp, 2)}` : ""}.`,
    "Make sure the lands cast the hand's spells: a hand that can't make a needed color is weaker than it looks.",
  ];
  if (commanders.some((c) => c.mv && c.mv <= 4)) mulligan.push("Lean toward hands that cast your commander on curve.");
  mulligan.push("Your first mulligan is free (you draw seven again); after that each costs a card, so keep more readily.");

  // What the simulations say.
  let record: string | undefined;
  if (input.record && input.record.profile.wins) {
    const p = input.record.profile;
    const top = [...WIN_AXES].sort((a, b) => p.share[b.id] - p.share[a.id]).filter((a) => p.share[a.id] >= 0.1);
    record = `In ${input.record.games} simulated games it won ${p.wins} (${pct(p.wins / input.record.games)}), mostly by ${top.map((a) => `${a.label.toLowerCase()} (${pct(p.share[a.id])})`).join(", ") || "a mix of routes"}.`;
    // Only when the main plan IS a combo (a strategy that merely mentions one doesn't count).
    const comboPlan = main && /^combo\b/i.test(main.title);
    if (comboPlan && p.share.combo < 0.1) record += " The main plan is a combo, but the robots rarely win that way: Forge's AI often doesn't assemble combos, so expect to do it yourself.";
  } else if (input.record) {
    record = `No wins in ${input.record.games} simulated games yet.`;
  }

  return {
    headline: main ? main.title : `Win with ${commanders[0]?.name ?? "your commander"} and your best threats`,
    plans,
    source: !plans.length ? "none" : input.chosen ? "chosen" : "suggested",
    commanders,
    phases: [
      { name: "Early game (turns 1–3)", steps: early },
      { name: "Mid game (turns 4–6)", steps: mid },
      { name: "Late game", steps: late },
    ].filter((ph) => ph.steps.length),
    mulligan,
    ...(record ? { record } : {}),
  };
}
