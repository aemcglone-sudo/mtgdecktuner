import {
  type AuditReport,
  type FinalGate,
  type ProtectRule,
  detectProtectRules,
  mergeProtectRules,
  protectedCards,
  type SpellbookEstimate,
  finalListGate,
  type CustomRule,
  type ParsedDecklist,
  type ResolvedEntry,
  type ValidationResult,
  auditDeck,
  detectCustomRules,
  fetchCardTags,
  getPreset,
  isVerified,
  parseDecklist,
  resolveDecklist,
  validateDeck,
  withCommanders,
  withFirstLineCommander,
} from "@commander-tuner/core";
import { getScryfall, getSpellbook } from "./scryfall";
import type { StoredSettings } from "./decks";

export interface Analysis {
  parse: Pick<ParsedDecklist, "commanders" | "commanderSource" | "errors"> & { ignored: string[] };
  entries: ResolvedEntry[];
  rules: CustomRule[];
  validation: ValidationResult;
  audit: AuditReport;
  /** Whether the list can be presented as final (size, legality, identity, Game Changer cap). */
  gate: FinalGate;
  /** Rules that stop tuning from cutting cards, and the cards each protects. */
  protect: ProtectRule[];
  protectedCards: Array<[name: string, rule: string]>;
  /** How many deck cards each protection rule matches (a card can match several). */
  protectCounts: Record<string, number>;
  warnings: string[];
}

export interface Progress {
  /** 0-100. */
  pct: number;
  /** What is happening now, for display. */
  stage: string;
}
export type ProgressFn = (p: Progress) => void;

/** Parse → resolve on Scryfall → validate → fetch Tagger roles → audit. All numbers come from core code. */
export async function analyze(text: string, settings: StoredSettings = {}, onProgress: ProgressFn = () => {}): Promise<Analysis> {
  const client = getScryfall();
  onProgress({ pct: 2, stage: "Looking up cards on Scryfall" });
  let parsed = parseDecklist(text);
  if (settings.commanders?.length) parsed = withCommanders(parsed, settings.commanders);
  else parsed = withFirstLineCommander(parsed);

  const { entries, warnings } = await resolveDecklist(parsed, client);
  onProgress({ pct: 15, stage: "Checking legality and color identity" });
  const commanders = entries.filter((e) => e.isCommander).filter(isVerified).map((e) => e.card);
  const detected = detectCustomRules(commanders);
  const rules = settings.rules
    ? [...settings.rules.filter((r) => !r.id.startsWith("rulebreaker:") || detected.some((d) => d.id === r.id)), ...detected.filter((d) => !settings.rules!.some((r) => r.id === d.id))]
    : detected;
  const preset = getPreset(settings.bracketId);
  const validation = validateDeck(entries, { customRules: rules, expectedSize: preset.deckSize });

  const verified = entries.filter(isVerified).map((e) => e.card);
  const tagResult = await fetchCardTags(client, verified, undefined, undefined, (done, total) =>
    onProgress({
      pct: 15 + Math.round((total ? done / total : 1) * 72),
      stage: total ? `Looking up card roles on Scryfall · ${done} of ${total}` : "Card roles cached",
    }),
  );
  onProgress({ pct: 88, stage: "Finding combos with Commander Spellbook" });
  let spellbook: SpellbookEstimate | undefined;
  let spellbookError: string | undefined;
  try {
    spellbook = await getSpellbook().estimateBracket(
      entries.filter((e) => e.isCommander && e.card).map((e) => e.card!.name),
      entries.filter((e) => !e.isCommander && e.card).map((e) => ({ name: e.card!.name, quantity: e.quantity })),
    );
  } catch (err) {
    spellbookError = (err as Error).message;
    warnings.push(`Combo check unavailable: ${spellbookError}. Land-denial and extra-turn checks used card text only.`);
  }
  onProgress({ pct: 94, stage: "Fetching the current Game Changer list" });
  warnings.push(...tagResult.warnings);
  let gameChangerNames: string[] | undefined;
  try {
    gameChangerNames = (await client.gameChangers()).map((c) => c.name);
  } catch (err) {
    warnings.push(`Could not refresh the Game Changer list (${(err as Error).message}); using each card's own flag.`);
  }

  onProgress({ pct: 97, stage: "Building the report" });
  const deckCards = entries.filter((e) => !e.isCommander && e.card).map((e) => e.card!);
  const protect = mergeProtectRules(settings.protect, detectProtectRules(commanders, deckCards, spellbook?.combos ?? []));
  const audit = auditDeck({
    entries,
    preset,
    tags: tagResult.tags,
    tagsUnavailable: tagResult.unavailable,
    overrides: settings.overrides,
    gameChangerNames,
    settings: settings.deck,
    validation,
    spellbook,
    spellbookError,
    acceptedCombos: settings.acceptedCombos,
  });
  return {
    parse: {
      commanders: parsed.commanders,
      commanderSource: parsed.commanderSource,
      errors: parsed.errors,
      ignored: parsed.ignored.map((l) => `${l.quantity} ${l.name}`),
    },
    entries,
    rules,
    validation,
    audit,
    gate: finalListGate(validation, audit),
    protect,
    protectedCards: [...protectedCards(protect, deckCards)],
    protectCounts: Object.fromEntries(protect.map((r) => [r.id, protectedCards([{ ...r, enabled: true }], deckCards).size])),
    warnings,
  };
}
