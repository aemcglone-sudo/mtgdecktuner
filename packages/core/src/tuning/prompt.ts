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
  /** Protected cards with the reason, e.g. "Honden of Infinite Rage — Protect Shrines". */
  protectedLines?: string[];
  /** The player's own description of how the deck works. */
  plan?: string;
  /** Combos in the deck (Commander Spellbook), as "A + B + C: result". */
  combos?: string[];
}

const cardLine = (c: Card) => `${c.name} | ${c.manaCost || "no cost"} | MV ${c.cmc} | ${c.typeLine}\n  ${c.oracleText.replace(/\n/g, " / ")}`;

/**
 * Build the system and user prompts. Every number in them is computed by the app; card text is the
 * Scryfall oracle text already fetched. The model is asked only to choose and explain.
 */
export function buildTuningPrompt(input: TuningPromptInput): { system: string; user: string } {
  const needed = swapsNeeded(input.audit, input.preset);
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

The player's PLAN, when given, comes first: never cut cards that carry it out or that work with the commander's abilities.
Cuts should come from roles under SURPLUS, or from cards that do little for the plan or the commander. Do not cut lands unless Lands is under SURPLUS. Do not cut a role to below its target; the app re-checks every swap and rejects any that make a passing check fail.

Every swap must make progress on GAPS or SURPLUS:
- Fill a role listed under GAPS, and/or cut a card from a role listed under SURPLUS. The best swaps do both.
- Do not replace a card with one that fills the same role at a higher mana value; that is a downgrade and the app rejects it.
- Prefer adds that fill more than one role, especially ramp or removal on creatures or enchantments that work with the commander.
- When the average mana value is too high, prefer cutting expensive cards and adding cheaper ones.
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

NEVER CUT
${[...(input.keep ?? []), ...(input.protectedLines ?? [])].join("\n") || "- (none)"}
${input.avoid?.length ? `\nALREADY REJECTED BY THE USER (do not suggest again)\n${input.avoid.join("\n")}\n` : ""}
GAPS (computed by the app)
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
