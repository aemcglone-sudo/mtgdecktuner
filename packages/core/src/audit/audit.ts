import type { Card, Color, ResolvedEntry } from "../types";
import { COLORS } from "../types";
import { normalizeName } from "../names";
import type { TagMap } from "../scryfall/tagger";
import type { ValidationResult } from "../validate/validate";
import { type BracketPreset, type Range, type TargetId, formatRange, inRange } from "../brackets/presets";
import { type Classification, type Role, ROLE_LABELS, classifyCard, isArtifactCard, isCreatureCard, isLandCard, wipeKind, type WipeKind } from "./roles";
import { castableCost, countPips, emptyPips, producedColors } from "./mana";

/** A card behind a number, so every figure can be traced. */
export interface CardRef {
  name: string;
  qty: number;
  detail?: string;
}

export interface Metric {
  id: string;
  label: string;
  value: number;
  cards: CardRef[];
  note?: string;
}

export type CheckStatus = "pass" | "fail" | "warn" | "info";

export interface Check {
  id: string;
  label: string;
  status: CheckStatus;
  value: string;
  target: string;
  cards: CardRef[];
  note?: string;
}

export interface AuditedCard {
  name: string;
  qty: number;
  isCommander: boolean;
  cmc: number;
  typeLine: string;
  gameChanger: boolean;
  classification: Classification;
  wipeKind?: WipeKind;
}

export interface DeckSettings {
  /** Manual land target for this deck; replaces the preset range and the auto adjustment. */
  landTarget?: { min?: number; max?: number };
  /** Default true. */
  autoLandAdjustment?: boolean;
}

export interface AuditInput {
  entries: ResolvedEntry[];
  preset: BracketPreset;
  tags?: TagMap;
  /** oracleIds whose tags could not be fetched (classified by text only). */
  tagsUnavailable?: Set<string>;
  /** Manual role overrides keyed by card name. */
  overrides?: Record<string, Role[]>;
  /** Current Game Changer names from Scryfall (`is:gamechanger`). */
  gameChangerNames?: string[];
  settings?: DeckSettings;
  validation?: ValidationResult;
}

export interface LandAdjustment {
  applied: boolean;
  source: "none" | "auto" | "manual";
  reduction: number;
  reason: string;
  base: Range;
  effective: Range;
}

export interface AuditReport {
  presetId: string;
  presetName: string;
  cards: AuditedCard[];
  unverified: string[];
  metrics: Record<string, Metric>;
  curve: { buckets: Array<{ label: string; count: number; cards: CardRef[] }>; average: number; nonlandCount: number };
  colors: Array<{ color: Color; pips: number; pipShare: number; landSources: number; allSources: number; pipCards: CardRef[]; sourceCards: CardRef[] }>;
  landAdjustment: LandAdjustment;
  checks: Check[];
  notes: string[];
}

const COUNTED_ROLES: Role[] = ["ramp", "draw", "removal", "wipe", "protection", "tutor", "wincon", "extraTurn"];
const round2 = (n: number) => Math.round(n * 100) / 100;
const sumQty = (xs: CardRef[]) => xs.reduce((s, x) => s + x.qty, 0);

export function auditDeck(input: AuditInput): AuditReport {
  const { entries, preset } = input;
  const notes: string[] = [];
  const gcNames = new Set((input.gameChangerNames ?? []).map(normalizeName));
  const overrides = new Map(Object.entries(input.overrides ?? {}).map(([k, v]) => [normalizeName(k), v]));

  const unverified = entries.filter((e) => !e.card).map((e) => e.inputName);
  if (unverified.length) notes.push(`${unverified.length} unverified card(s) are excluded from every count.`);

  const cards: AuditedCard[] = [];
  for (const e of entries) {
    const c = e.card;
    if (!c) continue;
    const tags = input.tagsUnavailable?.has(c.oracleId) ? undefined : input.tags?.get(c.oracleId);
    const classification = classifyCard(c, tags, overrides.get(normalizeName(c.name)));
    cards.push({
      name: c.name,
      qty: e.quantity,
      isCommander: e.isCommander,
      cmc: c.cmc,
      typeLine: c.typeLine,
      gameChanger: c.gameChanger || gcNames.has(normalizeName(c.name)),
      classification,
      wipeKind: classification.roles.includes("wipe") ? wipeKind(c) : undefined,
    });
  }
  const cardOf = new Map(entries.filter((e) => e.card).map((e) => [e.card!.name, e.card!]));
  const noTagCards = cards.filter((c) => !c.classification.tagsChecked && c.classification.source === "auto");
  if (noTagCards.length && input.tags) notes.push(`${noTagCards.length} card(s) were classified from oracle text only (Tagger data unavailable).`);

  // Role counts exclude the commander (it lives in the command zone).
  const library = cards.filter((c) => !c.isCommander);
  if (cards.some((c) => c.isCommander)) notes.push("Role counts, curve and pips cover the 99; the commander is not counted.");
  const ref = (c: AuditedCard, detail?: string): CardRef => ({ name: c.name, qty: c.qty, ...(detail ? { detail } : {}) });
  const withRole = (r: Role) => library.filter((c) => c.classification.roles.includes(r));
  const metric = (id: string, label: string, list: AuditedCard[], detail?: (c: AuditedCard) => string | undefined, note?: string): Metric => {
    const refs = list.map((c) => ref(c, detail?.(c)));
    return { id, label, value: sumQty(refs), cards: refs, ...(note ? { note } : {}) };
  };
  const evidenceOf = (r: Role) => (c: AuditedCard) => c.classification.evidence[r]?.join("; ");

  const nonland = library.filter((c) => !c.classification.roles.includes("land"));
  const ramp = withRole("ramp");
  const m: Record<string, Metric> = {};
  m.lands = metric("lands", "Lands", withRole("land"));
  m.ramp = metric("ramp", "Ramp", ramp, evidenceOf("ramp"));
  m.rocks = metric("rocks", "Mana rocks", ramp.filter((c) => isArtifactCard(cardOf.get(c.name)!)));
  m.dorks = metric("dorks", "Mana creatures", ramp.filter((c) => isCreatureCard(cardOf.get(c.name)!)));
  m.draw = metric("draw", "Card draw", withRole("draw"), evidenceOf("draw"));
  const wipes = withRole("wipe");
  m.removal = metric("removal", "Targeted removal & counters", withRole("removal").filter((c) => !wipes.includes(c)), evidenceOf("removal"));
  m.wipes = metric("wipes", "Board wipes", wipes, (c) => c.wipeKind);
  m.interaction = metric("interaction", "Interaction (removal + wipes)", library.filter((c) => c.classification.roles.includes("removal") || c.classification.roles.includes("wipe")));
  m.protection = metric("protection", "Protection", withRole("protection"), evidenceOf("protection"));
  m.wincons = metric("wincons", "Win conditions", withRole("wincon"), evidenceOf("wincon"), "Tagger and text detection is narrow; mark your finishers with a manual override.");
  m.tutors = metric("tutors", "Tutors", withRole("tutor"), evidenceOf("tutor"));
  m.extraTurns = metric("extraTurns", "Extra-turn cards", withRole("extraTurn"));
  m.other = metric("other", "Other", nonland.filter((c) => !c.classification.roles.some((r) => COUNTED_ROLES.includes(r))));
  m.creatures = metric("creatures", "Creatures", library.filter((c) => isCreatureCard(cardOf.get(c.name)!)));
  m.multiRole = metric(
    "multiRole",
    "Multi-role cards",
    library.filter((c) => c.classification.roles.filter((r) => COUNTED_ROLES.includes(r)).length >= 2),
    (c) => c.classification.roles.filter((r) => COUNTED_ROLES.includes(r)).map((r) => ROLE_LABELS[r]).join(" + "),
  );
  m.gameChangers = metric("gameChangers", "Game Changers", cards.filter((c) => c.gameChanger), (c) => (c.isCommander ? "commander" : undefined));
  m.unverified = { id: "unverified", label: "Unverified (excluded)", value: unverified.length, cards: unverified.map((n) => ({ name: n, qty: 1 })) };

  // Curve
  const bucketLabels = ["0", "1", "2", "3", "4", "5", "6", "7+"];
  const buckets = bucketLabels.map((label) => ({ label, count: 0, cards: [] as CardRef[] }));
  let mvTotal = 0;
  let nonlandCount = 0;
  for (const c of nonland) {
    const b = buckets[Math.min(7, Math.floor(c.cmc))]!;
    b.count += c.qty;
    b.cards.push(ref(c));
    mvTotal += c.cmc * c.qty;
    nonlandCount += c.qty;
  }
  const average = nonlandCount ? mvTotal / nonlandCount : 0;
  m.avgManaValue = { id: "avgManaValue", label: "Average mana value (nonland)", value: round2(average), cards: nonland.map((c) => ref(c, `MV ${c.cmc}`)), note: `${round2(mvTotal)} total MV ÷ ${nonlandCount} nonland cards` };
  m.lowCurvePlays = metric("lowCurvePlays", "1–3 mana plays", nonland.filter((c) => c.cmc >= 1 && c.cmc <= 3), (c) => `MV ${c.cmc}`);

  // Pips vs sources
  const pips = emptyPips();
  const pipCards: Record<Color, CardRef[]> = { W: [], U: [], B: [], R: [], G: [] };
  for (const c of nonland) {
    const p = countPips(castableCost(cardOf.get(c.name)!));
    for (const col of COLORS) if (p[col]) {
      pips[col] += p[col] * c.qty;
      pipCards[col].push(ref(c, `${p[col]}`));
    }
  }
  const totalPips = COLORS.reduce((s, c) => s + pips[c], 0);
  const colors = COLORS.map((color) => {
    const landSrc = library.filter((c) => c.classification.roles.includes("land") && producedColors(cardOf.get(c.name)!).includes(color));
    const otherSrc = ramp.filter((c) => !c.classification.roles.includes("land") && producedColors(cardOf.get(c.name)!).includes(color));
    return {
      color,
      pips: round2(pips[color]),
      pipShare: totalPips ? round2(pips[color] / totalPips) : 0,
      landSources: sumQty(landSrc.map((c) => ref(c))),
      allSources: sumQty([...landSrc, ...otherSrc].map((c) => ref(c))),
      pipCards: pipCards[color],
      sourceCards: [...landSrc.map((c) => ref(c, "land")), ...otherSrc.map((c) => ref(c, "ramp"))],
    };
  }).filter((c) => c.pips > 0 || c.allSources > 0);

  // Land target with per-deck adjustment
  const baseLands = preset.targets.lands ?? {};
  const landAdjustment = computeLandAdjustment(preset, baseLands, average, m.ramp.value, input.settings);

  // Checks
  const checks: Check[] = [];
  const v = input.validation;
  if (v) {
    checks.push({
      id: "deck-size",
      label: "Deck size (incl. commander)",
      status: v.sizeDelta === 0 ? "pass" : "fail",
      value: `${v.totalCards}`,
      target: `${v.expectedSize}`,
      cards: [],
      note: v.sizeDelta ? `${Math.abs(v.sizeDelta)} ${v.sizeDelta > 0 ? "over" : "under"}` : undefined,
    });
    const legalityIssues = v.issues.filter((i) => i.severity === "error" && i.code !== "deck-size");
    checks.push({
      id: "legality",
      label: "Legality, color identity, singleton",
      status: legalityIssues.length ? "fail" : "pass",
      value: legalityIssues.length ? `${legalityIssues.length} problem(s)` : "OK",
      target: "no problems",
      cards: legalityIssues.flatMap((i) => i.cards.map((name) => ({ name, qty: 1, detail: i.code }))),
      note: legalityIssues.map((i) => i.message).join(" ") || undefined,
    });
  }

  const rangeCheck = (id: TargetId, label: string, metricId: string, range: Range | undefined, digits = 0, note?: string) => {
    if (!range) return;
    const mt = m[metricId]!;
    const ok = inRange(mt.value, range);
    checks.push({
      id,
      label,
      status: ok ? "pass" : (range.severity ?? "fail") === "warn" ? "warn" : "fail",
      value: digits ? mt.value.toFixed(digits) : `${mt.value}`,
      target: formatRange(range, digits),
      cards: mt.cards,
      note: [note, range.note, mt.note].filter(Boolean).join(" ") || undefined,
    });
  };
  rangeCheck("lands", "Lands", "lands", landAdjustment.effective, 0, landAdjustment.source !== "none" ? landAdjustment.reason : undefined);
  rangeCheck("ramp", "Ramp", "ramp", preset.targets.ramp);
  rangeCheck("draw", "Card draw", "draw", preset.targets.draw);
  rangeCheck("interaction", "Removal / interaction", "interaction", preset.targets.interaction);
  rangeCheck("wipes", "Board wipes", "wipes", preset.targets.wipes);
  rangeCheck("avgManaValue", "Average mana value", "avgManaValue", preset.targets.avgManaValue, 2);
  rangeCheck("lowCurvePlays", "1–3 mana plays", "lowCurvePlays", preset.targets.lowCurvePlays);
  rangeCheck("tutors", "Tutors", "tutors", preset.targets.tutors);
  rangeCheck("protection", "Protection", "protection", preset.targets.protection);

  const gcMax = preset.gameChangers.max;
  checks.push({
    id: "gameChangers",
    label: "Game Changers",
    status: gcMax === null ? "info" : m.gameChangers.value <= gcMax ? "pass" : "fail",
    value: `${m.gameChangers.value}`,
    target: gcMax === null ? "no cap" : `≤ ${gcMax}`,
    cards: m.gameChangers.cards,
    note: input.gameChangerNames ? `Current list from Scryfall (${input.gameChangerNames.length} cards).` : "Based on each card's Scryfall game_changer flag.",
  });

  const threshold = preset.wipes.flagSymmetricWhenCreaturesAtLeast;
  if (m.creatures.value >= threshold && wipes.length) {
    const sym = wipes.filter((c) => c.wipeKind === "symmetric");
    checks.push({
      id: "symmetricWipes",
      label: "Symmetric wipes in a creature deck",
      status: sym.length ? "warn" : "pass",
      value: `${sum(sym)} of ${m.wipes.value}`,
      target: "prefer one-sided or modal",
      cards: sym.map((c) => ref(c, "symmetric")),
      note: `${m.creatures.value} creatures in the 99 (flagged at ${threshold}+).`,
    });
  }

  if (preset.preferMultiRole) {
    checks.push({ id: "multiRole", label: "Multi-role cards", status: "info", value: `${m.multiRole.value}`, target: "more is better", cards: m.multiRole.cards });
  }
  checks.push({ id: "wincons", label: "Win conditions", status: "info", value: `${m.wincons.value}`, target: "—", cards: m.wincons.cards, note: m.wincons.note });
  if (unverified.length) {
    checks.push({ id: "unverified", label: "Unverified cards", status: "fail", value: `${unverified.length}`, target: "0", cards: m.unverified.cards, note: "Excluded from all counts until resolved." });
  }

  return {
    presetId: preset.id,
    presetName: preset.name,
    cards,
    unverified,
    metrics: m,
    curve: { buckets, average: round2(average), nonlandCount },
    colors,
    landAdjustment,
    checks,
    notes,
  };
}

const sum = (xs: AuditedCard[]) => xs.reduce((s, c) => s + c.qty, 0);

export function computeLandAdjustment(
  preset: BracketPreset,
  base: Range,
  avgMV: number,
  rampCount: number,
  settings?: DeckSettings,
): LandAdjustment {
  if (settings?.landTarget && (settings.landTarget.min !== undefined || settings.landTarget.max !== undefined)) {
    const effective = { ...base, ...settings.landTarget };
    return { applied: true, source: "manual", reduction: 0, reason: `Per-deck land target set manually to ${formatRange(effective)}.`, base, effective };
  }
  const rule = preset.landAdjustment;
  const rampMin = preset.targets.ramp?.min ?? 0;
  if (!rule.enabled || settings?.autoLandAdjustment === false || base.min === undefined) {
    return { applied: false, source: "none", reduction: 0, reason: "No adjustment.", base, effective: base };
  }
  if (avgMV > rule.avgManaValueAtMost) {
    return { applied: false, source: "none", reduction: 0, reason: `No adjustment: average MV ${avgMV.toFixed(2)} is above ${rule.avgManaValueAtMost}.`, base, effective: base };
  }
  const extra = Math.max(0, rampCount - rampMin);
  const reduction = Math.min(rule.maxReduction, Math.floor(extra / rule.extraRampPerLand));
  if (!reduction) {
    return { applied: false, source: "none", reduction: 0, reason: `No adjustment: ramp ${rampCount} is not far enough above ${rampMin}.`, base, effective: base };
  }
  const effective = { ...base, min: base.min - reduction };
  return {
    applied: true,
    source: "auto",
    reduction,
    reason: `Low-curve adjustment: average MV ${avgMV.toFixed(2)} ≤ ${rule.avgManaValueAtMost} and ${rampCount} ramp (${extra} above ${rampMin}), so the land minimum drops by ${reduction} to ${effective.min}.`,
    base,
    effective,
  };
}
