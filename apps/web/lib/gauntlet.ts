import { EDHREC_BRACKET_SLUGS, EdhrecDecks, TopdeckClient, type TournamentDeck, externalDeckToText, getPreset, parseDecklist, resolveDecklist, withFirstLineCommander } from "@commander-tuner/core";
import { getDb } from "./db";
import { createDeck, type DeckRow, uniqueName } from "./decks";
import { getScryfall } from "./scryfall";
import { saveVersion } from "./versions";
import { SqliteCardCache } from "./sqlite-cache";

/** Where a gauntlet deck came from, stored in the deck's settings. */
export interface GauntletSource {
  type: "edhrec-average" | "topdeck";
  label: string;
  url: string;
  /** Tournament result, for TopDeck.gg decks. */
  record?: string;
  event?: string;
  date?: string;
  players?: number;
  standing?: number;
  /** EDHREC had no deck for the chosen bracket, so its all-brackets average was imported. */
  allBrackets?: boolean;
}

const ua = () => process.env.SCRYFALL_USER_AGENT || "CommanderTuner/0.1 (personal deck tool)";
export const edhrecDecks = () => new EdhrecDecks({ userAgent: ua(), cache: new SqliteCardCache(getDb()) });
export function topdeck(): TopdeckClient | undefined {
  const key = process.env.TOPDECK_API_KEY;
  return key ? new TopdeckClient({ apiKey: key, cache: new SqliteCardCache(getDb()) }) : undefined;
}

async function importText(name: string, text: string, commanders: string[], source: GauntletSource, bracketId?: string): Promise<{ deck: DeckRow; unverified: string[] }> {
  const parsed = withFirstLineCommander(parseDecklist(text));
  const { entries } = await resolveDecklist(parsed, getScryfall(), { suggest: false });
  const unverified = entries.filter((e) => !e.card).map((e) => e.inputName);
  const canonical = entries.filter((e) => e.isCommander && e.card).map((e) => e.card!.name);
  const deck = createDeck(getDb(), uniqueName(getDb(), name), text, { commanders: canonical.length ? canonical : commanders, bracketId, gauntlet: source });
  saveVersion(deck, `Imported from ${source.type === "topdeck" ? "TopDeck.gg" : "EDHREC"}`);
  return { deck, unverified };
}

/** Import EDHREC's average deck for a commander at a bracket. */
export async function importAverageDeck(commander: string, bracketId: string) {
  const res = await getScryfall().resolveNames([commander]);
  const card = res.found.get(commander);
  if (!card) throw new Error(`Scryfall could not find "${commander}".`);
  const preset = getPreset(bracketId);
  const avg = await edhrecDecks().averageDeck([card.name], EDHREC_BRACKET_SLUGS[preset.bracket]);
  if (!avg) throw new Error(`EDHREC has no average deck for ${card.name}.`);
  // Without a deck for the chosen bracket, EDHREC's overall average mixes every bracket: say so.
  const label = avg.allBrackets ? "EDHREC average deck (all brackets)" : `EDHREC average deck (${preset.name.split(" · ")[0]})`;
  const name = avg.allBrackets ? `${card.name} (EDHREC average, all brackets)` : `${card.name} (EDHREC average, ${preset.name.split(" · ")[0]})`;
  const r = await importText(name, externalDeckToText(avg), avg.commanders, { type: "edhrec-average", label, url: avg.url, allBrackets: avg.allBrackets }, preset.id);
  return {
    ...r,
    note: avg.allBrackets ? `EDHREC has no ${preset.name.split(" · ")[0]} average deck for ${card.name}, so this is its average across all brackets. Check its measured bracket before using it.` : undefined,
  };
}

/** Import one tournament deck (found again in the cached TopDeck.gg list by event id and standing). */
export async function importTournamentDeck(tid: string, standing: number, days = 30) {
  const td = topdeck();
  if (!td) throw new Error("TOPDECK_API_KEY is not set.");
  const d = (await td.recentDecks(days)).find((x) => x.tid === tid && x.standing === standing);
  if (!d) throw new Error("That tournament deck is no longer in the recent list; refresh and try again.");
  return importText(`${d.commanders.join(" + ")} (${ordinal(d.standing)}, ${d.event})`, externalDeckToText(d), d.commanders, tournamentSource(d), "bracket-5");
}

const tournamentSource = (d: TournamentDeck): GauntletSource => ({
  type: "topdeck",
  label: `${ordinal(d.standing)} of ${d.players} at ${d.event}`,
  url: d.url,
  record: d.record,
  event: d.event,
  date: d.date,
  players: d.players,
  standing: d.standing,
});

const ordinal = (n: number) => `${n}${["th", "st", "nd", "rd"][n % 100 > 10 && n % 100 < 14 ? 0 : n % 10] ?? "th"}`;
