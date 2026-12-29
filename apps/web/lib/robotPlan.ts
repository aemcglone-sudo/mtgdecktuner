import { appendFileSync } from "node:fs";
import { z } from "zod";
import { forgeCardName, type ResolvedEntry } from "@commander-tuner/core";
import { aiConfig } from "./aiConfig";
import { askStructured } from "./claude";
import { getDb } from "./db";
import { getTuningModel } from "./models";

/**
 * Deck plans for robot opponents: the AI reads a robot's deck once (per deck version) and writes which cards to
 * cast first, which to hold until they're worth it (wipes, big removal, combo pieces), and what an opening hand
 * needs. The game bridge (forge-bridge/src/ct/bridge/Robots.java) follows them; Forge's AI decides the rest.
 */

/** The board checks the bridge understands for deck plans. Keep in sync with Robots.java. */
const PLAN_CONDITIONS = ["always", "oppCreaturesAtLeast", "oppCreaturesAtMost", "oppBiggestPowerAtLeast", "myCreaturesAtLeast", "myCreaturesAtMost", "handAtLeast", "handAtMost", "myLifeAtMost", "oppLifeAtMost", "walkersAtLeast", "turnAtLeast", "landsAtLeast"];
const COND_RE = new RegExp(`^(${PLAN_CONDITIONS.join("|")})(:\\d+)?$`);

export const RobotPlanSchema = z.object({
  summary: z.string().describe("One or two sentences: how this deck wins and what it must do first"),
  keyCards: z.array(z.object({ card: z.string(), priority: z.number().describe("1 to 10, higher cast first") })).describe("Up to 15 cards to cast as soon as they can be: engines, the commander's best enablers, the win cards"),
  hold: z
    .array(z.object({ card: z.string(), until: z.array(z.string()).describe("All must hold before casting it on its own turn; only the listed checks"), why: z.string().describe("Up to 12 words") }))
    .describe("Up to 12 cards to hold back until they're worth it (board wipes until opponents have more creatures, finishers until lethal is near). Never hold ramp or card draw."),
  mulligan: z.object({
    minLands: z.number(),
    maxLands: z.number(),
    wantAny: z.array(z.string()).describe("Up to 10 cards that make a 7-card hand a keep when the lands are in range"),
  }),
});
export type RobotPlan = z.infer<typeof RobotPlanSchema>;

const SYSTEM = `You are an expert Commander player writing a game plan for a computer opponent, so it plays its deck with purpose instead of casting whatever looks best this turn.
Use only cards from the DECK list, names copied exactly.
- keyCards: what to cast first when it can (engines, the commander's best enablers, win cards). Leave out lands.
- hold: cards to keep in hand until they're worth it. Board wipes: hold until opponents have several more creatures than the robot (e.g. oppCreaturesAtLeast:5 and myCreaturesAtMost:2). Finishers or overrun effects: hold until enough creatures or low opponent life. Never hold ramp, card draw or cheap creatures.
- mulligan: the land range a keepable 7-card hand has (usually 2-5) and cards that make a hand a keep.
Checks for "until" (N is a whole number): always, oppCreaturesAtLeast:N, oppCreaturesAtMost:N (all opponents' creatures together), oppBiggestPowerAtLeast:N, myCreaturesAtLeast:N, myCreaturesAtMost:N, handAtLeast:N, handAtMost:N, myLifeAtMost:N, oppLifeAtMost:N (the lowest opponent's life), walkersAtLeast:N, landsAtLeast:N (lands it controls), turnAtLeast:N (counts every player's turn, so in a 4-player game the robot's 3rd turn is about turn 9).`;

function db() {
  const d = getDb();
  d.exec("CREATE TABLE IF NOT EXISTS robot_plans (deck_id INTEGER PRIMARY KEY, updated_at TEXT NOT NULL, json TEXT NOT NULL)");
  return d;
}

export function storedRobotPlan(deckId: number, updatedAt: string): RobotPlan | undefined {
  const row = db().prepare("SELECT updated_at, json FROM robot_plans WHERE deck_id = ?").get(deckId) as { updated_at: string; json: string } | undefined;
  return row && row.updated_at === updatedAt ? (JSON.parse(row.json) as RobotPlan) : undefined;
}

/** Forge's name for a deck entry: the front face of a double-faced card. */
const forgeName = (e: ResolvedEntry) => (e.card ? forgeCardName(e.card) : e.inputName);

/** Only cards in the deck (by Forge's name), checks the bridge knows, sane numbers. */
export function cleanRobotPlan(p: RobotPlan, entries: ResolvedEntry[]): RobotPlan {
  const names = new Map<string, string>();
  for (const e of entries) {
    if (!e.card) continue;
    for (const n of [e.card.name, forgeName(e), ...(e.card.faces?.map((f) => f.name) ?? [])]) names.set(n.toLowerCase(), forgeName(e));
  }
  const name = (n: string) => names.get(n.trim().toLowerCase());
  const lands = new Set(entries.filter((e) => /\bLand\b/.test(e.card?.typeLine ?? "")).map(forgeName));
  const keyCards = p.keyCards
    .map((k) => ({ card: name(k.card) ?? "", priority: Math.max(1, Math.min(10, Math.round(k.priority))) }))
    .filter((k) => k.card && !lands.has(k.card))
    .slice(0, 15);
  const hold = p.hold
    .map((h) => ({ card: name(h.card) ?? "", until: h.until.map((u) => u.replace(/\s+/g, "")).filter((u) => COND_RE.test(u)), why: h.why }))
    .filter((h) => h.card && h.until.length && !lands.has(h.card) && !keyCards.some((k) => k.card === h.card))
    .slice(0, 12);
  const min = Math.max(1, Math.min(4, Math.round(p.mulligan.minLands)));
  const max = Math.max(min + 1, Math.min(6, Math.round(p.mulligan.maxLands)));
  const wantAny = p.mulligan.wantAny.map((n) => name(n) ?? "").filter(Boolean).slice(0, 10);
  return { summary: p.summary, keyCards, hold, mulligan: { minLands: min, maxLands: max, wantAny } };
}

/** The stored plan for this deck version, or a new one written by the AI (and stored). */
export async function robotPlan(deck: { id: number; name: string; updatedAt: string }, entries: ResolvedEntry[], modelId?: string): Promise<RobotPlan | undefined> {
  const have = storedRobotPlan(deck.id, deck.updatedAt);
  if (have || !aiConfig().configured) return have;
  const list = entries
    .filter((e) => e.card)
    .map((e) => `${e.isCommander ? "COMMANDER " : ""}${e.quantity > 1 ? `${e.quantity}x ` : ""}${forgeName(e)} | ${e.card!.manaCost || "-"} | ${e.card!.typeLine}${/\bLand\b/.test(e.card!.typeLine) ? "" : ` | ${e.card!.oracleText.replace(/\s+/g, " ").slice(0, 160)}`}`)
    .join("\n");
  const r = await askStructured({ system: SYSTEM, user: `DECK: ${deck.name}\n${list}` }, RobotPlanSchema, { ...getTuningModel(modelId), effort: "low" });
  const plan = cleanRobotPlan(r.data, entries);
  db().prepare("INSERT OR REPLACE INTO robot_plans (deck_id, updated_at, json) VALUES (?, ?, ?)").run(deck.id, deck.updatedAt, JSON.stringify(plan));
  return plan;
}

/** Add a robot's plan to the file the bridge reads (-Dct.plans), under its player name (the deck name). */
export function appendPlanFile(path: string, player: string, p: RobotPlan) {
  if (/[\t\n]/.test(player)) return;
  const lines: string[] = [];
  for (const k of p.keyCards) lines.push(`key\t${player}\t${k.card}\t${k.priority}`);
  for (const h of p.hold) lines.push(`hold\t${player}\t${h.card}\t${h.until.join(";")}`);
  lines.push(`mull\t${player}\t${p.mulligan.minLands}\t${p.mulligan.maxLands}\t${p.mulligan.wantAny.join(";")}`);
  appendFileSync(path, lines.join("\n") + "\n");
}

/** Threat lines for the bridge's threat reading: a player's key cards, by how much they bring them closer to winning. */
export function appendThreatLines(path: string, player: string, p: RobotPlan) {
  if (/[\t\n]/.test(player) || !p.keyCards.length) return;
  appendFileSync(path, p.keyCards.map((k) => `threat\t${player}\t${k.card}\t${Math.max(1, Math.round(k.priority / 2))}`).join("\n") + "\n");
}
