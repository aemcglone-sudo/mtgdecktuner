import { planText } from "./wincons";
import { type ComboTrack, type DeckStory, type WinPattern, deckStory, explainGames, forgeCardName, winPatterns, getPreset, isVerified, trackCombos } from "@commander-tuner/core";
import type Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import { getDb } from "./db";
import { type DeckRow, getDeck } from "./decks";
import { analysisJob } from "./jobs";
import { type Analysis } from "./analyze";
import { simGames, simsWithDeck } from "./forge";
import { askStructured } from "./claude";
import { getTuningModel } from "./models";

/**
 * The deck summary at the top of the deck page. Facts (Game Changers, combos, what happened in the
 * games) are computed by code every time; Claude writes only the short prose from those facts, saved
 * per deck version and latest run so it isn't regenerated on every page load.
 */

export interface SummaryFacts {
  version: string;
  commanders: string[];
  plan?: string;
  gameChangers: { cards: string[]; cap: number | null; bracket: string };
  combos: Array<{
    id: string;
    cards: string[];
    produces: string[];
    url: string;
    twoCard: string;
    allInDeck: boolean;
    track?: ComboTrack;
  }>;
  sim?: {
    runId: number;
    games: number;
    wins: number;
    opponents: string[];
    story: Omit<DeckStory, "methods"> & { methods: Array<DeckStory["methods"][number] & { share: number }> };
    knockedOutByNames: Array<{ name: string; count: number }>;
    /** Older cached summaries lack these. */
    patterns?: WinPattern[];
    labels?: Array<{ label: string; count: number }>;
  };
  roles: Record<string, string[]>;
}

export interface SummaryProse {
  about: string;
  winRoutes: Array<{ name: string; how: string; cards: string[] }>;
  simVsPlan: string;
}

export interface DeckSummary {
  key: string;
  prose: SummaryProse;
  model: string;
  createdAt: string;
  /** Deck version (last edit time) the prose was written for. */
  version: string;
}

const ProseSchema = z.object({
  about: z.string().describe("2-3 sentences: what the deck does and how it plays. No numbers."),
  winRoutes: z
    .array(
      z.object({
        name: z.string().describe("Short name of the win route, e.g. 'Flicker value into combat'"),
        how: z.string().describe("One or two sentences on how this route wins"),
        cards: z.array(z.string()).describe("2-6 card names from DECK that carry this route, copied exactly"),
      }),
    )
    .describe("1-3 main ways the deck wins"),
  simVsPlan: z.string().describe("If SIMULATED GAMES is given: 1-2 sentences comparing how it actually won/lost with the plan, using only the given numbers. Otherwise an empty string."),
});

function latestRunFacts(deck: DeckRow, a: Analysis) {
  const run = simsWithDeck(deck.id, 20).find((s) => s.seatInfo && s.status !== "running");
  if (!run) return undefined;
  const games = simGames(run.id);
  if (!games.length) return undefined;
  const byForge = new Map(a.entries.filter(isVerified).map((e) => [forgeCardName(e.card), e.card]));
  const isPermanent = (n: string) => {
    const c = byForge.get(n);
    return !c || !/\b(Instant|Sorcery)\b/.test(c.typeLine.split(" // ")[0]!);
  };
  const toForge = (name: string) => {
    const e = a.entries.find((x) => x.card && (x.card.name === name || x.card.name.split(" // ")[0] === name.split(" // ")[0]));
    return e?.card ? forgeCardName(e.card) : name.split(" // ")[0]!;
  };
  const specs = a.audit.combos.map((c) => ({ id: c.id, cards: c.cards.map(toForge) }));
  const story = deckStory(games, run.seat, specs, isPermanent);
  const tracks = trackCombos(games, run.seat, specs, isPermanent);
  const why = explainGames(games, run.seat, specs, isPermanent);
  const labels = new Map<string, number>();
  for (const g of why) if (g.label) labels.set(g.label, (labels.get(g.label) ?? 0) + 1);
  return { run, games, story, tracks, patterns: winPatterns(why), labels: [...labels].map(([label, count]) => ({ label, count })).sort((a, b) => b.count - a.count) };
}

export async function summaryFacts(deck: DeckRow): Promise<SummaryFacts> {
  const a = await analysisJob(deck).promise;
  const preset = getPreset(deck.settings.bracketId);
  const inDeck = new Set(a.entries.filter((e) => e.card).map((e) => e.card!.name));
  const sim = latestRunFacts(deck, a);
  const m = a.audit.metrics;
  const names = (id: string) => (m[id]?.cards ?? []).map((c) => c.name);
  return {
    version: deck.updatedAt,
    commanders: a.entries.filter((e) => e.isCommander).map((e) => e.card?.name ?? e.inputName),
    plan: planText(deck.settings),
    gameChangers: { cards: names("gameChangers"), cap: preset.gameChangers.max, bracket: preset.name },
    combos: a.audit.combos.map((c) => ({
      id: c.id,
      cards: c.cards,
      produces: c.produces.slice(0, 4),
      url: c.url,
      twoCard: c.twoCard,
      allInDeck: c.cards.every((n) => inDeck.has(n) || [...inDeck].some((d) => d.split(" // ")[0] === n.split(" // ")[0])),
      track: sim?.tracks.find((t) => t.id === c.id),
    })),
    sim: sim
      ? {
          runId: sim.run.id,
          games: sim.story.games,
          wins: sim.story.wins,
          opponents: sim.run.seats.filter((_, i) => i !== sim.run.seat - 1).map((s) => s.name),
          story: { ...sim.story, methods: sim.story.methods.map((x) => ({ ...x, share: sim.story.wins ? x.count / sim.story.wins : 0 })) },
          patterns: sim.patterns,
          labels: sim.labels,
          knockedOutByNames: sim.story.knockedOutBy.map((k) => ({ name: sim.run.seats[k.seat - 1]?.name ?? `seat ${k.seat}`, count: k.count })),
        }
      : undefined,
    roles: { ramp: names("ramp"), draw: names("draw"), removal: names("removal"), wipes: names("wipes"), protection: names("protection"), wincons: names("wincons") },
  };
}

const keyOf = (f: SummaryFacts) => `${f.version}|${f.sim?.runId ?? "-"}`;

function latestSummary(deckId: number): (DeckSummary & { id: number }) | undefined {
  const r = getDb().prepare("SELECT * FROM deck_summaries WHERE deck_id = ? ORDER BY id DESC LIMIT 1").get(deckId) as { id: number; key: string; json: string } | undefined;
  return r ? { id: r.id, ...(JSON.parse(r.json) as DeckSummary), key: r.key } : undefined;
}

/** Facts now, plus the saved prose and whether it was written for this version and run. */
export async function getSummary(deckId: number) {
  const deck = getDeck(getDb(), deckId);
  if (!deck) return undefined;
  const facts = await summaryFacts(deck);
  const saved = latestSummary(deckId);
  return { facts, summary: saved, current: !!saved && saved.key === keyOf(facts) };
}

/** Write the prose with Claude from the facts, check card names against the deck, and save it. */
export async function writeSummary(deckId: number, opts: { model?: string; client?: Anthropic } = {}): Promise<DeckSummary> {
  const deck = getDeck(getDb(), deckId);
  if (!deck) throw new Error("Deck not found");
  const a = await analysisJob(deck).promise;
  const facts = await summaryFacts(deck);
  const commanders = a.entries.filter((e) => e.isCommander).filter(isVerified).map((e) => e.card);
  const deckNames = a.entries.filter((e) => e.card).map((e) => e.card!.name);
  const pct = (x: number) => `${Math.round(x * 100)}%`;
  const s = facts.sim;
  const system = `You write a short summary of a Magic: The Gathering Commander deck for its owner.
Use only the facts given here: the commander text, the card lists by role, the player's plan, combos and Game Changers found by the app, and simulated game numbers. Never invent card text or numbers.
Card names must be copied exactly from DECK. Plain language, no hype.`;
  const user = `COMMANDER
${commanders.map((c) => `${c.name} | ${c.manaCost} | ${c.typeLine}\n  ${c.oracleText.replace(/\n/g, " / ")}`).join("\n")}

PLAYER'S PLAN
${facts.plan?.trim() || "(not given; infer it from the commander and the cards)"}

CARDS BY ROLE (computed by the app)
${Object.entries(facts.roles).map(([k, v]) => `${k}: ${v.join(", ") || "none"}`).join("\n")}

COMBOS (Commander Spellbook)
${facts.combos.map((c) => `- ${c.cards.join(" + ")}: ${c.produces.join(", ")}`).join("\n") || "- none"}

GAME CHANGERS
${facts.gameChangers.cards.join(", ") || "none"}

${
  s
    ? `SIMULATED GAMES (Forge AI vs AI, counted by the app)
${s.games} games vs ${s.opponents.join(", ")}: won ${s.wins} (${pct(s.games ? s.wins / s.games : 0)}; a fair share is 25%).
How the wins happened: ${s.story.methods.map((x) => `${x.method} ${x.count} (${pct(x.share)})${x.detail ? ` [${x.detail}]` : ""}`).join(", ") || "no wins"}.
Each win, labeled (method · the card that did most of it): ${(s.labels ?? []).map((l) => `${l.label} ×${l.count}`).join(", ") || "none"}.
Most life taken in wins (damage and drain): ${s.story.winCards.map((w) => `${w.card} ${w.damage}`).join(", ") || "none"}.
Patterns across games: ${(s.patterns ?? []).map((p) => `${p.title}: ${p.detail}`).join(" | ") || "none found"}.
Losses: ${s.story.losses.map((l) => `${l.reason} (${l.count})`).join(", ") || "none"}.
Combos assembled: ${facts.combos.filter((c) => c.track?.assembled).map((c) => `${c.cards.join(" + ")} in ${c.track!.assembled} games, won ${c.track!.winsWhenAssembled}`).join("; ") || "none"}.`
    : "SIMULATED GAMES\n(none yet: leave simVsPlan empty)"
}

DECK
${deckNames.join("\n")}`;
  const model = getTuningModel(opts.model);
  const r = await askStructured({ system, user }, ProseSchema, model, opts.client);
  // Keep only card names that are in the deck.
  const canon = new Map(deckNames.flatMap((n) => [[n.toLowerCase(), n], [n.split(" // ")[0]!.toLowerCase(), n]]));
  const prose: SummaryProse = {
    about: r.data.about.trim(),
    winRoutes: r.data.winRoutes.slice(0, 3).map((w) => ({
      name: w.name.trim(),
      how: w.how.trim(),
      cards: [...new Set(w.cards.map((c) => canon.get(c.trim().toLowerCase())).filter((c): c is string => !!c))].slice(0, 6),
    })),
    simVsPlan: s ? r.data.simVsPlan.trim() : "",
  };
  const summary: DeckSummary = { key: keyOf(facts), prose, model: r.model, createdAt: new Date().toISOString(), version: facts.version };
  getDb().prepare("INSERT INTO deck_summaries (deck_id, key, json, created_at) VALUES (?, ?, ?, ?)").run(deckId, summary.key, JSON.stringify(summary), summary.createdAt);
  return summary;
}
