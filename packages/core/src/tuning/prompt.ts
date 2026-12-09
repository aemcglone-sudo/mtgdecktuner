import type { Card, ResolvedEntry } from "../types";
import type { AuditReport } from "../audit/audit";
import type { BracketPreset } from "../brackets/presets";
import { ROLE_LABELS } from "../audit/roles";
import type { ValidationResult } from "../validate/validate";
import { type Candidate, roleGaps, swapsNeeded } from "./candidates";

export const SWAP_ROLES = ["land", "ramp", "draw", "removal", "wipe", "protection", "tutor", "wincon", "curve", "synergy"] as const;

export interface TuningPromptInput {
  commanders: Card[];
  entries: ResolvedEntry[];
  audit: AuditReport;
  preset: BracketPreset;
  candidates: Candidate[];
  /** Cards that must not be cut (staples and the user's Keep list). */
  keep?: string[];
  /** Swaps to avoid repeating (e.g. ones the user rejected before), as "cut -> add". */
  avoid?: string[];
  /** Every swap tried on this deck before and what happened, one line each. */
  history?: string[];
  /** Protected cards with the reason, e.g. "Honden of Infinite Rage — Protect Shrines". */
  protectedLines?: string[];
  /** The player's own description of how the deck works. */
  plan?: string;
  /** Combos in the deck (Commander Spellbook), as "A + B + C: result". */
  combos?: string[];
  /** Combos one card away; the completing card is in [brackets] and is among the candidates. */
  nearCombos?: string[];
  /** Evidence from simulated games (computed by the app from Forge logs). */
  simulation?: SimEvidence;
}

export interface SimEvidence {
  /** e.g. "8 games at a 4-player table, won 1". */
  summary: string;
  /** Problems seen, as "Title: detail". */
  problems: string[];
  /** Cards that did the work in wins (avoid cutting). */
  keyCards: string[];
  /** Games behind this evidence (pooled runs included). */
  games: number;
  /** Enough games to act on (RELIABLE_GAMES or more). Otherwise the games are context only. */
  reliable: boolean;
  /** Drawn but discarded unused at hand size twice or more: real evidence of a card that doesn't fit. */
  stuckCards: string[];
  /** Never cast in any game (weak: may simply never have been drawn); tiebreaker only. Reactive and combo cards are left out. */
  unusedCards: string[];
  /** Opponent cards that hurt this deck most (answers to these are valuable). */
  threats: string[];
  /** Swaps worth proposing for these problems, on top of role gaps. */
  minSwaps: number;
  /** How the AI used the chosen win conditions' key cards, one line per card. */
  planUsage?: string[];
}

/** Forge's AI often plays an engine or alternate win badly; say so, so losses aren't blamed on the plan. */
const planUsageSection = (sim: SimEvidence) =>
  sim.planUsage?.length
    ? `THE PLAYER'S WIN CONDITIONS IN THESE GAMES (Forge's AI chose when to play these; it often plays engines and alternate wins poorly)
${sim.planUsage.map((l) => `- ${l}`).join("\n")}
If these were rarely cast or mostly discarded, the AI did not carry out the plan: do not read the results as a verdict on it, and do not shift the deck toward a different plan.
`
    : "";

const cardLine = (c: Card) => `${c.name} | ${c.manaCost || "no cost"} | MV ${c.cmc} | ${c.typeLine}\n  ${c.oracleText.replace(/\n/g, " / ")}`;

/**
 * Build the system and user prompts. Every number in them is computed by the app; card text is the
 * Scryfall oracle text already fetched. The model is asked only to choose and explain.
 */
export function buildTuningPrompt(input: TuningPromptInput): { system: string; user: string } {
  const needed = Math.max(swapsNeeded(input.audit, input.preset), input.simulation?.minSwaps ?? 0);
  const { needs, surpluses } = roleGaps(input.audit, input.preset);

  const system = `You help tune a Magic: The Gathering Commander deck for ${input.preset.name}.

Hard rules:
- Every "add" must be copied exactly from the CANDIDATES list. Never suggest a card that is not in that list, even if you know a better one. The app rejects anything else.
- Every "cut" must be copied exactly from the DECK list. Never cut a commander or any card under NEVER CUT.
- Each swap is one card out, one card in.
- Use only the card text provided here. Do not rely on memory for what a card does.
- "quote" must be a phrase copied word for word from the added card's text in CANDIDATES that shows why it fits (or an empty string).
- Do not state counts, totals, percentages or averages. The app computes and shows all numbers.
- Respect the bracket: no mass land denial, no extra-turn chains, no new two-card infinite combos, and stay within the Game Changer cap (candidates have already been filtered for this).

Mana for splash colors (a deck rule such as Rulebreaker lets cards outside the commander's colors in; they are paid for with basics of that type, basic-land fetchers, and any-color lands or rocks):
- Never cut a basic land or a fixing source of a splash color listed as SHORT under MANA.
- When MANA lists a NARROW splash color, you may cut its only card(s) to simplify the mana, unless they are under NEVER CUT or central to the PLAN; say so in the reason.
- Prefer fixing that makes any color, or fetches basics, over sources tied to the commander's color identity (those never help a splash).

The player's PLAN, when given, comes first: never cut cards that carry it out or that work with the commander's abilities.
Cuts should come from roles under SURPLUS, or from cards that do little for the plan or the commander. Do not cut lands unless Lands is under SURPLUS. Do not cut a role to below its target; the app re-checks every swap and rejects any that make a passing check fail.

Every swap must make progress on GAPS or SURPLUS:
- Fill a role listed under GAPS, and/or cut a card from a role listed under SURPLUS. The best swaps do both.
- Do not replace a card with one that fills the same role at a higher mana value; that is a downgrade and the app rejects it.
- Prefer adds that fill more than one role, especially ramp or removal on creatures or enchantments that work with the commander.
- When the average mana value is too high, prefer cutting expensive cards and adding cheaper ones.
${input.simulation ? `
SIMULATED GAMES, when given, are evidence from AI-played games of this exact list:
- When they are marked TOO FEW TO TRUST, do not make any swap because of them: follow the deck checks only.
- Otherwise, swaps that address a listed PROBLEM count as progress even when no role is under GAPS.
- STUCK IN HAND cards were drawn and thrown away unused: good cuts. Never cut cards listed as DID THE WORK.
- NEVER CAST is weak evidence (those cards may simply not have been drawn): use it only to choose between cuts that are otherwise equal, never as the reason for a swap.
- Answers to the listed THREATS are valuable adds, but only from CANDIDATES.
- Mention the simulation in a swap's reason only when it motivated that swap.
` : ""}SWAP HISTORY, when given, is what was already tried on this deck. Be consistent with it: never add back a card that was cut and stayed out, never cut a card that was added and kept, and never repeat a swap that was undone or rejected, unless the SIMULATED GAMES show a clearly new reason (say so in the reason). The app blocks such swaps.
Every swap must say what it fixes in "fixes": the title of a PROBLEM from SIMULATED GAMES, or the name of a check from GAPS, MANA or OTHER FAILING OR FLAGGED CHECKS. If a swap fixes none of these, write "none" (such swaps should be rare and clearly better).
The app computed that closing these gaps takes about ${needed} swaps. Propose at least ${needed} and at most ${needed + 4} swaps, best first. Give each a short, specific reason.`;

  const gapLines = needs.length
    ? needs.map((n) => `- ${n.label}: ${n.current} now, target ${n.target}${n.short ? ` (short by ${n.short})` : ""}`).join("\n")
    : "- No role is below its minimum. Suggest efficiency upgrades only where clearly better.";
  const surplusLines = surpluses.length ? surpluses.map((s) => `- ${s.label}: ${s.current} now, target ${s.target} (over by ${s.over})`).join("\n") : "- None";
  const otherChecks = input.audit.checks
    .filter((c) => c.status === "fail" || c.status === "warn")
    .map((c) => `- ${c.label}: ${c.value} (target ${c.target})${c.note ? ` — ${c.note}` : ""}`)
    .join("\n");

  const roleOf = new Map(input.audit.cards.map((c) => [c.name, c.classification.roles]));
  const deck = input.entries
    .filter((e) => !e.isCommander && e.card)
    .map((e) => {
      const roles = (roleOf.get(e.card!.name) ?? []).map((r) => ROLE_LABELS[r]).join(", ") || "Other";
      return `${e.quantity > 1 ? `${e.quantity}x ` : ""}${cardLine(e.card!)}\n  roles: ${roles}`;
    })
    .join("\n");
  const cands = input.candidates
    .map((c) => `${cardLine(c.card)}\n  found for: ${c.roles.map((r) => ROLE_LABELS[r]).join(", ")}${c.card.gameChanger ? " | Game Changer" : ""}`)
    .join("\n");

  const user = `COMMANDER
${input.commanders.map(cardLine).join("\n")}

PLAYER'S PLAN FOR THIS DECK
${input.plan?.trim() || "- (not given; infer it from the commander and the deck)"}

COMBOS IN THE DECK (Commander Spellbook)
${input.combos?.length ? input.combos.join("\n") : "- None found"}
${input.nearCombos?.length ? `\nCOMBOS ONE CARD AWAY (Commander Spellbook; the card in [brackets] completes it and is among the candidates)\n${input.nearCombos.join("\n")}\nAdd one only if the combo fits the player's PRIMARY plan (or clearly strengthens how the deck closes games); never just because it is a combo.\n` : ""}
NEVER CUT
${[...(input.keep ?? []), ...(input.protectedLines ?? [])].join("\n") || "- (none)"}
${input.avoid?.length ? `\nALREADY REJECTED BY THE USER (do not suggest again)\n${input.avoid.join("\n")}\n` : ""}${input.history?.length ? `\nSWAP HISTORY (oldest first)\n${input.history.join("\n")}\n` : ""}
${
  input.simulation
    ? input.simulation.reliable
      ? `SIMULATED GAMES (Forge AI vs AI, counted by the app)
${input.simulation.summary}
PROBLEMS
${input.simulation.problems.map((p) => `- ${p}`).join("\n") || "- None stood out"}
DID THE WORK
${input.simulation.keyCards.join(", ") || "- (none identified)"}
STUCK IN HAND (drawn, then discarded unused at hand size twice or more)
${input.simulation.stuckCards.join(", ") || "- (none)"}
NEVER CAST (weak evidence: tiebreaker only; reactive cards and combo pieces are left out)
${input.simulation.unusedCards.join(", ") || "- (none)"}
THREATS (opponent cards that dealt it the most damage)
${input.simulation.threats.join(", ") || "- (none)"}
${planUsageSection(input.simulation)}
`
      : `SIMULATED GAMES: TOO FEW TO TRUST (${input.simulation.games} games; the app needs 16 or more before acting on them)
${input.simulation.summary}
Do not make any swap because of these games. For context only:
${input.simulation.problems.map((p) => `- ${p}`).join("\n") || "- None stood out"}
DID THE WORK (still never cut these)
${input.simulation.keyCards.join(", ") || "- (none identified)"}
${planUsageSection(input.simulation)}
`
    : ""
}${manaSection(input.audit)}GAPS (computed by the app)
${gapLines}

SURPLUS (computed by the app)
${surplusLines}

OTHER FAILING OR FLAGGED CHECKS
${otherChecks || "- None"}

DECK (the 99, with the roles the app assigned)
${deck}

CANDIDATES (the only cards you may add)
${cands}`;
  return { system, user };
}

export interface FinalGate {
  ready: boolean;
  problems: string[];
}

/** A list is presented as final only if it passes size, legality/identity and the Game Changer cap. */
export function finalListGate(validation: ValidationResult, audit: AuditReport): FinalGate {
  const problems: string[] = [];
  if (validation.sizeDelta !== 0) problems.push(`${validation.totalCards} cards (needs ${validation.expectedSize})`);
  for (const i of validation.issues) if (i.severity === "error" && i.code !== "deck-size") problems.push(i.message);
  const gc = audit.checks.find((c) => c.id === "gameChangers");
  if (gc?.status === "fail") problems.push(`Game Changers ${gc.value} (cap ${gc.target})`);
  return { ready: problems.length === 0, problems };
}

/** The splash colors and their sources, as computed by the audit (empty when the deck has no splash). */
function manaSection(audit: AuditReport): string {
  const splashes = audit.colors.filter((c) => c.splash);
  if (!splashes.length) return "";
  const narrow = new Set(audit.checks.find((c) => c.id === "splashNarrow" && c.status === "warn") ? splashes.filter((c) => (c.cardsNeeding ?? 0) <= 2 && c.pips <= 2).map((c) => c.color) : []);
  const lines = splashes.map((c) => {
    const tags = [c.allSources < (c.recommended ?? 0) ? "SHORT" : "", narrow.has(c.color) ? "NARROW" : ""].filter(Boolean).join(", ");
    return `- ${c.color}${tags ? ` [${tags}]` : ""}: ${c.cardsNeeding ?? 0} card(s) need it (${c.pips} pips; most on one card ${c.maxPips}); ${c.allSources} sources (about ${c.recommended} needed), ${c.dedicated ?? 0} serve no other splash color; ${c.basics ?? 0} basics, ${c.fetchers ?? 0} source(s) that fetch basics. Cards: ${c.pipCards.map((r) => r.name).join(", ")}`;
  });
  return `MANA: SPLASH COLORS (computed by the app)\n${lines.join("\n")}\n\n`;
}
