import type { ResolvedEntry } from "../types";

/** A deck's play style in the words players use ("Landfall", "Aristocrats", "Spellslinger"), for deck tiles. */
export interface DeckStyle {
  label: string;
  /** A few cards that show it, the commander first. */
  cards: string[];
}

interface Theme {
  label: string;
  /** Oracle text (or type line) that marks a card as part of the theme. */
  test: (text: string, type: string) => boolean;
  /** Cards needed before a non-commander theme counts (themes like Lifegain show up in many decks by accident). */
  min: number;
}

const T = (label: string, re: RegExp, min = 8, type?: RegExp): Theme => ({ label, test: (x, t) => re.test(x) || (!!type && type.test(t)), min });

const THEMES: Theme[] = [
  T("Landfall", /\blandfall\b|whenever a land (?:card )?(?:you control )?enters|play an additional land|play (?:two )?additional lands|lands? cards? from your graveyard|put (?:up to )?(?:a|two|one) (?:basic )?land cards? .*onto the battlefield/i, 8),
  T("Storm", /\bstorm\b/i, 3),
  T("Spellslinger", /whenever you cast an? (?:instant|sorcery|noncreature)|instant (?:and|or) sorcery spells? you cast|copy target (?:instant|sorcery)|\bmagecraft\b|\bprowess\b/i, 7),
  T("Artifacts", /artifacts? you control|whenever (?:you cast )?(?:an|another) artifact|artifact spells?|create (?:a|an|one|two|three|x) .*(?:thopter|servo|construct|clue|powerstone)/i, 8, /^(?!.*\bLand\b).*\bArtifact\b/),
  T("Aristocrats", /sacrifice (?:a|another) creature|whenever (?:a|another) (?:nontoken )?creature (?:you control )?dies|whenever you sacrifice/i, 7),
  T("Tokens", /create (?:a|two|three|four|x|that many|a number of) .*creature tokens?|creatures you control get \+\d|populate/i, 9),
  T("+1/+1 Counters", /\+1\/\+1 counters?|\bproliferate\b/i, 10),
  T("Graveyard", /from (?:a|your) graveyard|\bmill\b|mills? (?:a|two|three|x|that many) cards?|leaves? your graveyard|cards? in your graveyard|\bflashback\b|\bescape\b|\bdredge\b/i, 9),
  T("Voltron", /equipped creature|enchanted creature gets|\bequip\b|attach/i, 9),
  T("Lifegain", /whenever you gain life|you gain (?:\d+|x|that much) life|\blifelink\b/i, 10),
  T("Blink", /exile (?:another )?target (?:nontoken )?creature you control,? then return|return (?:it|that card|those cards) to the battlefield under (?:its owner's|your) control/i, 6),
  T("Enchantress", /enchantment spells?|whenever (?:you cast )?(?:an|another) enchantment|enchantments you control/i, 7),
  T("Superfriends", /loyalty/i, 6, /\bPlaneswalker\b/),
  T("Mill", /(?:target|each) (?:player|opponent) mills|mills? .* cards?.*each opponent/i, 6),
  T("Treasure", /treasure/i, 7),
  T("Wheels", /each player (?:discards|shuffles) (?:their|his or her) hand|each player draws (?:seven|7)|whenever an opponent draws/i, 5),
];

const TYPE_SKIP = new Set(["Human", "Warrior", "Wizard", "Soldier", "Shaman", "Cleric", "Rogue", "Druid", "Advisor", "Noble", "Knight", "Monk", "Scout", "Peasant", "Citizen", "Artificer"]);

/**
 * The deck's main style: each theme scores one point per card that fits it and six for a commander
 * that does (the commander is what the deck is built around). A creature type shared by half of
 * the creatures, or named by the commander, makes it a tribal deck ("Elves"). Nothing clear: "Goodstuff".
 */
export function deckStyle(entries: ResolvedEntry[]): DeckStyle {
  const cards = entries.filter((e) => e.card);
  const commanders = cards.filter((e) => e.isCommander);
  const cmdText = commanders.map((e) => e.card!.oracleText).join("\n");
  let best: { label: string; score: number; cards: string[] } | undefined;
  for (const th of THEMES) {
    const hits: string[] = [];
    let score = 0;
    let deck = 0;
    for (const e of cards) {
      const c = e.card!;
      if (/\bLand\b/.test(c.typeLine) && th.label !== "Landfall") continue;
      if (!th.test(c.oracleText, c.typeLine)) continue;
      const n = e.isCommander ? 6 : e.quantity;
      score += n;
      if (!e.isCommander) deck += e.quantity;
      hits.push(c.name);
    }
    const cmdFits = commanders.some((e) => th.test(e.card!.oracleText, e.card!.typeLine));
    if (!cmdFits && deck < th.min) continue;
    if (!best || score > best.score) best = { label: th.label, score, cards: [...commanders.filter((e) => hits.includes(e.card!.name)).map((e) => e.card!.name), ...hits.filter((h) => !commanders.some((c) => c.card!.name === h))].slice(0, 4) };
  }

  // Tribal: the most common creature type, if the commander names it or a third of the creatures share it.
  const counts = new Map<string, number>();
  let creatures = 0;
  for (const e of cards) {
    const t = e.card!.typeLine;
    if (!/\bCreature\b/.test(t)) continue;
    creatures += e.quantity;
    const sub = t.split("—")[1]?.trim().split(/\s+/) ?? [];
    for (const s of new Set(sub)) if (!TYPE_SKIP.has(s) && s !== "//") counts.set(s, (counts.get(s) ?? 0) + e.quantity);
  }
  const [tribe, n] = [...counts].sort((a, b) => b[1] - a[1])[0] ?? ["", 0];
  // The commander cares about the type ("other Elves you control", "Goblin spells"), not just makes tokens of it.
  const names = `(?:${tribe}|${plural(tribe)})`;
  const named = !!tribe && new RegExp(`\\b${names} (?:you control|spells?|cards?|creatures?)\\b|\\b(?:other|each|another) ${names}\\b(?! token)`, "i").test(cmdText);
  if (tribe && n >= 12 && (named || n >= creatures / 2)) {
    const label = `${plural(tribe)} tribal`;
    // A commander that cares about the type counts the tribe double against the other themes.
    if (!best || (named ? 2 * n : n) >= best.score) return { label, cards: cards.filter((e) => e.card!.typeLine.includes(tribe)).map((e) => e.card!.name).slice(0, 4) };
  }
  return best ? { label: best.label, cards: best.cards } : { label: "Goodstuff", cards: commanders.map((e) => e.card!.name) };
}

function plural(t: string): string {
  if (t === "Borg" || t === "Fish" || t === "Sheep") return t;
  if (/[^aeiou]y$/.test(t)) return t.slice(0, -1) + "ies";
  if (/(?:s|x|ch|sh)$/.test(t)) return t + "es";
  if (t === "Elf") return "Elves";
  if (t === "Dwarf") return "Dwarves";
  if (t === "Wolf") return "Wolves";
  return t + "s";
}
