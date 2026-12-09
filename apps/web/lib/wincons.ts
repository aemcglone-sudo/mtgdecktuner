import type Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import { type WinCon, isVerified, stripReminder, suggestWinCons, winConLines, winConProtection } from "@commander-tuner/core";
import type { DeckRow, StoredSettings } from "./decks";
import { analysisJob } from "./jobs";
import { askStructured } from "./claude";
import { getTuningModel } from "./models";

/** How the deck can win, worked out from its cards (fast, no Claude). */
export async function appWinCons(deck: DeckRow): Promise<WinCon[]> {
  const a = await analysisJob(deck).promise;
  return suggestWinCons(a.entries, a.audit.combos);
}

const WinConsSchema = z.object({
  winCons: z
    .array(
      z.object({
        kind: z.enum(["strategy", "finish"]).describe("'strategy': what the deck is built to do every game (engine, payoffs, how that closes). 'finish': one specific way a game ends (a combo, an alternate win, combat)."),
        title: z.string().describe("Short name, e.g. 'Make the table draw, profit from every draw' or 'Combo: Faerie Mastermind + Smothering Tithe + Bard'."),
        how: z.string().describe("1-4 sentences in plain words. For a strategy: what the deck does each game, which cards make it happen, what the payoffs give, and how that turns into a win (name combos or finishers that fit)."),
        keyCards: z.array(z.string()).describe("Exact names of deck cards this plan depends on."),
        finishers: z.array(z.string()).describe("The 1-4 of those key cards that actually close the game (protected even when this is only a backup plan)."),
        strength: z.enum(["strong", "some", "a little"]).describe("How much of the deck is built for this plan."),
      }),
    )
    .describe("First the deck's strategy (1-2 entries of kind 'strategy', the most built-for first), then 1-4 specific finishes."),
});

/** Ask Claude to read the whole list and describe how it can win; key cards are checked against the deck. */
export async function claudeWinCons(deck: DeckRow, opts: { model?: string; client?: Anthropic } = {}): Promise<WinCon[]> {
  const a = await analysisJob(deck).promise;
  const cards = a.entries.filter(isVerified);
  const lines = cards
    .filter((e) => !/\bBasic\b/.test(e.card.typeLine))
    .map((e) => `${e.isCommander ? "COMMANDER " : ""}${e.quantity > 1 ? `${e.quantity}x ` : ""}${e.card.name} | ${e.card.typeLine} | ${stripReminder(e.card.oracleText).replace(/\n/g, " / ")}`);
  const basics = cards.filter((e) => /\bBasic\b/.test(e.card.typeLine)).map((e) => `${e.quantity} ${e.card.name}`);
  const prompt = {
    system:
      "You are an experienced Commander (EDH) player. Read a decklist and explain how it is meant to win. Start with the strategy: the spirit of the deck, what it is built to do every game (the theme its commander and payoff cards share, how it gets ahead, what it gets paid in), and how that closes the game. Combos are usually finishers inside a strategy, not the strategy itself: name them as ways the strategy closes, and list them separately as finishes. Base every claim on the card text given; name only cards from the list. Prefer what the deck is clearly built around (many copies, tutors, synergies) over incidental options. Say plainly when a plan depends on filling the graveyard, emptying the library, assembling a combo, or combat.",
    user: `DECKLIST (card | type | rules text)\n${lines.join("\n")}${basics.length ? `\nBasic lands: ${basics.join(", ")}` : ""}${deck.settings.plan?.trim() ? `\n\nTHE PLAYER'S NOTES\n${deck.settings.plan.trim()}` : ""}`,
  };
  const r = await askStructured(prompt, WinConsSchema, getTuningModel(opts.model), opts.client);
  const byLower = new Map(cards.map((e) => [e.card.name.toLowerCase(), e.card.name]));
  return r.data.winCons.map((w, i) => ({
    id: `claude:${i}:${w.title}`,
    title: w.title,
    how: w.how,
    keyCards: [...new Set(w.keyCards.map((n) => byLower.get(n.toLowerCase())).filter((n): n is string => !!n))],
    finishers: [...new Set(w.finishers.map((n) => byLower.get(n.toLowerCase())).filter((n): n is string => !!n))],
    kind: w.kind ?? ("finish" as const),
    strength: w.strength,
    source: "claude" as const,
  }));
}

/** The plan Claude must follow when tuning: your notes plus the win conditions you chose. */
export function planText(settings: StoredSettings): string | undefined {
  const parts = [settings.plan?.trim(), settings.winCons?.length ? `How this deck wins (chosen by the player). Build toward the PRIMARY plan: it gets new cards and slots first. Keep BACKUP plans possible, but never add cards just for them:\n${winConLines(settings.winCons).join("\n")}` : ""].filter(Boolean);
  return parts.length ? parts.join("\n\n") : undefined;
}

/** Cards the chosen win conditions protect, with the reason: all of the primary plan's key cards, a backup's finishers. */
export function winConCards(settings: StoredSettings): Array<[card: string, why: string]> {
  return winConProtection(settings.winCons ?? []);
}
