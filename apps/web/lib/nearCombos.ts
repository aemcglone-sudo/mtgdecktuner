import { type Card, type NearCombo, addProblem, getPreset, rankNearCombos } from "@commander-tuner/core";
import type { DeckRow } from "./decks";
import { analysisJob } from "./jobs";
import { getScryfall, getSpellbook } from "./scryfall";

export interface NearComboView {
  combo: NearCombo;
  /** The card that completes it. */
  add: string;
  /** Why it can't be added here (bracket, Arena, legality), if so. */
  problem?: string;
}

/**
 * Combos this deck is one card away from (Commander Spellbook), ranked so the ones built on the
 * deck's own plan come first, each checked against the deck's rules (bracket, colors, Arena).
 */
export async function nearCombos(deck: DeckRow, max = 8): Promise<NearComboView[]> {
  const a = await analysisJob(deck).promise;
  const commanders = a.entries.filter((e) => e.isCommander && e.card).map((e) => e.card!.name);
  const main = a.entries.filter((e) => !e.isCommander && e.card).map((e) => ({ name: e.card!.name, quantity: e.quantity }));
  const found = await getSpellbook().findMyCombos(commanders, main);
  // The primary plan's cards first, then anything a chosen win condition names.
  const focus = (deck.settings.winCons ?? []).flatMap((w) => w.keyCards);
  const ranked = rankNearCombos(found.almost, focus, max);
  if (!ranked.length) return [];

  const scryfall = getScryfall();
  const { found: cards } = await scryfall.resolveNames([...new Set(ranked.map((c) => c.missing[0]!))]);
  const preset = getPreset(deck.settings.bracketId);
  const onlyNames = deck.settings.arenaOnly ? { names: await scryfall.arenaNames(), label: "MTG Arena" } : undefined;
  const ctx = {
    deck: a.entries,
    preset,
    identity: a.validation.commanderIdentity,
    rules: a.rules,
    gameChangers: a.audit.metrics.gameChangers!.value,
    ...(onlyNames ? { onlyNames } : {}),
  };
  const byLower = new Map([...cards.values()].map((c: Card) => [c.name.toLowerCase(), c]));
  return ranked.map((combo) => {
    const add = combo.missing[0]!;
    const card = cards.get(add) ?? byLower.get(add.toLowerCase());
    let problem = card ? addProblem(card, ctx) : "Not found on Scryfall";
    if (!problem && combo.cards.length === 2 && preset.restrictions.twoCardCombos === "forbidden") problem = `Would make a two-card combo, which ${preset.name} doesn't allow`;
    return { combo, add: card?.name ?? add, ...(problem ? { problem } : {}) };
  });
}

/** Missing pieces tuning may add (they pass the deck's rules), with prompt lines describing each combo. */
export async function nearComboCandidates(deck: DeckRow): Promise<{ cards: string[]; lines: string[] }> {
  // The tuning rules forbid new two-card combos unless the bracket allows them outright.
  const twoCardOk = getPreset(deck.settings.bracketId).restrictions.twoCardCombos === "allowed";
  const views = (await nearCombos(deck)).filter((v) => !v.problem && (twoCardOk || v.combo.cards.length > 2));
  return {
    cards: views.map((v) => v.add),
    lines: views.map((v) => `${v.combo.cards.map((n) => (n === v.add ? `[${n}]` : n)).join(" + ")}: ${v.combo.produces.slice(0, 3).join(", ")}`),
  };
}

