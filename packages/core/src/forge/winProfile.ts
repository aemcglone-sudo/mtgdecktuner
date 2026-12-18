import type { GameExplanation, WinMethod } from "./story";

/** The routes a deck's wins took: the axes of the "how it wins" chart. */
export const WIN_AXES = [
  { id: "combat", label: "Combat", short: "Combat", hint: "attacking with creatures" },
  { id: "commander", label: "Commander damage", short: "Commander", hint: "21 damage from its commander" },
  { id: "burn", label: "Spells & abilities", short: "Spells", hint: "damage that wasn't from attacks" },
  { id: "drain", label: "Drain", short: "Drain", hint: "making opponents lose life" },
  { id: "combo", label: "Combo & alt win", short: "Combo", hint: "an infinite combo or a card that says it wins" },
  { id: "inevitable", label: "Poison & mill", short: "Poison/mill", hint: "poison counters or empty libraries" },
  { id: "survived", label: "Survived", short: "Survived", hint: "the other decks knocked each other out" },
] as const;

export type WinAxis = (typeof WIN_AXES)[number]["id"];

export interface WinProfile {
  wins: number;
  /** Share of wins (0..1) per route. A win split across routes (mixed damage) counts partly toward each. Sums to 1 when there are wins. */
  share: Record<WinAxis, number>;
  /** Wins per route (fractional for split wins). */
  count: Record<WinAxis, number>;
}

const SINGLE: Partial<Record<WinMethod, WinAxis>> = {
  "combat damage": "combat",
  "commander damage": "commander",
  "non-combat damage": "burn",
  "life drain": "drain",
  combo: "combo",
  "alternate win": "combo",
  poison: "inevitable",
  decking: "inevitable",
  "knocked each other out": "survived",
  "last one standing": "survived",
};

const empty = (): Record<WinAxis, number> => Object.fromEntries(WIN_AXES.map((a) => [a.id, 0])) as Record<WinAxis, number>;

/** How a deck's wins split across routes, from its explained games. */
export function winProfile(games: GameExplanation[]): WinProfile {
  const count = empty();
  let wins = 0;
  for (const g of games) {
    if (g.result !== "won" || !g.method) continue;
    wins++;
    const one = SINGLE[g.method];
    if (one) {
      count[one] += 1;
      continue;
    }
    // Mixed damage, or finishing a worn-down table: split by what it dealt.
    const combat = Math.max(0, g.dealt.combat);
    const burn = Math.max(0, g.dealt.total - g.dealt.combat - g.dealt.drain);
    const drain = Math.max(0, g.dealt.drain);
    const sum = combat + burn + drain;
    if (!sum) {
      count[g.method === "finished the table" ? "survived" : "combat"] += 1;
      continue;
    }
    count.combat += combat / sum;
    count.burn += burn / sum;
    count.drain += drain / sum;
  }
  const share = empty();
  if (wins) for (const a of WIN_AXES) share[a.id] = count[a.id] / wins;
  return { wins, share, count };
}

/** Sum several profiles (several runs or versions) into one. */
export function combineProfiles(ps: WinProfile[]): WinProfile {
  const count = empty();
  let wins = 0;
  for (const p of ps) {
    wins += p.wins;
    for (const a of WIN_AXES) count[a.id] += p.count[a.id];
  }
  const share = empty();
  if (wins) for (const a of WIN_AXES) share[a.id] = count[a.id] / wins;
  return { wins, count, share };
}
