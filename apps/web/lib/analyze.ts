import {
  type AuditReport,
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
import { getScryfall } from "./scryfall";
import type { StoredSettings } from "./decks";

export interface Analysis {
  parse: Pick<ParsedDecklist, "commanders" | "commanderSource" | "errors"> & { ignored: string[] };
  entries: ResolvedEntry[];
  rules: CustomRule[];
  validation: ValidationResult;
  audit: AuditReport;
  warnings: string[];
}

/** Parse → resolve on Scryfall → validate → fetch Tagger roles → audit. All numbers come from core code. */
export async function analyze(text: string, settings: StoredSettings = {}): Promise<Analysis> {
  const client = getScryfall();
  let parsed = parseDecklist(text);
  if (settings.commanders?.length) parsed = withCommanders(parsed, settings.commanders);
  else parsed = withFirstLineCommander(parsed);

  const { entries, warnings } = await resolveDecklist(parsed, client);
  const commanders = entries.filter((e) => e.isCommander).filter(isVerified).map((e) => e.card);
  const detected = detectCustomRules(commanders);
  const rules = settings.rules
    ? [...settings.rules.filter((r) => !r.id.startsWith("rulebreaker:") || detected.some((d) => d.id === r.id)), ...detected.filter((d) => !settings.rules!.some((r) => r.id === d.id))]
    : detected;
  const preset = getPreset(settings.bracketId);
  const validation = validateDeck(entries, { customRules: rules, expectedSize: preset.deckSize });

  const verified = entries.filter(isVerified).map((e) => e.card);
  const tagResult = await fetchCardTags(client, verified);
  warnings.push(...tagResult.warnings);
  let gameChangerNames: string[] | undefined;
  try {
    gameChangerNames = (await client.gameChangers()).map((c) => c.name);
  } catch (err) {
    warnings.push(`Could not refresh the Game Changer list (${(err as Error).message}); using each card's own flag.`);
  }

  const audit = auditDeck({
    entries,
    preset,
    tags: tagResult.tags,
    tagsUnavailable: tagResult.unavailable,
    overrides: settings.overrides,
    gameChangerNames,
    settings: settings.deck,
    validation,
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
    warnings,
  };
}
