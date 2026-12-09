import type { Card, ResolvedEntry } from "../types";
import { stripReminder } from "../audit/roles";
import type { SpellbookCombo } from "../spellbook/client";

/**
 * A way this deck can win, worked out by the app from the cards' rules text (or written by you).
 * Key cards are the ones the plan depends on: tuning never cuts them.
 */
export interface WinCon {
  id: string;
  title: string;
  /** How it works, in a sentence or two. */
  how: string;
  /** Deck cards the plan depends on (names as in the deck). */
  keyCards: string[];
  /**
   * The cards that actually close the game (a subset of keyCards). When this is a backup plan only
   * these are protected, so tuning can trim its supporting cards to make room for the primary plan.
   */
  finishers?: string[];
  /** How much of the deck points this way: "strong" (built around it), "some", or "a little". */
  strength: "strong" | "some" | "a little";
  source: "app" | "claude" | "you";
}

interface Item {
  card: Card;
  qty: number;
  text: string;
}

const txt = (c: Card) => stripReminder(c.oracleText).replace(/\s+/g, " ");
const isCreature = (c: Card) => /\bCreature\b/.test(c.typeLine);
const isLand = (c: Card) => /\bLand\b/.test(c.typeLine);
const short = (n: string) => n.split(" // ")[0]!;
const list = (names: string[], max = 4) => {
  const u = [...new Set(names)];
  return u.length <= max ? u.join(", ") : `${u.slice(0, max).join(", ")} and ${u.length - max} more`;
};
const strength = (n: number, some: number, strong: number): WinCon["strength"] => (n >= strong ? "strong" : n >= some ? "some" : "a little");

/** Wins once your library is empty (Thassa's Oracle, Jace, Laboratory Maniac and the like). */
const EMPTY_LIBRARY_WIN = /(greater than or equal to the number of cards in your library|library has no cards|no cards in (?:your|their) library|devotion to blue is greater than or equal to the number of cards in your library|would draw a card while your library has no cards|draw a card while your library has no cards)[^.]*win the game|win the game[^.]*(?:no cards in your library|library)/i;
/** Puts cards from your own library into your graveyard. */
const SELF_MILL = /\byou mill\b|\bmill (?:that many|\w+|X) cards?\b|target player mills|each player mills|top [^.]{0,60}of your library into your graveyard|(?:of your library|top \w+ cards)[^]{0,200}?into your graveyard/i;
const ANY_NUMBER = /A deck can have any number of cards named/i;

/**
 * Suggest how a deck wins, from its cards. Each suggestion names the cards it relies on, so you can
 * check it. Ordered with the plans the deck leans on most first.
 */
export function suggestWinCons(entries: ResolvedEntry[], combos: SpellbookCombo[] = []): WinCon[] {
  const items: Item[] = entries.filter((e) => e.card).map((e) => ({ card: e.card!, qty: e.quantity, text: txt(e.card!) }));
  const commanders = entries.filter((e) => e.isCommander && e.card).map((e) => e.card!);
  const names = new Set(items.map((i) => i.card.name));
  const out: WinCon[] = [];
  const count = (xs: Item[]) => xs.reduce((a, i) => a + i.qty, 0);
  const where = (re: RegExp, f: (i: Item) => boolean = () => true) => items.filter((i) => f(i) && re.test(i.text));

  // 1. Engines: "any number of" cards played in bulk, and what they fetch.
  for (const i of items.filter((x) => x.qty >= 4 && ANY_NUMBER.test(x.text))) {
    const fetches = /search your library for an? ([A-Z][\w-]+) (creature )?card/.exec(i.text);
    const payoffs = fetches ? items.filter((x) => x !== i && new RegExp(`\\b${fetches[1]}\\b`).test(x.card.typeLine)) : [];
    const graveyard = /cards named [^.]* from your graveyard/i.test(i.text);
    out.push({
      id: `engine:${i.card.name}`,
      title: `${i.card.name} engine`,
      how:
        `Play many copies of ${i.card.name} (${i.qty} in the deck).` +
        (graveyard ? " It gets stronger with copies in your graveyard, so filling the graveyard (casting, discarding, self-mill) is part of the plan." : "") +
        (fetches ? ` It puts ${fetches[1]} cards onto the battlefield (${payoffs.length} in the deck), and those win the game.` : ""),
      keyCards: [i.card.name, ...payoffs.map((p) => p.card.name)],
      finishers: [i.card.name],
      strength: "strong",
      source: "app",
    });
  }

  // 2. Empty your own library, then win.
  const emptyWins = where(EMPTY_LIBRARY_WIN);
  if (emptyWins.length) {
    const mill = where(SELF_MILL, (i) => !emptyWins.includes(i) && !isLand(i.card));
    const draw = where(/\bdraw (?:two|three|four|five|six|seven|X|\d+) cards\b|draws? cards equal/i, (i) => !emptyWins.includes(i) && !isLand(i.card));
    const helpers = [...mill, ...draw];
    out.push({
      id: "empty-library",
      title: `Empty your library, win with ${list(emptyWins.map((i) => short(i.card.name)), 2)}`,
      how: `Mill and draw through your own library${helpers.length ? ` (${list(helpers.map((i) => short(i.card.name)))})` : ""}, then win with ${list(emptyWins.map((i) => short(i.card.name)), 3)} once it's empty or nearly empty.`,
      keyCards: [...emptyWins, ...mill].map((i) => i.card.name),
      finishers: emptyWins.map((i) => i.card.name),
      strength: strength(emptyWins.length + mill.length / 2, 1.5, 4),
      source: "app",
    });
  }

  // 3. Combos found by Commander Spellbook.
  for (const c of combos.filter((x) => x.relevant).slice(0, 6)) {
    const inDeck = c.cards.filter((n) => names.has(n));
    if (!inDeck.length) continue;
    out.push({
      id: `combo:${c.id}`,
      title: `Combo: ${inDeck.map(short).join(" + ")}`,
      how: `${c.produces.slice(0, 3).join(", ") || "Wins"}${c.requires.length ? ` (also needs ${c.requires.join(", ")})` : ""}.`,
      keyCards: inDeck,
      finishers: inDeck,
      strength: "strong",
      source: "app",
    });
  }

  // 4. Other "you win the game" cards.
  const altWins = where(/\byou win the game\b/i, (i) => !emptyWins.includes(i));
  for (const i of altWins) {
    out.push({
      id: `alt-win:${i.card.name}`,
      title: `Alternate win: ${short(i.card.name)}`,
      how: i.text.split(/(?<=\.)\s/).find((s) => /win the game/i.test(s)) ?? i.text,
      keyCards: [i.card.name],
      finishers: [i.card.name],
      strength: "some",
      source: "app",
    });
  }

  // 5. Poison.
  const poison = items.filter((i) => /\b(infect|toxic|poisonous)\b/i.test(i.text) || /poison counter/i.test(i.text) || i.card.keywords.some((k) => /infect|toxic|poisonous/i.test(k)));
  if (count(poison) >= 4) {
    const prolif = where(/\bproliferate\b/i);
    out.push({
      id: "poison",
      title: "Poison counters",
      how: `Give each opponent 10 poison counters with ${list(poison.map((i) => short(i.card.name)))}${prolif.length ? `, then proliferate (${list(prolif.map((i) => short(i.card.name)), 3)})` : ""}.`,
      keyCards: [...poison, ...prolif].map((i) => i.card.name),
      finishers: [...prolif.slice(0, 2), ...poison.slice(0, 2)].map((i) => i.card.name),
      strength: strength(count(poison), 6, 12),
      source: "app",
    });
  }

  // 6. Drain: life loss to each opponent (aristocrats, triggers).
  const drain = where(/\beach opponent loses \d+|each opponent loses (?:X|that much)|target opponent loses \d+ life|deals \d+ damage to each opponent/i, (i) => !isLand(i.card));
  if (count(drain) >= 5) {
    const outlets = where(/\bSacrifice (?:a|another) (?:creature|permanent|artifact)\b:/);
    out.push({
      id: "drain",
      title: "Drain the table",
      how: `Repeated life loss to every opponent (${list(drain.map((i) => short(i.card.name)))})${outlets.length ? `, fuelled by sacrifice outlets (${list(outlets.map((i) => short(i.card.name)), 3)})` : ""}.`,
      keyCards: [...drain, ...outlets].map((i) => i.card.name),
      finishers: drain.slice(0, 3).map((i) => i.card.name),
      strength: strength(count(drain), 8, 12),
      source: "app",
    });
  }

  // 7. Mill your opponents.
  const millOpp = where(/\b(each opponent|target opponent) mills\b|target player mills (?:X|\d+|half)|each opponent puts the top/i);
  if (count(millOpp) >= 4) {
    out.push({
      id: "mill",
      title: "Mill your opponents",
      how: `Empty every opponent's library (${list(millOpp.map((i) => short(i.card.name)))}).`,
      keyCards: millOpp.map((i) => i.card.name),
      finishers: millOpp.slice(0, 3).map((i) => i.card.name),
      strength: strength(count(millOpp), 6, 10),
      source: "app",
    });
  }

  // 8. Commander damage (voltron).
  const cmdCreatures = commanders.filter(isCreature);
  const gear = items.filter((i) => /\bEquipment\b/.test(i.card.typeLine) || (/\bAura\b/.test(i.card.typeLine) && /enchanted creature gets \+|enchanted creature has/i.test(i.text)));
  if (cmdCreatures.length && count(gear) >= 6) {
    out.push({
      id: "voltron",
      title: `Commander damage with ${short(cmdCreatures[0]!.name)}`,
      how: `Suit up the commander with Equipment and Auras (${list(gear.map((i) => short(i.card.name)))}) and deal 21 commander damage to each opponent.`,
      keyCards: [...cmdCreatures.map((c) => c.name), ...gear.map((i) => i.card.name)],
      finishers: cmdCreatures.map((c) => c.name),
      strength: strength(count(gear), 8, 12),
      source: "app",
    });
  }

  // 9. Go wide: tokens and anthems.
  const tokens = where(/\bcreate (?:a|an|two|three|four|five|X|\d+|that many) [^.]*creature tokens?\b/i, (i) => !isLand(i.card));
  const anthems = where(/creatures you control get \+\d|creatures you control gain|tokens you control get \+/i);
  if (count(tokens) >= 8) {
    out.push({
      id: "go-wide",
      title: "Go wide with tokens",
      how: `Make lots of creature tokens (${list(tokens.map((i) => short(i.card.name)))})${anthems.length ? ` and pump them all (${list(anthems.map((i) => short(i.card.name)), 3)})` : ""}, then attack with everything.`,
      keyCards: [...anthems, ...tokens].map((i) => i.card.name),
      finishers: anthems.slice(0, 3).map((i) => i.card.name),
      strength: strength(count(tokens) + count(anthems), 10, 16),
      source: "app",
    });
  }

  // 10. Creature combat: the default for creature decks; the biggest and evasive ones carry it.
  const creatures = items.filter((i) => isCreature(i.card));
  if (count(creatures) >= 15) {
    // Bigger and evasive creatures carry combat; mana value stands in for size.
    const score = (i: Item) => (i.card.keywords.some((k) => /flying|trample|menace|shadow|fear|intimidate/i.test(k)) ? 2 : 0) + (/can't be blocked/i.test(i.text) ? 2 : 0) + i.card.cmc / 2;
    const threats = [...creatures].sort((a, b) => score(b) - score(a)).slice(0, 8);
    const evasive = creatures.filter((i) => i.card.keywords.some((k) => /flying|trample|menace/i.test(k)));
    out.push({
      id: "combat",
      title: "Win in combat",
      how: `Attack with your creatures (${count(creatures)} in the deck${evasive.length ? `, ${evasive.length} with flying, trample or menace` : ""}), led by ${list(threats.map((i) => short(i.card.name)), 4)}.${anthems.length ? ` Pump them with ${list(anthems.map((i) => short(i.card.name)), 3)}.` : ""}`,
      keyCards: [...threats, ...anthems].map((i) => i.card.name),
      finishers: [...anthems.slice(0, 2), ...threats.slice(0, 2)].map((i) => i.card.name),
      strength: strength(count(creatures), 22, 32),
      source: "app",
    });
  }

  const rank = { strong: 0, some: 1, "a little": 2 } as const;
  return out
    .map((w) => ({ ...w, keyCards: [...new Set(w.keyCards)], finishers: [...new Set(w.finishers ?? [])] }))
    .sort((a, b) => rank[a.strength] - rank[b.strength]);
}

/** Card names from the deck mentioned in your own words, so a written win con protects them too. */
export function cardsNamedIn(text: string, deckNames: string[]): string[] {
  const t = text.toLowerCase();
  return deckNames.filter((n) => {
    const full = n.toLowerCase();
    const front = short(n).toLowerCase();
    const first = front.split(",")[0]!;
    return t.includes(full) || t.includes(front) || (first.length >= 5 && first !== front && t.includes(first));
  });
}

/**
 * Cards a chosen win condition protects. The first chosen one is the primary plan: all its key
 * cards. Backups keep only their finishers (or their first three key cards when none are marked).
 */
export function protectedByWinCon(w: WinCon, primary: boolean): string[] {
  return primary ? w.keyCards : w.finishers?.length ? w.finishers : w.keyCards.slice(0, 3);
}

/** Every protected card with the reason, primary plan first. */
export function winConProtection(chosen: WinCon[]): Array<[card: string, why: string]> {
  const out = new Map<string, string>();
  chosen.forEach((w, i) => {
    for (const n of protectedByWinCon(w, i === 0)) if (!out.has(n)) out.set(n, `${i === 0 ? "primary win condition" : "backup win condition"}: ${w.title}`);
  });
  return [...out];
}

/** The chosen win cons as prompt text for Claude: the first is the primary plan, the rest are backups. */
export function winConLines(chosen: WinCon[]): string[] {
  return chosen.map((w, i) => {
    if (i === 0) return `- PRIMARY: ${w.title}: ${w.how}${w.keyCards.length ? ` Key cards (never cut): ${w.keyCards.join(", ")}.` : ""}`;
    const fin = protectedByWinCon(w, false);
    const rest = w.keyCards.filter((n) => !fin.includes(n));
    return `- BACKUP: ${w.title}: ${w.how} Never cut: ${fin.join(", ") || "(none)"}.${rest.length ? ` Its other cards may be trimmed to make room for the primary plan: ${rest.join(", ")}.` : ""}`;
  });
}
