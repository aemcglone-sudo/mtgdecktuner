import { writeFileSync } from "node:fs";
import { z } from "zod";
import { forgeCardName, type Card } from "@commander-tuner/core";
import { aiConfig } from "./aiConfig";
import { askStructured } from "./claude";
import { getDb } from "./db";
import { getTuningModel } from "./models";

/**
 * Planeswalker playbooks: the AI writes, once per card, when to use each loyalty ability, as rules over a few board
 * checks the game bridge can test (forge-bridge/src/ct/bridge/Robots.java). Robots follow them in play games, so
 * opponents' walkers are played with intent: protected, ticked up when threatened, cashed in at the right moment.
 * Forge's own AI decides whenever no rule fits.
 */

/** The board checks the bridge understands. Keep in sync with Robots.java. */
export const CONDITIONS = [
  "always",
  "safeAfter",
  "threatened",
  "loyaltyAfterAtLeast:N",
  "loyaltyAtLeast:N",
  "oppCreaturesAtLeast:N",
  "oppCreaturesAtMost:N",
  "oppBiggestPowerAtLeast:N",
  "myCreaturesAtLeast:N",
  "myCreaturesAtMost:N",
  "handAtLeast:N",
  "handAtMost:N",
  "myLifeAtMost:N",
  "oppLifeAtMost:N",
  "walkersAtLeast:N",
] as const;

const COND_RE = new RegExp(`^(${CONDITIONS.map((c) => c.replace(":N", "")).join("|")})(:\\d+)?$`);

export const PlaybookSchema = z.object({
  walkers: z.array(
    z.object({
      card: z.string().describe("The planeswalker's exact name"),
      castRank: z.number().describe("1 to 10: how strongly to cast this walker before another walker on the same turn (higher first)"),
      rules: z
        .array(
          z.object({
            ability: z.number().describe("Which loyalty ability, counting from 0 in printed order"),
            loyalty: z.number().describe("Its loyalty change, e.g. 1, 0, -3, -7"),
            when: z.array(z.string()).describe("All of these must hold; only the listed checks"),
            why: z.string().describe("Up to 12 words"),
          }),
        )
        .describe("Ordered: the first rule whose checks hold is used. End with a fallback rule (usually the plus ability with 'always')."),
    }),
  ),
});
export type Playbook = z.infer<typeof PlaybookSchema>["walkers"][number];

const SYSTEM = `You are an expert Commander player writing playbooks so a game AI plays planeswalkers like a strong human: protect them, tick up when they're under threat, use minus abilities when they matter, ultimate when it wins or when the walker would die anyway.
For each walker write ordered rules. Each rule names one loyalty ability (index from 0 in printed order, and its loyalty change) and the checks that must all hold. Use only these checks (N is a whole number):
- always
- safeAfter: after this ability, the walker's loyalty is higher than the strongest single opponent's total creature power (it survives an attack)
- threatened: its loyalty now is at most that attack
- loyaltyAfterAtLeast:N, loyaltyAtLeast:N
- oppCreaturesAtLeast:N, oppCreaturesAtMost:N (all opponents' creatures together)
- oppBiggestPowerAtLeast:N (the biggest opposing creature)
- myCreaturesAtLeast:N, myCreaturesAtMost:N
- handAtLeast:N, handAtMost:N (cards in its controller's hand)
- myLifeAtMost:N, oppLifeAtMost:N (the lowest opponent's life)
- walkersAtLeast:N (planeswalkers its controller has, this one included)
Targeting is done by the game AI; a targeted rule is skipped when there's no good target. Typical shape: ultimate when it can (or when threatened and it can't survive), removal minus when a big creature threatens and the walker survives it, card-advantage or token abilities when safe, the plus ability as the last rule with 'always'.`;

function db() {
  const d = getDb();
  d.exec("CREATE TABLE IF NOT EXISTS walker_playbooks (name TEXT PRIMARY KEY, json TEXT NOT NULL, created_at TEXT NOT NULL)");
  return d;
}

export function storedPlaybooks(names: string[]): Map<string, Playbook> {
  const out = new Map<string, Playbook>();
  const get = db().prepare("SELECT json FROM walker_playbooks WHERE name = ?");
  for (const n of names) {
    const row = get.get(n) as { json: string } | undefined;
    if (row) out.set(n, JSON.parse(row.json) as Playbook);
  }
  return out;
}

/** Only checks the bridge knows, abilities that exist, a sane loyalty change; rules that don't pass are dropped. */
export function cleanPlaybook(p: Playbook, card: Card): Playbook | undefined {
  const abilities = (card.oracleText.match(/^[+−-]?\d+:/gm) ?? []).length || 3;
  const rules = p.rules
    .filter((r) => Number.isInteger(r.ability) && r.ability >= 0 && r.ability < abilities && Number.isInteger(r.loyalty) && Math.abs(r.loyalty) <= 20)
    .map((r) => ({ ...r, when: r.when.map((w) => w.replace(/\s+/g, "")).filter((w) => COND_RE.test(w)) }))
    .filter((r) => r.when.length > 0);
  if (!rules.length) return undefined;
  return { card: forgeCardName(card), castRank: Math.max(1, Math.min(10, Math.round(p.castRank || 5))), rules };
}

/** Write playbooks for walkers that have none yet (one AI call for up to 12), and store them. */
export async function writePlaybooks(walkers: Card[], modelId?: string): Promise<Map<string, Playbook>> {
  const have = storedPlaybooks(walkers.map((c) => c.name));
  const missing = walkers.filter((c) => !have.has(c.name)).slice(0, 12);
  if (!missing.length || !aiConfig().configured) return have;
  const user = missing.map((c) => `${c.name} | ${c.manaCost} | ${c.typeLine}\n${c.oracleText}`).join("\n\n");
  const r = await askStructured({ system: SYSTEM, user: `PLANESWALKERS\n\n${user}` }, PlaybookSchema, { ...getTuningModel(modelId), effort: "low" });
  const put = db().prepare("INSERT OR REPLACE INTO walker_playbooks (name, json, created_at) VALUES (?, ?, ?)");
  for (const p of r.data.walkers) {
    const card = missing.find((c) => c.name.toLowerCase() === p.card.toLowerCase());
    if (!card) continue;
    const clean = cleanPlaybook(p, card);
    if (!clean) continue;
    put.run(card.name, JSON.stringify(clean), new Date().toISOString());
    have.set(card.name, clean);
  }
  return have;
}

/** The file the bridge reads (-Dct.walkers): one tab-separated line per rule and per cast rank. */
export function playbookFile(path: string, books: Iterable<Playbook>): number {
  const lines: string[] = [];
  for (const b of books) {
    if (/[\t\n]/.test(b.card)) continue;
    lines.push(`rank\t${b.card}\t${b.castRank}`);
    for (const r of b.rules) lines.push(`rule\t${b.card}\t${r.ability}\t${r.loyalty}\t${r.when.join(";")}\t${r.why.replace(/[\t\n]/g, " ").slice(0, 80)}`);
  }
  writeFileSync(path, lines.join("\n") + "\n");
  return lines.length;
}
