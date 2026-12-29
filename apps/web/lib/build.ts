import {
  type Card,
  type Color,
  type EdhrecPage,
  type Pick,
  type Role,
  ARENA_QUERY,
  EDHREC_BRACKET_SLUGS,
  ROLE_OTAGS,
  nameKeys,
  SLOT_NAMES,
  assembleBuild,
  buildBuildPrompt,
  buildPool,
  buildToText,
  chooseSplash,
  computeSlots,
  limitPoolToColors,
  detectCustomRules,
  fetchCardTags,
  getPreset,
  identityClause,
  repairRoles,
  validateDeck,
} from "@commander-tuner/core";
import type Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import { getDb } from "./db";
import { createDeck, nameTaken, uniqueName } from "./decks";
import { getEdhrec, getScryfall } from "./scryfall";
import { saveVersion } from "./versions";
import type { Progress } from "./analyze";
import { askStructured } from "./claude";
import { getTuningModel } from "./models";

export interface BuildRequest {
  commanders: string[];
  /** The new deck's name (required, distinct). */
  name?: string;
  bracketId?: string;
  /** EDHREC theme slug, e.g. "shrines". */
  theme?: string;
  themeLabel?: string;
  plan?: string;
  maxPrice?: number;
  /** Model id for Claude picks, or null for the basic (no AI) build. */
  model: string | null;
  /** Only cards available on MTG Arena (that also exist in paper, so the simulator can play the deck). */
  arenaOnly?: boolean;
  /** For commanders whose rule allows off-color cards (e.g. Rulebreaker): how many colors to splash. Default 2. */
  splashMax?: number;
}

export interface BuildNotes {
  request: BuildRequest;
  edhrec?: { url: string; decks: number; label: string };
  poolSize: number;
  excludedCount: number;
  /** Colors splashed with basic lands under the commander's deck-building rule. */
  splash?: string[];
  slots: ReturnType<typeof computeSlots>;
  chosen: Array<{ name: string; slot: string; source: "claude" | "filled"; reason?: string; inclusion: number; synergy: number }>;
  basics: Array<{ name: string; qty: number }>;
  ignored: Array<{ name: string; reason: string }>;
  notes: string[];
  plan?: string;
  model?: string;
  usage?: { inputTokens: number; outputTokens: number };
}

const PlanSearchSchema = z.object({
  queries: z.array(z.string()).describe("Up to 6 Scryfall queries for what the plan asks for, named cards first; empty when it names nothing specific"),
});

const BuildPicksSchema = z.object({
  plan: z.string().describe("Two or three sentences: what the deck does and how it wins. No numbers."),
  picks: z.array(
    z.object({
      name: z.string().describe("Exact name from POOL"),
      slot: z.enum(SLOT_NAMES as [string, ...string[]]),
      reason: z.string().describe("One sentence, specific to this deck"),
    }),
  ),
});

const SEARCH_ROLES: Array<{ tag: string; role: "ramp" | "draw" | "removal" | "wipe" | "protection" }> = [
  { tag: "ramp", role: "ramp" },
  { tag: "draw", role: "draw" },
  { tag: "removal", role: "removal" },
  { tag: "sweeper", role: "wipe" },
  { tag: "protection", role: "protection" },
];

/**
 * Build a 100-card deck: candidates from EDHREC (optional) and Scryfall role searches, all verified on
 * Scryfall; slots from the bracket; Claude picks from the verified pool (or code picks by EDHREC stats);
 * code assembles exactly 100 cards, repairs role counts, and saves the deck with notes.
 */
export async function runBuild(req: BuildRequest, onProgress: (p: Progress) => void, client?: Anthropic): Promise<{ deckId: number }> {
  const scryfall = getScryfall();
  const preset = getPreset(req.bracketId);
  onProgress({ pct: 2, stage: "Looking up the commander on Scryfall" });
  const cmdRes = await scryfall.resolveNames(req.commanders);
  const commanders = req.commanders.map((n) => cmdRes.found.get(n)).filter((c): c is Card => !!c);
  if (commanders.length !== req.commanders.length) throw new Error(`Scryfall could not find: ${cmdRes.notFound.join(", ")}`);
  const cmdCheck = validateDeck(commanders.map((c) => ({ inputName: c.name, quantity: 1, isCommander: true, card: c })));
  const cmdProblem = cmdCheck.issues.find((i) => i.code === "invalid-commander" || i.code === "invalid-pairing" || i.code === "banned");
  if (cmdProblem) throw new Error(cmdProblem.message);
  const identity = cmdCheck.commanderIdentity as Color[];
  let onlyNames: { names: Set<string>; label: string } | undefined;
  if (req.arenaOnly) {
    onProgress({ pct: 3, stage: "Getting the list of cards on MTG Arena from Scryfall" });
    const names = await scryfall.arenaNames((done, total) =>
      onProgress({ pct: 3, stage: `Getting the list of cards on MTG Arena from Scryfall · ${done.toLocaleString()} of ${total.toLocaleString()}` }),
    );
    const missing = commanders.filter((c) => !nameKeys(c).some((k) => names.has(k)));
    if (missing.length) throw new Error(`${missing.map((c) => c.name).join(" and ")} ${missing.length === 1 ? "isn't" : "aren't"} on MTG Arena, so an Arena-only deck can't be built around ${missing.length === 1 ? "it" : "them"}.`);
    onlyNames = { names, label: "MTG Arena" };
  }
  const game = req.arenaOnly ? ARENA_QUERY : "game:paper";
  const rules = detectCustomRules(commanders);

  // EDHREC: the theme page if chosen, else the bracket page, else the main page.
  let edhrec: EdhrecPage | undefined;
  const ed = getEdhrec();
  if (ed) {
    onProgress({ pct: 6, stage: "Reading EDHREC for this commander" });
    try {
      const names = commanders.map((c) => c.name);
      edhrec = (req.theme ? await ed.page(names, req.theme) : undefined) ?? (await ed.page(names, EDHREC_BRACKET_SLUGS[preset.bracket])) ?? (await ed.page(names));
    } catch {
      edhrec = undefined; // the build still works from Scryfall alone
    }
  }

  // Scryfall role searches add breadth (and are the whole pool without EDHREC).
  const idc = identityClause(identity, rules);
  const searches: Array<{ q: string; role?: Role }> = [
    ...SEARCH_ROLES.map((s) => ({ q: `otag:${s.tag} -t:land ${idc} legal:commander ${game}`, role: s.role })),
    { q: `t:land -t:basic ${idc} legal:commander ${game}` },
  ];
  // Rule-allowed off-color types (e.g. Angels for Rulebreaker): search them directly, plus colorless
  // rocks that make any color, which help cast a splash.
  const ruleTypes = [...new Set(rules.flatMap((r) => JSON.stringify(r.match).match(/"subtype":"([^"]+)"/g) ?? []).map((m) => m.split(":")[1]!.replace(/"/g, "")))];
  if (ruleTypes.length && (req.splashMax ?? 2) > 0) {
    for (const t of ruleTypes) searches.push({ q: `t:${t.toLowerCase()} legal:commander ${game}` });
    searches.push({ q: `otag:ramp -t:land id<=c o:"any color" legal:commander ${game}`, role: "ramp" });
  }
  const cards: Card[] = [];
  // The plan names cards or a kind of card ("superfriends with Chandras"): the AI turns it into Scryfall searches,
  // so those cards are in the pool even when EDHREC's page for this commander has none of them.
  const planIds = new Set<string>();
  if (req.plan?.trim() && req.model) {
    onProgress({ pct: 7, stage: "Reading your plan for cards to look for" });
    try {
      const m = getTuningModel(req.model);
      const r = await askStructured(
        {
          system: "You turn a Commander player's deck plan into Scryfall search queries. Only queries for what the plan asks for: named cards or card groups (\"Chandras\" -> name:Chandra t:planeswalker), card types and archetypes (\"superfriends\" -> t:planeswalker, plus support: o:planeswalker -t:planeswalker, o:proliferate, o:loyalty -t:planeswalker), tribes (t:elf), mechanics (o:proliferate). Put the queries for cards the plan names first. Scryfall syntax only; leave out color, format and game filters (the app adds them). No queries when the plan names nothing specific.",
          user: `COMMANDER: ${commanders.map((c) => c.name).join(" + ")}\nPLAN: ${req.plan.trim().slice(0, 1500)}`,
        },
        PlanSearchSchema,
        { ...m, effort: "low" },
        client,
      );
      const qs = r.data.queries.slice(0, 6);
      for (const [i, q] of qs.entries()) {
        onProgress({ pct: 7, stage: `Searching Scryfall for your plan: ${q} (${i + 1} of ${qs.length})` });
        try {
          for (const c of await scryfall.search(`(${q}) ${idc} legal:commander ${game}`, { maxResults: 40 })) {
            cards.push(c);
            planIds.add(c.oracleId);
          }
        } catch {
          /* a query Scryfall can't read: skip it */
        }
      }
    } catch {
      /* the build still follows the plan text */
    }
  }
  const searchRole = new Map<string, Role>();
  for (const [i, s] of searches.entries()) {
    onProgress({ pct: 8 + Math.round((i / searches.length) * 12), stage: `Searching Scryfall for candidates (${i + 1} of ${searches.length})` });
    for (const c of await scryfall.search(s.q, { maxResults: edhrec && !req.arenaOnly ? 30 : 60 })) {
      cards.push(c);
      if (s.role && !searchRole.has(c.oracleId)) searchRole.set(c.oracleId, s.role);
    }
  }
  if (edhrec) {
    onProgress({ pct: 22, stage: `Verifying ${edhrec.cards.length} EDHREC cards on Scryfall` });
    const res = await scryfall.resolveNames(edhrec.cards.map((c) => c.name));
    cards.unshift(...res.found.values());
  }

  const unique = [...new Map(cards.map((c) => [c.oracleId, c])).values()];
  const tags = await fetchCardTags(scryfall, unique, ROLE_OTAGS, undefined, (done, total) =>
    onProgress({ pct: 28 + Math.round((total ? done / total : 1) * 30), stage: total ? `Looking up card roles on Scryfall · ${done} of ${total}` : "Card roles cached" }),
  );
  const { pool: fullPool, excluded } = buildPool({
    commanders,
    cards: unique,
    edhrec: edhrec?.cards,
    searchRole,
    tags: tags.tags,
    ctx: { deck: [], preset, identity, rules, gameChangers: 0, onlyNames },
    maxPrice: req.maxPrice,
  });
  // Splash: rule-allowed off-color cards are paid for with basics; keep the pool to the chosen colors.
  const splash = ruleTypes.length ? chooseSplash(fullPool, identity, req.splashMax ?? 2) : [];
  const manaColors = [...identity, ...splash] as Color[];
  const colorPool = limitPoolToColors(fullPool, manaColors);
  // Cards found for the plan go first, so they're inside the slice the AI sees.
  const pool = [...colorPool.filter((p) => planIds.has(p.card.oracleId)), ...colorPool.filter((p) => !planIds.has(p.card.oracleId))];
  const planCards = pool.filter((p) => planIds.has(p.card.oracleId)).map((p) => p.card.name);
  if (pool.length < 60) throw new Error(`Only ${pool.length} usable candidate cards were found; try ${req.arenaOnly ? "without the MTG Arena limit, " : ""}without a price cap or another theme.`);

  const slots = computeSlots(preset, commanders.length);
  const nonbasicLands = identity.length <= 1 ? 8 : identity.length === 2 ? 14 : identity.length === 3 ? 18 : 22;
  let picks: Pick[] | undefined;
  let plan = req.plan;
  let model: string | undefined;
  let usage: BuildNotes["usage"];
  if (req.model) {
    const m = getTuningModel(req.model);
    const prompt = buildBuildPrompt({
      commanders,
      preset,
      slots,
      pool: pool.slice(0, 260),
      nonbasicLands,
      theme: req.themeLabel ?? req.theme,
      plan: req.plan,
      rules: rules.map((r) => r.description ?? r.label),
      splash,
      planCards,
    });
    const stage = `${m.label} is choosing cards from ${Math.min(pool.length, 260)} candidates (this can take a minute or two)`;
    onProgress({ pct: 62, stage });
    const tick = setInterval(() => onProgress({ pct: 62, stage }), 15000);
    try {
      const r = await askStructured(prompt, BuildPicksSchema, m, client);
      picks = r.data.picks.map((p) => ({ name: p.name, slot: p.slot as Pick["slot"], reason: p.reason }));
      plan = req.plan?.trim() ? req.plan : r.data.plan;
      model = r.model;
      usage = r.usage;
    } finally {
      clearInterval(tick);
    }
  }

  onProgress({ pct: 92, stage: "Assembling exactly 100 cards and checking role counts" });
  const basicsRes = await scryfall.resolveNames(["Plains", "Island", "Swamp", "Mountain", "Forest", "Wastes"]);
  const basicCards = Object.fromEntries([...basicsRes.found.entries()]);
  let result = assembleBuild({ commanders, pool, slots, preset, identity, picks, basicCards, manaColors });
  result = repairRoles(result, pool, preset, tags.tags);
  const text = buildToText(result);

  const names = commanders.map((c) => c.name).join(" + ");
  const db = getDb();
  const deck = createDeck(db, req.name?.trim() ? (nameTaken(db, req.name) ? uniqueName(db, req.name.trim()) : req.name.trim()) : uniqueName(db, `${names} (built)`), text, {
    commanders: commanders.map((c) => c.name),
    bracketId: preset.id,
    plan: plan?.trim() || undefined,
    ...(req.arenaOnly ? { arenaOnly: true } : {}),
  });
  saveVersion(deck, req.model ? "Built with Claude" : "Built (basic)");
  const notes: BuildNotes = {
    request: req,
    edhrec: edhrec ? { url: edhrec.url, decks: edhrec.decks, label: req.themeLabel ?? (req.theme ? req.theme : "all decks") } : undefined,
    poolSize: pool.length,
    excludedCount: excluded.length,
    splash,
    slots,
    chosen: result.chosen.map((c) => ({ name: c.card.name, slot: c.slot, source: c.source, reason: c.reason, inclusion: c.inclusion, synergy: c.synergy })),
    basics: result.basics,
    ignored: result.ignored,
    notes: [...result.notes, ...(req.arenaOnly && excluded.some((e) => e.reason === "Not on MTG Arena") ? [`${excluded.filter((e) => e.reason === "Not on MTG Arena").length} suggested cards were left out because they aren't on MTG Arena.`] : []), ...(ed && !edhrec ? ["EDHREC had no data for this commander, so candidates came from Scryfall only."] : [])],
    plan,
    model,
    usage,
  };
  db.prepare("INSERT INTO builds (deck_id, json, created_at) VALUES (?, ?, ?)").run(deck.id, JSON.stringify(notes), new Date().toISOString());
  return { deckId: deck.id };
}

export function buildNotes(deckId: number): (BuildNotes & { createdAt: string }) | undefined {
  const r = getDb().prepare("SELECT json, created_at FROM builds WHERE deck_id = ? ORDER BY id DESC LIMIT 1").get(deckId) as { json: string; created_at: string } | undefined;
  return r ? { ...(JSON.parse(r.json) as BuildNotes), createdAt: r.created_at } : undefined;
}
