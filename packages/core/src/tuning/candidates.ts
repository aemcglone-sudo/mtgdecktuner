import type { Card, Color, ResolvedEntry } from "../types";
import { COLORS } from "../types";
import { nameKeys, normalizeName } from "../names";
import type { BracketPreset } from "../brackets/presets";
import type { AuditReport } from "../audit/audit";
import { type Role, classifyCard } from "../audit/roles";
import { massLandDenialText } from "../audit/flags";
import { type CustomRule, ruleAllowsColorIdentity } from "../rules/custom";
import { type CardPredicate, isBasicLand } from "../rules/predicate";

/** A role the deck needs more of, with the gap computed by code. */
export interface RoleNeed {
  role: Role;
  /** Check id in the audit (e.g. "ramp", "interaction"). */
  checkId: string;
  label: string;
  current: number;
  target: string;
  /** How many cards short of the minimum (0 if the role is only being upgraded). */
  short: number;
}

/** A role the deck has too many of. */
export interface RoleSurplus {
  checkId: string;
  label: string;
  current: number;
  target: string;
  over: number;
}

/**
 * How many swaps the gaps call for, computed in code. One swap can fix a shortfall and a surplus at the
 * same time, so this is the larger of the two totals, plus two for a high average mana value.
 */
export function swapsNeeded(audit: AuditReport, preset: BracketPreset): number {
  const { needs, surpluses } = roleGaps(audit, preset);
  const short = needs.reduce((s, n) => s + n.short, 0);
  const over = surpluses.reduce((s, x) => s + x.over, 0);
  const avg = audit.checks.find((c) => c.id === "avgManaValue");
  const curve = avg?.status === "fail" ? 2 : 0;
  return Math.max(3, Math.min(15, Math.max(short, over) + curve));
}

export interface CandidateQuery {
  role: Role;
  tag: string;
  query: string;
}

export interface Candidate {
  card: Card;
  /** Roles from the searches that found it, plus text-based roles. */
  roles: Role[];
}

/** Which Tagger tag finds candidates for each role check. */
const ROLE_SEARCH: Array<{ checkId: string; role: Role; tag: string; label: string }> = [
  { checkId: "ramp", role: "ramp", tag: "ramp", label: "Ramp" },
  { checkId: "draw", role: "draw", tag: "draw", label: "Card draw" },
  { checkId: "interaction", role: "removal", tag: "removal", label: "Removal / interaction" },
  { checkId: "wipes", role: "wipe", tag: "sweeper", label: "Board wipes" },
  { checkId: "protection", role: "protection", tag: "protection", label: "Protection" },
];

/** Read shortfalls and surpluses from the audit's checks. All arithmetic happens here, in code. */
export function roleGaps(audit: AuditReport, preset: BracketPreset): { needs: RoleNeed[]; surpluses: RoleSurplus[] } {
  const needs: RoleNeed[] = [];
  const surpluses: RoleSurplus[] = [];
  const targets = preset.targets as Record<string, { min?: number; max?: number } | undefined>;
  for (const c of audit.checks) {
    const range = c.id === "lands" ? audit.landAdjustment.effective : targets[c.id];
    if (!range) continue;
    const v = Number(c.value);
    if (!Number.isFinite(v)) continue;
    if (range.min !== undefined && v < range.min) {
      const rs = ROLE_SEARCH.find((r) => r.checkId === c.id);
      if (rs) needs.push({ role: rs.role, checkId: c.id, label: c.label, current: v, target: c.target, short: Math.ceil(range.min - v) });
      else if (c.id === "lands") needs.push({ role: "land", checkId: c.id, label: c.label, current: v, target: c.target, short: Math.ceil(range.min - v) });
    }
    if (range.max !== undefined && v > range.max && c.id !== "avgManaValue") {
      surpluses.push({ checkId: c.id, label: c.label, current: v, target: c.target, over: Math.ceil(v - range.max) });
    }
  }
  return { needs, surpluses };
}

const subtypesIn = (p: CardPredicate): string[] =>
  "any" in p ? p.any.flatMap(subtypesIn) : "all" in p ? p.all.flatMap(subtypesIn) : "subtype" in p ? [p.subtype] : [];

/** Scryfall identity clause, widened by enabled custom rules (e.g. "or t:Angel" for Rulebreaker). */
export function identityClause(identity: Color[], rules: CustomRule[] = []): string {
  const base = `id<=${identity.length ? identity.join("").toLowerCase() : "c"}`;
  const extra = rules.filter((r) => r.enabled && r.kind === "allow-color-identity").flatMap((r) => subtypesIn(r.match));
  return extra.length ? `(${base} or ${[...new Set(extra)].map((t) => `t:${t.toLowerCase()}`).join(" or ")})` : base;
}

export interface CandidateContext {
  audit: AuditReport;
  preset: BracketPreset;
  identity: Color[];
  rules?: CustomRule[];
  /** Roles to search even when their checks pass (e.g. problems seen in simulated games). */
  extraRoles?: Role[];
  /** Search only cards on MTG Arena (that also exist in paper, so the simulator knows them). */
  arenaOnly?: boolean;
}

/**
 * Plan Scryfall searches for candidate adds: one per role the deck is short of; if nothing is short,
 * cheap upgrades for ramp, draw and removal. A high average mana value restricts every search to MV ≤ 3.
 */
export function planCandidateQueries(ctx: CandidateContext): CandidateQuery[] {
  return planQueries(ctx).map((q) => (ctx.arenaOnly ? { ...q, query: q.query.replace("game:paper", ARENA_QUERY) } : q));
}

/** Scryfall filter for cards on MTG Arena that also exist in paper (so the simulator knows them). */
export const ARENA_QUERY = "game:paper game:arena";

function planQueries(ctx: CandidateContext): CandidateQuery[] {
  const { needs } = roleGaps(ctx.audit, ctx.preset);
  const avg = ctx.audit.checks.find((c) => c.id === "avgManaValue");
  const highCurve = avg?.status === "fail" || avg?.status === "warn";
  const gcCap = ctx.preset.gameChangers.max;
  const atCap = gcCap !== null && ctx.audit.metrics.gameChangers!.value >= gcCap;
  const parts = (tag: string, extra = "") =>
    [`otag:${tag}`, "-t:land", identityClause(ctx.identity, ctx.rules), "legal:commander", "game:paper", atCap ? "-is:gamechanger" : "", highCurve ? "mv<=3" : "", extra]
      .filter(Boolean)
      .join(" ");

  const queries: CandidateQuery[] = [];
  for (const n of needs) {
    if (n.role === "land") {
      queries.push({ role: "land", tag: "land", query: [`t:land -t:basic`, identityClause(ctx.identity), "legal:commander", "game:paper", atCap ? "-is:gamechanger" : ""].filter(Boolean).join(" ") });
      continue;
    }
    const rs = ROLE_SEARCH.find((r) => r.role === n.role)!;
    queries.push({ role: rs.role, tag: rs.tag, query: parts(rs.tag) });
  }
  // Splash colors short of sources (or of basics for their fetch lands): search for fixing that works
  // outside the commander's identity. Commander-identity and opponent-dependent producers can't help.
  const manaFlag = ctx.audit.checks.some((c) => (c.id === "splashMana" || c.id === "splashBasics") && (c.status === "fail" || c.status === "warn"));
  if (manaFlag) {
    const legal = ["legal:commander", "game:paper", '-o:"commander\'s color identity"', '-o:"opponent controls could produce"', atCap ? "-is:gamechanger" : ""].filter(Boolean).join(" ");
    queries.push({
      role: "land",
      tag: "fixing",
      query: `t:land -t:basic (o:"mana of any color" or o:"search your library for a basic land" or o:"basic land card") ${identityClause(ctx.identity)} ${legal}`,
    });
    queries.push({
      role: "ramp",
      tag: "fixing",
      query: `-t:land (o:"mana of any color" or o:"search your library for a basic land" or o:"basic land types") ${identityClause(ctx.identity)} ${legal}`,
    });
  }
  for (const role of ctx.extraRoles ?? []) {
    if (queries.some((q) => q.role === role && q.tag !== "fixing")) continue;
    if (role === "land") {
      queries.push({ role: "land", tag: "land", query: [`t:land -t:basic`, identityClause(ctx.identity), "legal:commander", "game:paper", atCap ? "-is:gamechanger" : ""].filter(Boolean).join(" ") });
      continue;
    }
    const rs = ROLE_SEARCH.find((r) => r.role === role);
    if (rs) queries.push({ role: rs.role, tag: rs.tag, query: parts(rs.tag) });
  }
  const roleQueries = () => queries.filter((q) => q.tag !== "fixing");
  if (!roleQueries().length || highCurve) {
    for (const rs of ROLE_SEARCH.slice(0, 3)) {
      if (!roleQueries().some((q) => q.role === rs.role)) queries.push({ role: rs.role, tag: rs.tag, query: parts(rs.tag, highCurve ? "" : "mv<=3") });
    }
  }
  return queries;
}

export interface FilterContext {
  deck: ResolvedEntry[];
  preset: BracketPreset;
  identity: Color[];
  rules?: CustomRule[];
  /** Current Game Changer count in the deck. */
  gameChangers: number;
  /** When set, only cards whose name (normalized) is in this set can be added, e.g. cards on MTG Arena. */
  onlyNames?: { names: Set<string>; label: string };
}

/** Why a card can't be added to this deck, or undefined if it can. Uses only fetched Scryfall data. */
export function addProblem(card: Card, ctx: FilterContext): string | undefined {
  if (card.commanderLegality === "banned") return "Banned in Commander";
  if (card.commanderLegality !== "legal") return "Not legal in Commander";
  const outside = card.colorIdentity.filter((c) => !ctx.identity.includes(c));
  if (outside.length && !ruleAllowsColorIdentity(ctx.rules ?? [], card)) {
    return `Outside the commander's color identity {${ctx.identity.join("") || "C"}} (card is ${COLORS.filter((c) => card.colorIdentity.includes(c)).join("")})`;
  }
  if (ctx.onlyNames && !nameKeys(card).some((k) => ctx.onlyNames!.names.has(k))) return `Not on ${ctx.onlyNames.label}`;
  const inDeck = new Set(ctx.deck.flatMap((e) => (e.card ? nameKeys(e.card) : [normalizeName(e.inputName)])));
  if (nameKeys(card).some((k) => inDeck.has(k)) && !isBasicLand(card)) return "Already in the deck";
  const gcMax = ctx.preset.gameChangers.max;
  if (card.gameChanger && gcMax !== null && ctx.gameChangers >= gcMax) return `Game Changer, and the deck is already at the cap of ${gcMax}`;
  if (ctx.preset.restrictions.massLandDenial === "forbidden" && massLandDenialText(card)) return "Mass land denial is not allowed in this bracket";
  if (ctx.preset.restrictions.extraTurns === "forbidden" && /take an extra turn|extra turn after this one/i.test(card.oracleText)) {
    return "Extra turns are not allowed in this bracket";
  }
  return undefined;
}

/** Merge search results into a de-duplicated candidate list, dropping anything that can't be added. */
export function buildCandidates(results: Array<{ query: CandidateQuery; cards: Card[] }>, ctx: FilterContext, perRole = 25): Candidate[] {
  const byId = new Map<string, Candidate>();
  for (const { query, cards } of results) {
    let kept = 0;
    for (const card of cards) {
      if (kept >= perRole) break;
      if (addProblem(card, ctx)) continue;
      const existing = byId.get(card.oracleId);
      if (existing) {
        if (!existing.roles.includes(query.role)) existing.roles.push(query.role);
        continue;
      }
      const textRoles = classifyCard(card, undefined).roles;
      byId.set(card.oracleId, { card, roles: [...new Set<Role>([query.role, ...textRoles])] });
      kept++;
    }
  }
  return [...byId.values()];
}
