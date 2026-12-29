import type { Card } from "../types";
import type { BracketPreset } from "../brackets/presets";
import { ROLE_LABELS } from "../audit/roles";
import type { SpellbookCombo } from "../spellbook/client";
import type { BuildSlots, PoolCard } from "./build";

const short = (t: string, n = 170) => {
  const s = t.replace(/\n/g, " / ");
  return s.length > n ? `${s.slice(0, n - 1)}…` : s;
};

/** Prompt for choosing a deck from the verified pool. All counts are computed by the app. */
export function buildBuildPrompt(input: {
  commanders: Card[];
  preset: BracketPreset;
  slots: BuildSlots;
  pool: PoolCard[];
  nonbasicLands: number;
  theme?: string;
  plan?: string;
  combos?: SpellbookCombo[];
  /** Deck-building rules from the commander (e.g. Rulebreaker text). */
  rules?: string[];
  /** Splash colors the app chose (paid for with basic lands only). */
  splash?: string[];
  /** Cards found by searching for what the PLAN asks for (e.g. "Chandras"): marked in POOL, built around first. */
  planCards?: string[];
}): { system: string; user: string } {
  const forPlan = new Set(input.planCards ?? []);
  const s = input.slots;
  const system = `You build a Magic: The Gathering Commander deck for ${input.preset.name} from a verified card POOL.

Hard rules:
- Choose only cards from POOL, copying names exactly. The app ignores anything else.
- Use only the card text given here; do not rely on memory for what a card does.
- Do not state counts or totals; the app computes all numbers and adds the basic lands itself.
- Respect the bracket: no mass land denial, no extra-turn chains, and the pool already respects the Game Changer cap.

How to build:
- Follow the PLAN and THEME when given. Favor cards that work with the commander's text.
- The PLAN is the player's own wish and comes first. Cards marked "FOR YOUR PLAN" were found by searching for what the PLAN asks for (named cards, a card type, a tribe): build around them and take as many as the plan calls for (all of them when it names a group, like "Chandras"), ahead of popularity. Their low "in decks" figure doesn't count against them. Spend the theme slot on them first; they may also fill other slots.
- Planeswalker decks (superfriends): place the walkers on the curve so one can come down each turn from turn 3 or 4, not all at 5+. Favor walkers that protect themselves on arrival (make a blocker or remove a creature) and that work with the commander. Back them with cards that keep walkers alive (cheap blockers, removal for attackers, fogs, wipes that spare noncreatures) and cards that add loyalty or use it (proliferate, extra activations, walker payoffs). In each pick's reason, say when the walker comes down and what it does for the plan.
- Pick, per slot: ramp ${s.ramp}, draw ${s.draw}, removal ${s.removal}, wipes ${s.wipes}, protection ${s.protection}, theme ${s.theme} (cards that carry the plan or win the game), and up to ${input.nonbasicLands} nonbasic lands (slot "lands").
- Prefer cards that fill more than one role, and keep the curve low: plenty of plays at 1-3 mana.
- In each slot, prefer cards many players run with this commander (higher "in decks") unless the plan says otherwise.
- Give each pick a short reason specific to this deck.`;

  const line = (p: PoolCard) =>
    `${p.card.name} | ${p.card.manaCost || "no cost"} | MV ${p.card.cmc} | ${p.card.typeLine} | roles: ${p.roles.map((r) => ROLE_LABELS[r]).join(", ") || "—"} | in decks ${Math.round(p.inclusion * 100)}%${p.synergy ? ` | synergy ${p.synergy >= 0 ? "+" : ""}${Math.round(p.synergy * 100)}%` : ""}${p.card.gameChanger ? " | Game Changer" : ""}${forPlan.has(p.card.name) ? " | FOR YOUR PLAN" : ""}\n  ${short(p.card.oracleText)}`;

  const user = `COMMANDER
${input.commanders.map((c) => `${c.name} | ${c.manaCost} | ${c.typeLine}\n  ${c.oracleText.replace(/\n/g, " / ")}`).join("\n")}

DECK-BUILDING RULE
${input.rules?.length ? `${input.rules.join("\n")}\n${input.splash?.length ? `This build splashes ${input.splash.join(", ")} using basic lands only (off-color dual lands are not allowed). Off-color cards in POOL are allowed by the rule and castable with those basics; favor ones with few off-color mana symbols.` : "This build stays in the commander's colors."}` : "- None"}

THEME
${input.theme || "- (none chosen)"}

PLAN
${input.plan?.trim() || "- (not given; build around the commander's text and the theme)"}

KNOWN COMBOS WITH THESE CARDS (Commander Spellbook)
${input.combos?.length ? input.combos.map((c) => `${c.cards.join(" + ")}: ${c.produces.slice(0, 2).join(", ")}`).join("\n") : "- not checked"}

POOL (the only cards you may choose)
${input.pool.map(line).join("\n")}`;
  return { system, user };
}
