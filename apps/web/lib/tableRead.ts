import type Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import { askStructured } from "./claude";
import { type AiResult, RULES, cardTexts, describeBoard } from "./coachAi";
import { getTuningModel, runCost } from "./models";
import { getScryfall } from "./scryfall";
import type { TableState } from "./table";

/**
 * The table read: when opponents put new cards on the battlefield, explain each one for this board in plain words,
 * rank the threats against the answers you hold, and say if something you hold is strong right now. For players who
 * don't know every card: what it does, what it changes, and what would beat it.
 */

export const TableReadSchema = z.object({
  notes: z
    .array(
      z.object({
        card: z.string().describe("The new card's exact name"),
        headline: z.string().describe("The one thing to remember about it, at most 12 words, as a warning or an action: 'Remove it at 0 life and they lose', 'Makes ten 1/1s each turn at 0 life', 'Harmless to you for now'"),
        plain: z.string().describe("What the card does, in one or two plain sentences, no rules jargon"),
        changes: z.string().describe("What it changes for this game and for the player, one or two sentences. Include any hidden catch, e.g. 'if this leaves while they're at 0 life, they lose'"),
        danger: z.enum(["low", "medium", "high"]).describe("How much it threatens the player or the table"),
        answer: z.string().describe("How and when it is best answered (with a card the player holds if one fits), or empty"),
      }),
    )
    .describe("One note per new card, in the order given"),
  threats: z
    .array(
      z.object({
        player: z.string().describe("The opponent's name as on the board"),
        threat: z.string().describe("Their most dangerous card or plan right now, one sentence"),
        answer: z.string().describe("Which card the player holds that answers it and when to use it, or 'nothing in hand yet'"),
      }),
    )
    .describe("Up to 3 biggest threats on the table, most dangerous first"),
  useNow: z.string().describe("If a card the player holds is unusually strong right now (it would win the game, knock a player out, or stop a lethal threat before it grows), say what and why in one sentence. Else empty."),
});
export type TableRead = z.infer<typeof TableReadSchema>;

/** Cards whose controller can be at 0 or less life without losing, or can't lose at all, while the card stays. */
const SAVES_FROM_LOSING = /don't lose the game for having 0 or less life|can't lose the game|cannot lose the game/i;

export interface TableReadResult extends AiResult<TableRead> {
  /** New cards whose leaving would make their controller lose at 0 or less life (Georgiou, Platinum Angel). */
  savesFromLosing: string[];
}

export async function askTableRead(
  input: { state: TableState; you: number; cardIds: number[]; log: string[]; modelId?: string },
  client?: Anthropic,
): Promise<TableReadResult> {
  const { state, you } = input;
  const fresh = state.players.flatMap((p) => p.battlefield.filter((c) => input.cardIds.includes(c.id)).map((c) => ({ c, owner: p })));
  if (!fresh.length) throw new Error("Those cards aren't on the battlefield any more.");
  const board = describeBoard(state, you);
  const texts = await cardTexts(board.names);
  const user = [
    "BOARD",
    board.text,
    "",
    "CARD TEXTS",
    texts || "(none found)",
    "",
    "RECENT LOG (oldest first)",
    input.log.slice(-30).join("\n") || "(empty)",
    "",
    "NEW CARDS OPPONENTS JUST PUT ONTO THE BATTLEFIELD",
    ...fresh.map(({ c, owner }) => `- ${c.name} (${owner.name})`),
    "",
    "THE PLAYER ASKS: I don't know every card. What do these new cards do, what do they change for this game, and how do I beat them? Which threats on the table matter most against what I hold? Is anything I hold strong right now?",
  ].join("\n");
  const model = getTuningModel(input.modelId);
  const r = await askStructured({ system: `${RULES}\nThe player is still learning cards: explain catches and interactions a new player would miss.`, user }, TableReadSchema, { ...model, effort: "low" }, client);
  let savesFromLosing: string[] = [];
  try {
    const { found } = await getScryfall().resolveNames([...new Set(fresh.map(({ c }) => c.name))]);
    savesFromLosing = [...found.values()].filter((c) => SAVES_FROM_LOSING.test(c.oracleText)).map((c) => c.name);
  } catch {
    /* the AI's note still says it */
  }
  return { data: r.data, model: r.model, cost: runCost(r.model, r.usage), savesFromLosing };
}
