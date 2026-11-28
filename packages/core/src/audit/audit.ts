import type { Card, Color, ResolvedEntry } from "../types";
import { COLORS } from "../types";
import { normalizeName } from "../names";
import type { TagMap } from "../scryfall/tagger";
import type { ValidationResult } from "../validate/validate";
import { type BracketPreset, type Range, type TargetId, formatRange, inRange } from "../brackets/presets";
import { type Classification, type Role, ROLE_LABELS, classifyCard, isArtifactCard, isCreatureCard, isLandCard, wipeKind, type WipeKind } from "./roles";
import { basicLandColors, castableCost, countPips, effectiveSource, emptyPips } from "./mana";
import { massLandDenialText } from "./flags";
import type { SpellbookCombo, SpellbookEstimate } from "../spellbook/client";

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
  /** For range checks outside their range: which side. Shown as ↓ Below / ↑ Above instead of Fail. */
  direction?: "below" | "above";
  /** True for checks against a recommended range (lands, ramp, draw…), false/absent for hard rules. */
  range?: boolean;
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
  /** Commander Spellbook's classification of this deck (combos and per-card flags). */
  spellbook?: SpellbookEstimate;
  /** Why Spellbook data is missing, if the lookup failed. */
  spellbookError?: string;
  /** Combo ids the user has reviewed and accepted for this deck. */
  acceptedCombos?: string[];
}

export interface AuditedCombo extends SpellbookCombo {
  accepted: boolean;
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
  colors: Array<{
    color: Color;
    pips: number;
    pipShare: number;
    landSources: number;
    allSources: number;
    pipCards: CardRef[];
    sourceCards: CardRef[];
    /** Outside the commander's color identity (a splash allowed by a deck rule such as Rulebreaker). */
    splash?: boolean;
    /** Most pips of this color on one card, and the rule-of-thumb source count for it. */
    maxPips?: number;
    recommended?: number;
    /** Sources that serve no other splash color (basics of this type, single-color sources). */
    dedicated?: number;
    /** Basic lands of this type, and sources that only work by fetching one. */
    basics?: number;
    fetchers?: number;
    /** Cards that need this color. */
    cardsNeeding?: number;
  }>;
  landAdjustment: LandAdjustment;
  checks: Check[];
  notes: string[];
  combos: AuditedCombo[];
  spellbook?: { bracketTag: string; bracketLabel: string; error?: string };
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
  // What each card really provides here (see effectiveSource): commander-identity rocks make only the
  // commander's colors; basic-land fetchers make any basic the deck runs.
  const commanderCards = cards.filter((c) => c.isCommander).map((c) => cardOf.get(c.name)!).filter(Boolean);
  const identity = [...new Set(commanderCards.flatMap((c) => c.colorIdentity as Color[]))];
  const srcCtx = { identity, basicColors: basicLandColors(library.map((c) => c.name)) };
  const eff = new Map(library.map((c) => [c.name, effectiveSource(cardOf.get(c.name)!, srcCtx)]));
  const maxPip: Record<Color, number> = { W: 0, U: 0, B: 0, R: 0, G: 0 };
  for (const c of nonland) {
    const p = countPips(castableCost(cardOf.get(c.name)!));
    for (const col of COLORS) maxPip[col] = Math.max(maxPip[col], Math.ceil(p[col]));
  }
  const colors = COLORS.map((color) => {
    const provides = (c: { name: string }) => eff.get(c.name)?.colors.includes(color) ?? false;
    const detail = (c: { name: string }, kind: string) => [kind, eff.get(c.name)?.note].filter(Boolean).join(", ");
    const landSrc = library.filter((c) => c.classification.roles.includes("land") && provides(c));
    const otherSrc = ramp.filter((c) => !c.classification.roles.includes("land") && provides(c));
    const splash = commanderCards.length > 0 && !identity.includes(color) && pips[color] > 0;
    // Rule of thumb for a 99-card deck: about 8 sources for a color you need one pip of, 12 for two,
    // 15 for three or more (the more pips on a card, the harder it is to cast on time).
    const recommended = maxPip[color] >= 3 ? 15 : maxPip[color] === 2 ? 12 : 8;
    // Cards that only reach a color by fetching a basic count at most once per basic of that type:
    // with one Swamp, three fetch lands are still only one way to find black.
    const isFetcher = (c: { name: string }) => /fetches/.test(eff.get(c.name)?.note ?? "");
    const basicsOfColor = sumQty(library.filter((c) => basicLandColors([c.name]).has(color)).map((c) => ref(c)));
    let fetchBudget = basicsOfColor;
    const capFetch = (cs: typeof library) =>
      cs.filter((c) => {
        if (!isFetcher(c) || basicLandColors([c.name]).size) return true;
        if (fetchBudget <= 0) return false;
        fetchBudget -= c.qty;
        return true;
      });
    const landCapped = capFetch(landSrc);
    const otherCapped = capFetch(otherSrc);
    const all = [...landSrc, ...otherSrc];
    const counted = [...landCapped, ...otherCapped];
    const splashColors = COLORS.filter((x) => commanderCards.length > 0 && !identity.includes(x) && pips[x] > 0);
    const dedicated = counted.filter((c) => (eff.get(c.name)?.colors ?? []).filter((x) => splashColors.includes(x)).length <= 1);
    const basics = library.filter((c) => basicLandColors([c.name]).has(color));
    const fetchers = all.filter((c) => /fetches/.test(eff.get(c.name)?.note ?? ""));
    return {
      color,
      pips: round2(pips[color]),
      pipShare: totalPips ? round2(pips[color] / totalPips) : 0,
      landSources: sumQty(landCapped.map((c) => ref(c))),
      allSources: sumQty(counted.map((c) => ref(c))),
      pipCards: pipCards[color],
      sourceCards: [
        ...landSrc.map((c) => ref(c, detail(c, "land") + (landCapped.includes(c) ? "" : `; not counted: only ${basicsOfColor} basic(s) of this type to fetch`))),
        ...otherSrc.map((c) => ref(c, detail(c, "ramp") + (otherCapped.includes(c) ? "" : `; not counted: only ${basicsOfColor} basic(s) of this type to fetch`))),
      ],
      ...(splash ? { splash: true, dedicated: sumQty(dedicated.map((c) => ref(c))), basics: sumQty(basics.map((c) => ref(c))), fetchers: sumQty(fetchers.map((c) => ref(c))) } : {}),
      ...(pips[color] > 0 ? { maxPips: maxPip[color], recommended, cardsNeeding: pipCards[color].reduce((a, r) => a + r.qty, 0) } : {}),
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
      range: true,
      ...(ok ? {} : { direction: range.min !== undefined && mt.value < range.min ? ("below" as const) : ("above" as const) }),
      value: digits ? mt.value.toFixed(digits) : `${mt.value}`,
      target: formatRange(range, digits),
      cards: mt.cards,
      note: [note, range.note, mt.note].filter(Boolean).join(" ") || undefined,
    });
  };
  rangeCheck("lands", "Lands", "lands", landAdjustment.effective, 0, landAdjustment.source !== "none" ? landAdjustment.reason : undefined);

  // Splash colors (allowed by a deck rule such as Rulebreaker) need their own sources.
  const splashes = colors.filter((c) => c.splash);
  if (splashes.length) {
    const short = splashes.filter((c) => c.allSources < (c.recommended ?? 8));
    const bad = splashes.filter((c) => c.allSources < Math.ceil((c.recommended ?? 8) * 0.6));
    checks.push({
      id: "splashMana",
      label: "Splash colors: mana sources",
      status: bad.length ? "fail" : short.length ? "warn" : "pass",
      value: splashes.map((c) => `${c.color} ${c.allSources}`).join(" · "),
      target: splashes.map((c) => `${c.color} ${c.recommended}+`).join(" · "),
      cards: splashes.flatMap((c) => [...c.pipCards.map((r) => ({ ...r, detail: `needs ${c.color} (${r.detail} pip${r.detail === "1" ? "" : "s"})` })), ...c.sourceCards.map((r) => ({ ...r, detail: `${c.color} source: ${r.detail}` }))]),
      note:
        `Colors outside the commander's identity (${identity.join("") || "C"}) can only be paid with basics of that type, basic-land fetchers, and lands or rocks that make any color. ` +
        `Command Tower, Arcane Signet and other "commander's color identity" cards don't help a splash. Targets are a rule of thumb: about 8 sources for one pip, 12 for two, 15 for three.`,
    });

    // Fetch lands only reach a color while basics of that type remain in the library.
    const thin = splashes.filter((c) => (c.fetchers ?? 0) > 0 && (c.basics ?? 0) < 3);
    checks.push({
      id: "splashBasics",
      label: "Splash colors: basics for your fetch lands",
      status: thin.length ? "warn" : "pass",
      value: splashes.map((c) => `${c.color} ${c.basics ?? 0}`).join(" · "),
      target: "3+ basics each where fetchers rely on them",
      cards: thin.flatMap((c) => c.sourceCards.filter((r) => /fetches/.test(r.detail ?? "")).map((r) => ({ ...r, detail: `${c.color}: ${r.detail}` }))),
      note: thin.length
        ? thin.map((c) => `${c.color}: ${c.fetchers} card(s) fetch basics but you run ${c.basics} basic${c.basics === 1 ? "" : "s"} of that type, so they can find ${c.color} at most ${c.basics} time${c.basics === 1 ? "" : "s"}.`).join(" ")
        : "Each splash color has enough basics for the cards that fetch them.",
    });

    // A splash color that supports one or two cards costs basics and fixing for little.
    const narrow = splashes.filter((c) => (c.cardsNeeding ?? 0) <= 2 && c.pips <= 2);
    checks.push({
      id: "splashNarrow",
      label: "Splash colors: worth their mana",
      status: narrow.length && splashes.length > 1 ? "warn" : "pass",
      value: splashes.map((c) => `${c.color} ${c.cardsNeeding ?? 0} card${c.cardsNeeding === 1 ? "" : "s"}`).join(" · "),
      target: "each splash color supports 3+ cards, or keep it deliberately",
      cards: narrow.flatMap((c) => c.pipCards.map((r) => ({ ...r, detail: `only ${c.color} card${(c.cardsNeeding ?? 0) === 1 ? "" : "s"}` }))),
      note: narrow.length && splashes.length > 1
        ? `${narrow.map((c) => `${c.color} supports ${c.cardsNeeding} card${c.cardsNeeding === 1 ? "" : "s"} (${c.pips} pip${c.pips === 1 ? "" : "s"})`).join("; ")}. Cutting ${narrow.length === 1 ? "it" : "them"} frees basics and fixing for your main splash; keep ${narrow.length === 1 ? "it" : "them"} if the card is central to the plan.`
        : "Every splash color supports several cards.",
    });
  }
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

  // Mass land denial, extra turns and combos: Commander Spellbook flags plus our own text checks.
  const sb = input.spellbook;
  const sbFlags = new Map((sb?.cards ?? []).map((c) => [normalizeName(c.name), c]));
  const flagOf = (c: AuditedCard) => sbFlags.get(normalizeName(c.name));
  const mld = cards.flatMap((c) => {
    const sources: string[] = [];
    if (flagOf(c)?.massLandDenial) sources.push("Commander Spellbook");
    const t = massLandDenialText(cardOf.get(c.name)!);
    if (t) sources.push(`text: “${t}”`);
    return sources.length ? [ref(c, sources.join("; "))] : [];
  });
  m.massLandDenial = { id: "massLandDenial", label: "Mass land denial", value: sumQty(mld), cards: mld };
  const extraTurnCards = cards.filter((c) => c.classification.roles.includes("extraTurn") || flagOf(c)?.extraTurn);
  m.extraTurns = metric("extraTurns", "Extra-turn cards", extraTurnCards, (c) =>
    [flagOf(c)?.extraTurn ? "Commander Spellbook" : "", c.classification.roles.includes("extraTurn") ? "oracle text / Tagger" : ""].filter(Boolean).join("; "),
  );

  const accepted = new Set(input.acceptedCombos ?? []);
  const combos: AuditedCombo[] = (sb?.combos ?? []).map((c) => ({ ...c, accepted: accepted.has(c.id) }));
  const comboRef = (c: AuditedCombo): CardRef => ({
    name: c.cards.join(" + "),
    qty: 1,
    detail: [c.twoCard !== "no" ? `${c.twoCard} two-card` : `${c.cards.length} cards`, c.bracketLabel, c.accepted ? "accepted by you" : ""].filter(Boolean).join(" · "),
  });
  const r = preset.restrictions;
  const sbNote = input.spellbookError ? `Commander Spellbook unavailable (${input.spellbookError}); only text checks ran.` : undefined;

  checks.push({
    id: "massLandDenial",
    label: "Mass land denial",
    status: !mld.length ? "pass" : r.massLandDenial === "forbidden" ? "fail" : r.massLandDenial === "flag" ? "warn" : "info",
    value: `${m.massLandDenial.value}`,
    target: r.massLandDenial === "allowed" ? "allowed" : "none",
    cards: mld,
    note: sbNote,
  });

  const chainCombos = combos.filter((c) => c.extraTurn);
  const xt = m.extraTurns.value;
  let xtStatus: CheckStatus = "pass";
  let xtNote: string | undefined;
  if (r.extraTurns === "forbidden") xtStatus = xt ? "fail" : "pass";
  else if (r.extraTurns === "noChaining") {
    if (chainCombos.length) {
      xtStatus = "fail";
      xtNote = `Commander Spellbook found an extra-turn loop: ${chainCombos.map((c) => c.cards.join(" + ")).join("; ")}.`;
    } else if (xt >= 2) {
      xtStatus = "warn";
      xtNote = "Several extra-turn cards: make sure they can't be recurred or copied into a chain.";
    }
  } else xtStatus = xt ? "info" : "pass";
  checks.push({
    id: "extraTurns",
    label: "Extra turns",
    status: xtStatus,
    value: `${xt}`,
    target: r.extraTurns === "forbidden" ? "none" : r.extraTurns === "noChaining" ? "no chaining" : "allowed",
    cards: [...m.extraTurns.cards, ...chainCombos.map((c) => comboRef(c))],
    note: [xtNote, sbNote].filter(Boolean).join(" ") || undefined,
  });

  const twoCard = combos.filter((c) => c.twoCard !== "no");
  const pending = twoCard.filter((c) => !c.accepted);
  let tcStatus: CheckStatus;
  if (!twoCard.length) tcStatus = sb ? "pass" : "info";
  else if (r.twoCardCombos === "forbidden") tcStatus = "fail";
  else if (r.twoCardCombos === "flag") tcStatus = pending.length ? "warn" : "pass";
  else tcStatus = "info";
  checks.push({
    id: "twoCardCombos",
    label: "Two-card combos",
    status: tcStatus,
    value: sb ? `${twoCard.length}` : "?",
    target: r.twoCardCombos === "forbidden" ? "none" : r.twoCardCombos === "flag" ? "you decide" : "allowed",
    cards: twoCard.map(comboRef),
    note:
      (r.twoCardCombos === "flag" && pending.length
        ? `${pending.length} combo(s) to review: keep (mark as OK) or cut a piece. Bracket 3 allows them unless they consistently win before turn 7.`
        : undefined) ?? sbNote,
  });

  if (!preset.targets.tutors) {
    checks.push({ id: "tutors", label: "Tutors", status: "info", value: `${m.tutors.value}`, target: "—", cards: m.tutors.cards });
  }
  if (sb) {
    checks.push({
      id: "spellbookEstimate",
      label: "Commander Spellbook's estimate",
      status: "info",
      value: sb.bracketLabel,
      target: "—",
      cards: combos.map(comboRef),
      note: `Spellbook's own label for the deck (not a Bracket number), based on ${combos.length} combo(s) it found and its card lists.`,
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
    combos,
    spellbook: sb ? { bracketTag: sb.bracketTag, bracketLabel: sb.bracketLabel } : input.spellbookError ? { bracketTag: "", bracketLabel: "", error: input.spellbookError } : undefined,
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
