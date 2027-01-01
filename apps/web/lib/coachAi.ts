import type Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import type { Card, GameRecord, GameReview } from "@commander-tuner/core";
import { askStructured } from "./claude";
import { getTuningModel, runCost } from "./models";
import { getScryfall } from "./scryfall";
import type { TableCard, TableState } from "./table";

/**
 * Claude as a second opinion on the play table, only when you ask: "Why?" about the current spot, and a written review
 * after the game. The rule-based Coach (packages/core/src/advice) stays the default; this explains it or disagrees.
 */

export const CoachWhySchema = z.object({
  verdict: z.enum(["agree", "differ", "no_advice"]).describe("agree: the Coach's advice is right. differ: you'd play it differently. no_advice: the Coach said nothing"),
  explanation: z.string().describe("Why, in 2 to 5 short sentences of plain English. Name cards exactly as on the board."),
  instead: z.string().describe("If you differ or the Coach said nothing: the play you'd make, in one sentence. Else empty."),
  watchOut: z.string().describe("One thing on the board to keep an eye on (a threat, a trick, a lethal swing), or empty"),
});
export type CoachWhy = z.infer<typeof CoachWhySchema>;

export const WinPlanSchema = z.object({
  outlook: z.enum(["winning", "ahead", "even", "behind", "long_shot"]).describe("Where the player stands in the race to win"),
  summary: z.string().describe("Two sentences: where the player stands and the one idea that wins from here"),
  route: z.string().describe("The most likely way this player wins from this board, naming the exact cards (on the board, in hand, or still in the library to find): combat, a combo, commander damage, alternate win, outlasting… 2 to 4 sentences"),
  steps: z
    .array(z.object({ when: z.string().describe("'This turn', 'Next turn', 'Over the next few turns', or a condition like 'Once Rhystic Study is gone'"), what: z.string().describe("What to do, one sentence, naming cards") }))
    .describe("2 to 5 steps in order"),
  stopThem: z
    .array(z.object({ player: z.string().describe("Opponent's name as on the board"), why: z.string().describe("What of theirs would stop the player's plan or win first, one sentence"), answer: z.string().describe("How to deal with it (a card in hand or library, a block, a timing), or 'nothing yet: play around it'") }))
    .describe("Up to 3 opponents or cards standing in the way, most dangerous first"),
  backup: z.string().describe("A second way to win if the main route fails, one or two sentences, or empty"),
  dontDo: z.string().describe("The mistake that would lose this game from here, one sentence, or empty"),
});
export type WinPlan = z.infer<typeof WinPlanSchema>;

export const ClaudeReviewSchema = z.object({
  summary: z.string().describe("Two or three sentences on how the game went"),
  wellDone: z.array(z.string()).describe("Up to 3 things the player did well, each one sentence"),
  turningPoints: z.array(z.object({ turn: z.number().describe("The player's turn number"), what: z.string().describe("What happened and why it mattered, one or two sentences") })).describe("Up to 4 moments that decided the game"),
  tryNext: z.array(z.string()).describe("Up to 3 concrete things to try next game, most important first"),
});
export type ClaudeReview = z.infer<typeof ClaudeReviewSchema>;

export interface AiResult<T> {
  data: T;
  model: string;
  cost?: number;
}

export const RULES = `You are an expert Magic: The Gathering Commander coach sitting next to a player during a casual 4-player game (the first mulligan is free).
Be concrete and brief. Use only what you are given: the board, the hands you can see, the card texts and the log. Never invent cards or abilities.
Opponents' hands are hidden. Plain English, no jargon the player wouldn't know, no markdown.`;

/** Rules text for every card name, from the Scryfall cache (tokens and unknown names are skipped). */
export async function cardTexts(names: string[]): Promise<string> {
  const unique = [...new Set(names.filter(Boolean))].slice(0, 150);
  let found = new Map<string, Card>();
  try {
    found = (await getScryfall().resolveNames(unique)).found;
  } catch {
    /* card texts are a help, not a must */
  }
  return [...found.values()]
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((c) => `${c.name} ${c.manaCost || ""} | ${c.typeLine} | ${c.oracleText.replace(/\s+/g, " ").slice(0, 500)}`)
    .join("\n");
}

function cardLine(c: TableCard, byId: Map<number, string>): string {
  const bits = [c.name];
  if (c.creature && c.power != null) bits.push(`${c.power}/${c.toughness}${c.damage ? ` (${c.damage} damage)` : ""}`);
  if (c.tapped) bits.push("tapped");
  if (c.sick) bits.push("summoning sick");
  if (c.attacking) bits.push("attacking");
  if (c.blocking?.length) bits.push(`blocking ${c.blocking.map((id) => byId.get(id) ?? "?").join(", ")}`);
  if (c.keywords?.length) bits.push(c.keywords.join(", "));
  if (c.counters && Object.keys(c.counters).length) bits.push(Object.entries(c.counters).map(([k, n]) => `${n} ${k}`).join(", ") + " counters");
  if (c.attachedTo != null) bits.push(`attached to ${byId.get(c.attachedTo) ?? "?"}`);
  if (c.token) bits.push("token");
  if (c.commander) bits.push("commander");
  return bits.join(", ");
}

/** The table as plain text, from your seat (`you`). */
export function describeBoard(state: TableState, you: number): { text: string; names: string[] } {
  const names: string[] = [];
  const byId = new Map<number, string>();
  for (const p of state.players) for (const c of [...p.battlefield, ...p.hand]) byId.set(c.id, c.name);
  const name = (pid: number | null) => (pid == null ? "nobody" : pid === you ? "You" : (state.players.find((p) => p.id === pid)?.name ?? `Player ${pid + 1}`));
  const lines = [`Turn ${state.turn}, ${state.phase ?? "unknown phase"}. Active player: ${name(state.activePlayer)}. Priority: ${name(state.priorityPlayer)}.`];
  for (const p of [...state.players].sort((a, b) => (a.id === you ? -1 : b.id === you ? 1 : 0))) {
    const mine = p.id === you;
    lines.push("", `${mine ? "YOU" : p.name}${p.lost ? " (out of the game)" : ""}: life ${p.life}${p.poison ? `, poison ${p.poison}` : ""}${p.counters && Object.keys(p.counters).length ? `, ${Object.entries(p.counters).map(([k, n]) => `${n} ${k}`).join(", ")}` : ""}, library ${p.library}, hand ${p.hand.length || p.handCount || 0}`);
    if (mine && p.hand.length) lines.push(`  Hand: ${p.hand.map((c) => c.name).join("; ")}`);
    if (mine && p.libraryTop) lines.push(`  Top of library (you may look): ${p.libraryTop.name}`);
    if (mine && p.manaPool && Object.values(p.manaPool).some(Boolean)) lines.push(`  Floating mana: ${Object.entries(p.manaPool).filter(([, n]) => n).map(([k, n]) => `${n} ${k}`).join(", ")}`);
    if (mine && p.maxLandPlays != null) lines.push(`  Lands played this turn: ${p.landsPlayed ?? 0} of ${p.maxLandPlays}`);
    if (p.command.length) lines.push(`  Command zone: ${p.command.map((c) => c.name).join("; ")}`);
    if (p.commanders.length) lines.push(`  Commander casts: ${p.commanders.map((c) => `${c.name} ${c.casts}`).join(", ")}`);
    const lands = p.battlefield.filter((c) => c.land);
    const rest = p.battlefield.filter((c) => !c.land && c.attachedTo == null);
    const attached = p.battlefield.filter((c) => !c.land && c.attachedTo != null);
    if (lands.length) lines.push(`  Lands (${lands.length}, ${lands.filter((c) => !c.tapped).length} untapped): ${lands.map((c) => c.name + (c.tapped ? " (tapped)" : "")).join("; ")}`);
    for (const c of [...rest, ...attached]) lines.push(`  - ${cardLine(c, byId)}`);
    if (p.graveyard.length) lines.push(`  Graveyard: ${p.graveyard.map((c) => c.name).join("; ")}`);
    if (p.exile.length) lines.push(`  Exile: ${p.exile.map((c) => c.name).join("; ")}`);
    if (p.commanderDamage.length) lines.push(`  Commander damage taken: ${p.commanderDamage.map((d) => `${d.amount} from ${d.from}`).join(", ")}`);
    names.push(...p.battlefield.map((c) => c.name), ...p.command.map((c) => c.name), ...p.graveyard.map((c) => c.name));
    if (mine) names.push(...p.hand.map((c) => c.name), ...(p.libraryTop ? [p.libraryTop.name] : []));
  }
  if (state.stack.length) {
    lines.push("", "Stack (top first):", ...state.stack.map((s) => `  - ${name(s.player)}: ${s.text}`));
    names.push(...state.stack.map((s) => s.card ?? "").filter(Boolean));
  }
  return { text: lines.join("\n"), names };
}

/** "Why?": Claude explains the Coach's advice for this exact spot, or offers a better play. */
export async function askCoachWhy(
  input: { state: TableState; you: number; coachSays: string; prompt?: string; question?: string; log: string[]; plan?: string; modelId?: string },
  client?: Anthropic,
): Promise<AiResult<CoachWhy>> {
  const board = describeBoard(input.state, input.you);
  const texts = await cardTexts(board.names);
  const user = [
    "BOARD",
    board.text,
    "",
    "CARD TEXTS",
    texts || "(none found)",
    "",
    input.plan ? `THE PLAYER'S DECK PLAN\n${input.plan}\n` : "",
    "RECENT LOG (oldest first)",
    input.log.slice(-40).join("\n") || "(empty)",
    "",
    input.prompt ? `THE GAME IS ASKING THE PLAYER: ${input.prompt}\n` : "",
    "WHAT THE COACH SAYS NOW",
    input.coachSays.trim() || "(nothing)",
    "",
    input.question?.trim() ? `THE PLAYER ASKS: ${input.question.trim()}` : "THE PLAYER ASKS: Why is this the right play here? Is there a better one?",
  ].join("\n");
  const model = getTuningModel(input.modelId);
  // A quick answer mid-game: low effort keeps the wait short.
  const r = await askStructured({ system: RULES, user }, CoachWhySchema, { ...model, effort: "low" }, client);
  return { data: r.data, model: r.model, cost: runCost(r.model, r.usage) };
}

/** "How do I win from here?": a route to victory for this board, the steps, and who stands in the way. */
export async function askWinPlan(
  input: { state: TableState; you: number; library: string[]; log: string[]; plan?: string; modelId?: string },
  client?: Anthropic,
): Promise<AiResult<WinPlan>> {
  const board = describeBoard(input.state, input.you);
  // Card texts for the board and hand, plus the library cards most likely to matter (the AI still sees every name).
  const texts = await cardTexts([...board.names, ...input.library.slice(0, 60)]);
  const user = [
    "BOARD",
    board.text,
    "",
    "CARDS STILL IN THE PLAYER'S LIBRARY (their decklist minus every card seen; order unknown)",
    input.library.join(", ") || "(unknown)",
    "",
    "CARD TEXTS",
    texts || "(none found)",
    "",
    input.plan ? `THE PLAYER'S DECK PLAN\n${input.plan}\n` : "",
    "RECENT LOG (oldest first)",
    input.log.slice(-40).join("\n") || "(empty)",
    "",
    "THE PLAYER ASKS: How can I win this game from here? Give me the most realistic route, using what's on the board, in my hand and what I can still draw or tutor for, and tell me who or what stands in my way. Be honest if I'm far behind.",
  ].join("\n");
  const model = getTuningModel(input.modelId);
  const r = await askStructured({ system: RULES, user }, WinPlanSchema, { ...model, effort: "medium" }, client);
  return { data: r.data, model: r.model, cost: runCost(r.model, r.usage) };
}

/** A written review after the game, from the recorded decisions, the rule-based review and the log. */
export async function askGameReview(
  input: { record: GameRecord; review: GameReview; log: string[]; deckName?: string; plan?: string; modelId?: string },
  client?: Anthropic,
): Promise<AiResult<ClaudeReview>> {
  const { record, review } = input;
  const names = [...new Set([...record.drawn, ...record.cast.map((c) => c.name)])];
  const texts = await cardTexts(names);
  const user = [
    `The game is over. ${record.won === true ? "The player won." : record.won === false ? "The player lost." : "No winner is known."} The player took ${record.turns} turns.`,
    input.deckName ? `Deck: ${input.deckName}` : "",
    input.plan ? `DECK PLAN\n${input.plan}` : "",
    "",
    "THE APP'S RULE-BASED REVIEW (the Coach can be wrong; a difference is not always a mistake)",
    JSON.stringify({ headline: review.headline, agreed: review.agreed, total: review.total, items: review.items, landDrops: review.landDrops, lessons: review.lessons, plan: review.plan }),
    "",
    "WHAT THE PLAYER DID (turn numbers are the player's turns)",
    JSON.stringify({ keeps: record.keeps, plays: record.plays, attacks: record.attacks, blocks: record.blocks, cast: record.cast, life: record.life }),
    "",
    "CARD TEXTS",
    texts || "(none found)",
    "",
    "GAME LOG (oldest first)",
    input.log.slice(-400).join("\n"),
    "",
    "Write a review for the player: how it went, what they did well, the turning points, and what to try next game. Be honest and specific; tie each point to a turn or a card.",
  ].join("\n");
  const r = await askStructured({ system: RULES, user }, ClaudeReviewSchema, getTuningModel(input.modelId), client);
  return { data: r.data, model: r.model, cost: runCost(r.model, r.usage) };
}
