import type { Card, Color, ResolvedEntry } from "../types";
import { COLORS } from "../types";
import { normalizeName } from "../names";
import type { BracketPreset, Range } from "../brackets/presets";
import { type Role, ROLE_LABELS, classifyCard, isLandCard } from "../audit/roles";
import { auditDeck } from "../audit/audit";
import { castableCost, countPips } from "../audit/mana";
import { isBasicLand } from "../rules/predicate";
import type { TagMap } from "../scryfall/tagger";
import type { EdhrecCard } from "../edhrec/client";
import { type FilterContext, addProblem } from "../tuning/candidates";

/** Card counts the build aims for, computed from the bracket's targets. */
export interface BuildSlots {
  lands: number;
  ramp: number;
  draw: number;
  removal: number;
  wipes: number;
  protection: number;
  theme: number;
}
export type SlotName = keyof BuildSlots;
export const SLOT_NAMES: SlotName[] = ["ramp", "draw", "removal", "wipes", "protection", "theme", "lands"];
export const SLOT_ROLE: Partial<Record<SlotName, Role>> = { ramp: "ramp", draw: "draw", removal: "removal", wipes: "wipe", protection: "protection", lands: "land" };

const mid = (r: Range | undefined, fallback: number) =>
  r ? Math.round(((r.min ?? r.max ?? fallback) + (r.max ?? r.min ?? fallback)) / 2) : fallback;

/** Middle of each bracket range; whatever is left of the 99 (or 98 with partners) goes to the theme. */
export function computeSlots(preset: BracketPreset, commanderCount = 1): BuildSlots {
  const t = preset.targets;
  const lands = mid(t.lands, 37);
  const ramp = mid(t.ramp, 10);
  const draw = mid(t.draw, 9);
  const wipes = Math.max(0, mid(t.wipes, 2));
  const removal = Math.max(0, mid(t.interaction, 9) - wipes);
  const protection = mid(t.protection, 3);
  const theme = 100 - commanderCount - (lands + ramp + draw + removal + wipes + protection);
  return { lands, ramp, draw, removal, wipes, protection, theme };
}

export interface PoolCard {
  card: Card;
  roles: Role[];
  inclusion: number;
  synergy: number;
  /** EDHREC list it came from, or "Scryfall search". */
  source: string;
  score: number;
}

export interface PoolInput {
  commanders: Card[];
  /** Candidate cards already resolved on Scryfall (EDHREC names and role-search results). */
  cards: Card[];
  edhrec?: EdhrecCard[];
  /** Role the Scryfall search that found a card was looking for, by oracle id. */
  searchRole?: Map<string, Role>;
  tags?: TagMap;
  ctx: FilterContext;
  maxPrice?: number;
}

/**
 * Verified candidate pool: legal, inside the color identity (and custom rules), allowed by the bracket,
 * within the price cap. Each card carries its roles (Tagger + text) and EDHREC's numbers.
 * Score = inclusion + half of positive synergy; cards found only by role search get a small base score.
 */
export function buildPool(input: PoolInput): { pool: PoolCard[]; excluded: Array<{ name: string; reason: string }> } {
  const edh = new Map((input.edhrec ?? []).map((c) => [normalizeName(c.name), c]));
  const cmdIds = new Set(input.commanders.map((c) => c.oracleId));
  const pool = new Map<string, PoolCard>();
  const excluded: Array<{ name: string; reason: string }> = [];
  // The cap is applied when assembling, so Game Changers stay in the pool here.
  const ctx = { ...input.ctx, gameChangers: -Infinity };
  for (const card of input.cards) {
    if (cmdIds.has(card.oracleId) || pool.has(card.oracleId) || isBasicLand(card)) continue;
    const why = addProblem(card, ctx);
    if (why) {
      excluded.push({ name: card.name, reason: why });
      continue;
    }
    if (input.maxPrice !== undefined && card.priceUsd !== null && card.priceUsd !== undefined && card.priceUsd > input.maxPrice) {
      excluded.push({ name: card.name, reason: `Over your price cap ($${card.priceUsd.toFixed(2)} > $${input.maxPrice.toFixed(2)})` });
      continue;
    }
    const e = edh.get(normalizeName(card.name)) ?? edh.get(normalizeName(card.faces[0]?.name ?? ""));
    const roles = classifyCard(card, input.tags?.get(card.oracleId)).roles;
    const sr = input.searchRole?.get(card.oracleId);
    if (sr && !roles.includes(sr) && !isLandCard(card)) roles.push(sr);
    const inclusion = e?.inclusion ?? 0;
    const synergy = e?.synergy ?? 0;
    pool.set(card.oracleId, {
      card,
      roles,
      inclusion,
      synergy,
      source: e ? `EDHREC ${e.list}` : "Scryfall search",
      score: e ? inclusion + Math.max(0, synergy) * 0.5 : 0.02,
    });
  }
  return { pool: [...pool.values()].sort((a, b) => b.score - a.score), excluded };
}

export interface Pick {
  name: string;
  slot: SlotName;
  reason?: string;
}

export interface ChosenCard {
  card: Card;
  slot: SlotName;
  /** "claude" when the model picked it, "filled" when code filled an open slot by score. */
  source: "claude" | "filled";
  reason?: string;
  inclusion: number;
  synergy: number;
}

export interface BuildResult {
  entries: ResolvedEntry[];
  chosen: ChosenCard[];
  basics: Array<{ name: string; qty: number }>;
  slots: BuildSlots;
  /** Picks that were ignored, with why (not in the pool, duplicate, over the Game Changer cap...). */
  ignored: Array<{ name: string; reason: string }>;
  notes: string[];
}

const BASIC_FOR: Record<Color, string> = { W: "Plains", U: "Island", B: "Swamp", R: "Mountain", G: "Forest" };

/** How many nonbasic lands to allow, by number of colors (more colors need more fixing). */
const nonbasicCap = (colors: number) => (colors <= 1 ? 8 : colors === 2 ? 14 : colors === 3 ? 18 : 22);

/**
 * Assemble exactly 100 cards: model picks first (if any), every slot topped up from the pool by score,
 * the Game Changer cap enforced, nonbasic lands chosen, and basics split by the deck's color pips.
 */
export function assembleBuild(opts: {
  commanders: Card[];
  pool: PoolCard[];
  slots: BuildSlots;
  preset: BracketPreset;
  identity: Color[];
  picks?: Pick[];
  basicCards: Partial<Record<string, Card>>;
}): BuildResult {
  const { pool, slots } = opts;
  const byName = new Map<string, PoolCard>();
  for (const p of pool) for (const n of [p.card.name, ...p.card.faces.map((f) => f.name)]) byName.set(normalizeName(n), p);
  const chosen: ChosenCard[] = [];
  const used = new Set<string>();
  const ignored: BuildResult["ignored"] = [];
  const notes: string[] = [];
  const gcCap = opts.preset.gameChangers.max ?? Infinity;
  let gc = opts.commanders.filter((c) => c.gameChanger).length;
  const count = (s: SlotName) => chosen.filter((c) => c.slot === s).length;
  const landTarget = slots.lands;
  const nbCap = Math.min(nonbasicCap(opts.identity.length), landTarget);

  const take = (p: PoolCard, slot: SlotName, source: ChosenCard["source"], reason?: string): string | undefined => {
    if (used.has(p.card.oracleId)) return "Already chosen";
    if (p.card.gameChanger && gc >= gcCap) return `Game Changer cap (${gcCap}) reached`;
    const land = isLandCard(p.card);
    if (land && slot !== "lands") slot = "lands";
    if (!land && slot === "lands") slot = "theme";
    const cap = slot === "lands" ? nbCap : slots[slot];
    if (count(slot) >= cap) return `${slot === "lands" ? "Nonbasic land" : slot} slots are full`;
    used.add(p.card.oracleId);
    if (p.card.gameChanger) gc++;
    chosen.push({ card: p.card, slot, source, reason, inclusion: p.inclusion, synergy: p.synergy });
    return undefined;
  };

  // 1. Model picks, in order.
  for (const pick of opts.picks ?? []) {
    const p = byName.get(normalizeName(pick.name));
    if (!p) {
      ignored.push({ name: pick.name, reason: "Not in the candidate pool" });
      continue;
    }
    const why = take(p, pick.slot, "claude", pick.reason);
    if (why) ignored.push({ name: p.card.name, reason: why });
  }

  // 2. Top up each role slot from the pool by score, then the theme with the best remaining cards.
  for (const slot of SLOT_NAMES) {
    if (slot === "lands" || slot === "theme") continue;
    const role = SLOT_ROLE[slot]!;
    for (const p of pool) {
      if (count(slot) >= slots[slot]) break;
      if (p.roles.includes(role) && !isLandCard(p.card)) take(p, slot, "filled");
    }
    if (count(slot) < slots[slot]) notes.push(`Only ${count(slot)} of ${slots[slot]} ${slot} cards found in the pool.`);
  }
  // Theme: best remaining cards, first skipping any that would push a role over the bracket's maximum
  // (theme cards often remove or draw too), then without that restriction if the theme is still short.
  const roleCount = (r: Role) => chosen.filter((c) => (pool.find((p) => p.card.oracleId === c.card.oracleId)?.roles ?? []).includes(r)).length;
  const t = opts.preset.targets;
  const overMax = (p: PoolCard) =>
    (p.roles.includes("ramp") && t.ramp?.max !== undefined && roleCount("ramp") >= t.ramp.max) ||
    (p.roles.includes("draw") && t.draw?.max !== undefined && roleCount("draw") >= t.draw.max) ||
    ((p.roles.includes("removal") || p.roles.includes("wipe")) && t.interaction?.max !== undefined && roleCount("removal") + roleCount("wipe") >= t.interaction.max) ||
    (p.roles.includes("wipe") && t.wipes?.max !== undefined && roleCount("wipe") >= t.wipes.max);
  for (const strict of [true, false]) {
    for (const p of pool) {
      if (count("theme") >= slots.theme) break;
      if (!isLandCard(p.card) && !(strict && overMax(p))) take(p, "theme", "filled");
    }
  }
  // Nonbasic lands: picks plus well-played utility/fixing lands (EDHREC inclusion ≥ 20%).
  for (const p of pool) {
    if (count("lands") >= nbCap) break;
    if (isLandCard(p.card) && p.inclusion >= 0.2) take(p, "lands", "filled");
  }

  // 3. Basics fill the remaining land slots, split by colored pips of the chosen spells.
  const spells = chosen.filter((c) => c.slot !== "lands");
  const nonbasics = count("lands");
  const short = Math.max(0, slots.theme - count("theme")) + (["ramp", "draw", "removal", "wipes", "protection"] as SlotName[]).reduce((s, x) => s + Math.max(0, slots[x] - count(x)), 0);
  if (short) notes.push(`${short} spell slot(s) could not be filled from the pool; basic lands fill them.`);
  const basicTotal = 100 - opts.commanders.length - spells.length - nonbasics;
  const basics = splitBasics(basicTotal, opts.identity, [...opts.commanders, ...spells.map((c) => c.card)]);

  const entries: ResolvedEntry[] = [
    ...opts.commanders.map((c) => ({ inputName: c.name, quantity: 1, isCommander: true, card: c })),
    ...chosen.map((c) => ({ inputName: c.card.name, quantity: 1, isCommander: false, card: c.card })),
    ...basics.filter((b) => b.qty > 0).map((b) => ({ inputName: b.name, quantity: b.qty, isCommander: false, card: opts.basicCards[b.name] })),
  ];
  return { entries, chosen, basics: basics.filter((b) => b.qty > 0), slots, ignored, notes };
}

/** Split `total` basics across the identity's colors by pip share (largest remainder), at least one each when possible. */
export function splitBasics(total: number, identity: Color[], spells: Card[]): Array<{ name: string; qty: number }> {
  if (total <= 0) return [];
  if (!identity.length) return [{ name: "Wastes", qty: total }];
  const pips: Record<Color, number> = { W: 0, U: 0, B: 0, R: 0, G: 0 };
  for (const c of spells) {
    const p = countPips(castableCost(c));
    for (const col of COLORS) pips[col] += p[col];
  }
  const cols = identity.filter((c) => COLORS.includes(c));
  const weight = cols.map((c) => pips[c] || 0.5);
  const sum = weight.reduce((s, w) => s + w, 0);
  const floor = cols.length <= total ? 1 : 0;
  const rest = total - floor * cols.length;
  const raw = weight.map((w) => (w / sum) * rest);
  const qty = raw.map((r) => Math.floor(r) + floor);
  let left = total - qty.reduce((s, q) => s + q, 0);
  const order = raw.map((r, i) => [r - Math.floor(r), i] as const).sort((a, b) => b[0] - a[0]);
  for (let k = 0; left > 0; k = (k + 1) % order.length, left--) qty[order[k]![1]]! += 1;
  return cols.map((c, i) => ({ name: BASIC_FOR[c], qty: qty[i]! }));
}

/**
 * After assembly, re-audit with the real role data and swap the weakest theme cards for the best
 * pool cards of any role still below its minimum. Pure code; at most `maxSwaps` swaps.
 */
export function repairRoles(result: BuildResult, pool: PoolCard[], preset: BracketPreset, tags?: TagMap, maxSwaps = 10): BuildResult {
  const fixes: Array<{ check: string; role: Role }> = [
    { check: "ramp", role: "ramp" },
    { check: "draw", role: "draw" },
    { check: "interaction", role: "removal" },
    { check: "wipes", role: "wipe" },
  ];
  let r = result;
  for (let i = 0; i < maxSwaps; i++) {
    const audit = auditDeck({ entries: r.entries, preset, tags });
    const low = fixes.find((f) => audit.checks.find((c) => c.id === f.check)?.status === "fail" && Number(audit.checks.find((c) => c.id === f.check)!.value) < (preset.targets[f.check as "ramp"]?.min ?? 0));
    if (!low) break;
    const usedIds = new Set(r.chosen.map((c) => c.card.oracleId));
    const add = pool.find((p) => !usedIds.has(p.card.oracleId) && p.roles.includes(low.role) && !isLandCard(p.card) && !(p.card.gameChanger && preset.gameChangers.max !== null && audit.metrics.gameChangers!.value >= preset.gameChangers.max));
    const victims = r.chosen
      .filter((c) => c.slot === "theme" && !c.card.gameChanger)
      .sort((a, b) => a.inclusion + a.synergy * 0.5 - (b.inclusion + b.synergy * 0.5));
    const cut = victims.find((v) => !audit.cards.find((c) => c.name === v.card.name)?.classification.roles.some((x) => ["ramp", "draw", "removal", "wipe"].includes(x)));
    if (!add || !cut) break;
    const chosen = r.chosen.map((c) => (c === cut ? { card: add.card, slot: ([...SLOT_NAMES].find((s) => SLOT_ROLE[s] === low.role) ?? "theme") as SlotName, source: "filled" as const, reason: `Added to reach the ${ROLE_LABELS[low.role].toLowerCase()} target`, inclusion: add.inclusion, synergy: add.synergy } : c));
    const entries = r.entries.map((e) => (e.card?.oracleId === cut.card.oracleId ? { inputName: add.card.name, quantity: 1, isCommander: false, card: add.card } : e));
    r = { ...r, chosen, entries, notes: [...r.notes, `Swapped ${cut.card.name} for ${add.card.name} to reach the ${ROLE_LABELS[low.role].toLowerCase()} target.`] };
  }
  return r;
}

/** Decklist text for a build (commander block first, then the rest). */
export function buildToText(result: BuildResult): string {
  const cmd = result.entries.filter((e) => e.isCommander).map((e) => `1 ${e.card!.name}`);
  const rest = result.entries
    .filter((e) => !e.isCommander)
    .map((e) => `${e.quantity} ${e.card?.name ?? e.inputName}`)
    .sort((a, b) => a.replace(/^\d+ /, "").localeCompare(b.replace(/^\d+ /, "")));
  return [...cmd, "", ...rest].join("\n") + "\n";
}
