import { aiConfig } from "./aiConfig";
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
        answer: z.string().describe("At most 20 words: which card the player holds can deal with it once it's on the battlefield (removal, bounce, a good blocker) and when, or empty. Never suggest countering it: it has already resolved."),
      }),
    )
    .describe("One note per new card, in the order given"),
  threats: z
    .array(
      z.object({
        player: z.string().describe("The opponent's name as on the board"),
        threat: z.string().describe("Their most dangerous card or plan right now, one sentence. Only cards on the battlefield or command zone now; never one that has left"),
        cards: z.array(z.string()).describe("Exact names of the cards on the battlefield this threat depends on"),
        answer: z.string().describe("At most 15 words: which card the player holds answers it and when, or 'nothing in hand yet'"),
      }),
    )
    .describe("Up to 3 biggest threats on the table, most dangerous first"),
  useNow: z.string().describe("EMPTY unless it's an emergency: a card the player holds would win the game or knock a player out right now, or a threat will be lethal or out of reach before the player's next chance. Then one sentence, at most 25 words. Never plan the player's turn (which land to play, what to cast, what to hold up): the Coach does that. When nothing is urgent, return an empty string, not 'nothing is urgent'."),
});
export type TableRead = z.infer<typeof TableReadSchema>;

/** Cards whose controller can be at 0 or less life without losing, or can't lose at all, while the card stays. */
const SAVES_FROM_LOSING = /don't lose the game for having 0 or less life|can't lose the game|cannot lose the game/i;

export interface TableReadResult extends AiResult<TableRead> {
  /** New cards whose leaving would make their controller lose at 0 or less life (Georgiou, Platinum Angel). */
  savesFromLosing: string[];
}

export async function askTableRead(
  input: { state: TableState; you: number; cardIds: number[]; log: string[]; modelId?: string; refresh?: boolean },
  client?: Anthropic,
): Promise<TableReadResult> {
  const { state, you } = input;
  const fresh = state.players.flatMap((p) => p.battlefield.filter((c) => input.cardIds.includes(c.id)).map((c) => ({ c, owner: p })));
  if (!fresh.length && !input.refresh) throw new Error("Those cards aren't on the battlefield any more.");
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
    input.log.slice(-15).join("\n") || "(empty)",
    "",
    ...(fresh.length
      ? [
          "NEW CARDS OPPONENTS JUST PUT ONTO THE BATTLEFIELD",
          ...fresh.map(({ c, owner }) => `- ${c.name} (${owner.name})`),
          "",
          "THE PLAYER ASKS: I don't know every card. What do these new cards do, what do they change for this game, and how do I beat them? Which threats on the table matter most against what I hold? Is anything I hold strong right now?",
        ]
      : ["A threat card just left the battlefield. Return no notes. THE PLAYER ASKS: Which threats on the table matter most now, against what I hold? Is anything I hold strong right now?"]),
  ].join("\n");
  // The table read runs many times a game, so on Anthropic it uses Haiku (about 20x cheaper than Sonnet) whatever model
  // you picked for other features. TABLE_READ_MODEL in .env.local overrides it.
  const model = aiConfig().provider === "anthropic" ? getTuningModel(process.env.TABLE_READ_MODEL || "claude-haiku-5-5") : getTuningModel(input.modelId);
  const r = await askStructured({ system: `${RULES}\nThe player is still learning cards: explain catches and interactions a new player would miss.
You only explain the opponents' cards and the threats. Another tool plans the player's turn, so never tell them what to cast, which land to play or what mana to hold up; that would contradict it.`, user }, TableReadSchema, { ...model, effort: "low" }, client);
  let savesFromLosing: string[] = [];
  try {
    const { found } = await getScryfall().resolveNames([...new Set(fresh.map(({ c }) => c.name))]);
    savesFromLosing = [...found.values()].filter((c) => SAVES_FROM_LOSING.test(c.oracleText)).map((c) => c.name);
  } catch {
    /* the AI's note still says it */
  }
  if (/^\s*(nothing|no)\b.*\b(urgent|pressing)/i.test(r.data.useNow)) r.data.useNow = "";
  return { data: r.data, model: r.model, cost: runCost(r.model, r.usage), savesFromLosing };
}
