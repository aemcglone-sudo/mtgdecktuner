import type { Card } from "../types";
import { parseTypeLine } from "../rules/predicate";

export const ROLES = ["land", "ramp", "draw", "removal", "wipe", "protection", "tutor", "wincon", "extraTurn"] as const;
export type Role = (typeof ROLES)[number];

export const ROLE_LABELS: Record<Role, string> = {
  land: "Land",
  ramp: "Ramp",
  draw: "Card draw",
  removal: "Removal",
  wipe: "Board wipe",
  protection: "Protection",
  tutor: "Tutor",
  wincon: "Win condition",
  extraTurn: "Extra turn",
};

/** Which Tagger tags imply which role. */
const TAG_ROLE: Record<string, Role> = {
  ramp: "ramp",
  draw: "draw",
  removal: "removal",
  counterspell: "removal",
  sweeper: "wipe",
  protection: "protection",
  tutor: "tutor",
  "win-condition": "wincon",
  "extra-turn": "extraTurn",
};

export interface Classification {
  roles: Role[];
  /** Why each role was assigned (tag, text match, or manual override). */
  evidence: Partial<Record<Role, string[]>>;
  /** Tags or text hits that were deliberately not counted, with the reason. */
  ignored: string[];
  source: "override" | "auto";
  /** False when Tagger data was unavailable and only text heuristics ran. */
  tagsChecked: boolean;
}

/** Remove reminder text "(...)" so cycling/keyword reminders don't look like real effects. */
export const stripReminder = (t: string) => t.replace(/\([^)]*\)/g, "");

export const isLandCard = (c: Card) => parseTypeLine(c.faces[0]?.typeLine ?? c.typeLine).types.has("land");
export const isCreatureCard = (c: Card) => parseTypeLine(c.faces[0]?.typeLine ?? c.typeLine).types.has("creature");
export const isArtifactCard = (c: Card) => parseTypeLine(c.faces[0]?.typeLine ?? c.typeLine).types.has("artifact");

const LAND_WORDS = "(?:basic )?(?:land|lands|Plains|Island|Swamp|Mountain|Forest|basic land)";

/** Text heuristics. Conservative: they supplement Tagger, mostly for cards too new to be tagged. */
const HEURISTICS: Array<{ role: Role; re: RegExp; label: string }> = [
  { role: "ramp", re: /\{T\}[^.]*: Add \{/i, label: "taps for mana" },
  { role: "ramp", re: new RegExp(`search your library for (?:up to \\w+ |a |an )?${LAND_WORDS} cards?[^.]*onto the battlefield`, "i"), label: "puts lands onto the battlefield" },
  { role: "ramp", re: /create (?:a|one|two|\w+) Treasure tokens?/i, label: "makes Treasure" },
  { role: "draw", re: /(?<!opponent |opponents |that player |target player |target opponent )\bdraws? (?:a|an additional|two|three|four|five|seven|X|that many|cards equal to)\b[^.]*?\bcards?\b/i, label: "draws cards" },
  { role: "removal", re: /(?:destroy|exile) (?:up to (?:one|two) )?(?:another )?target (?:nonland |noncreature |nontoken |tapped |attacking )?(?:creature|artifact|enchantment|planeswalker|permanent|nonland permanent)/i, label: "destroys/exiles a target" },
  { role: "removal", re: /counter target (?:\w+ )?spell/i, label: "counters a spell" },
  { role: "removal", re: /deals? (?:\d+|X) damage to (?:any target|target creature|target (?:creature or )?planeswalker)/i, label: "targeted damage" },
  { role: "removal", re: /target creature (?:an opponent controls )?gets -\d+\/-\d+|target creature gets -X\/-X/i, label: "-X/-X to a target" },
  { role: "wipe", re: /(?:destroy|exile) all (?:other )?(?:creatures|nonland permanents|permanents|artifacts|enchantments|nonland, nontoken permanents)/i, label: "destroys/exiles all" },
  { role: "wipe", re: /all (?:other )?creatures get -\d+\/-\d+|each (?:other )?creature gets -/i, label: "shrinks all creatures" },
  { role: "wipe", re: /deals? \d+ damage to each (?:other )?creature/i, label: "damages each creature" },
  { role: "wipe", re: /return all (?:other )?(?:nonland permanents|creatures) to their owners' hands/i, label: "bounces all" },
  { role: "protection", re: /(?:creatures|permanents) you control (?:gain|have) (?:[\w ,]*)(?:hexproof|indestructible|shroud|protection)/i, label: "grants your permanents protection" },
  { role: "protection", re: /equipped creature has (?:[\w ,]*)(?:hexproof|indestructible|shroud|protection)/i, label: "equipment grants protection" },
  { role: "protection", re: /permanents you control phase out/i, label: "phases out your permanents" },
  { role: "tutor", re: /search your library for (?:a|an|up to \w+|any number of) (?!basic land|land|Plains|Island|Swamp|Mountain|Forest|\w+ land)/i, label: "searches your library for a nonland card" },
  { role: "wincon", re: /you win the game|each opponent loses the game|target player loses the game/i, label: "wins the game" },
  { role: "extraTurn", re: /take an extra turn|extra turn after this one/i, label: "takes an extra turn" },
];

const snippet = (text: string, re: RegExp) => {
  const m = re.exec(text);
  return m ? `“${m[0]}”` : "";
};

/**
 * Classify a card's roles from Tagger tags (when available) plus text heuristics,
 * with corrections for known tag over-reach. A manual override replaces everything.
 */
export function classifyCard(card: Card, tags: Set<string> | undefined, override?: Role[]): Classification {
  if (override) {
    const evidence: Classification["evidence"] = {};
    for (const r of override) evidence[r] = ["manual override"];
    return { roles: [...override], evidence, ignored: [], source: "override", tagsChecked: tags !== undefined };
  }

  const text = stripReminder(card.oracleText);
  const evidence: Classification["evidence"] = {};
  const ignored: string[] = [];
  const add = (r: Role, why: string) => (evidence[r] ??= []).push(why);

  if (isLandCard(card)) {
    add("land", "type line: Land");
    for (const t of tags ?? []) if (TAG_ROLE[t]) ignored.push(`otag:${t} (lands count only as lands)`);
    return { roles: ["land"], evidence, ignored, source: "auto", tagsChecked: tags !== undefined };
  }

  for (const t of tags ?? []) {
    const role = TAG_ROLE[t];
    if (role) add(role, `Scryfall Tagger otag:${t}`);
  }
  for (const h of HEURISTICS) if (h.re.test(text)) add(h.role, `oracle text ${h.label}: ${snippet(text, h.re)}`);

  // Corrections for known Tagger over-reach. Each one is recorded in `ignored`.
  const searchesOnlyLands = /search(?:es)? (?:your|their) library/i.test(text) && !HEURISTICS.find((h) => h.role === "tutor")!.re.test(text);
  if (evidence.tutor && searchesOnlyLands) {
    delete evidence.tutor;
    ignored.push("tutor: only searches for lands");
  }
  const opponentOnlySearch = /its controller may search|that player may search|its controller searches/i.test(text) && !/you may search|search your library/i.test(text) && !/Add \{/.test(text);
  if (evidence.ramp && opponentOnlySearch) {
    delete evidence.ramp;
    ignored.push("ramp: the land search is for an opponent");
  }
  if (evidence.draw && !/\bdraw/i.test(text)) {
    delete evidence.draw;
    ignored.push("draw: only from reminder text (e.g. cycling)");
  }

  // A wipe is not also spot removal unless the text targets something.
  if (evidence.wipe && evidence.removal && !/\btarget\b/i.test(text)) {
    delete evidence.removal;
    ignored.push("removal: covered by the board-wipe role (no targeted mode)");
  }

  const roles = ROLES.filter((r) => evidence[r]);
  return { roles, evidence, ignored, source: "auto", tagsChecked: tags !== undefined };
}

export type WipeKind = "one-sided" | "modal" | "symmetric";

/** How a board wipe treats your own board. */
export function wipeKind(card: Card): WipeKind {
  const t = stripReminder(card.oracleText);
  if (/(?:creatures|permanents|nonland permanents) (?:your opponents control|you don't control)|each opponent sacrifices|each creature your opponents control/i.test(t)) return "one-sided";
  if (/choose (?:one|two|one or more|up to)\b/i.test(t) || /•/.test(t)) return "modal";
  return "symmetric";
}
