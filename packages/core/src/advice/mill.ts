import type { AdviceCard } from "./plays";

/**
 * "You may mill a card": should you? And for surveil/scry, which cards to keep on top.
 *
 * Milling a card you can't see doesn't change what you draw on average, so a blind mill is free
 * unless your library is running low. What tips it: card types for delirium, a deck that uses its
 * graveyard, and (when you can see it) whether the top card is one you want to draw next.
 */

export type Tone = "good" | "bad" | "info";

export interface MillInput {
  /** The cards that would go to the graveyard, when you can see them (e.g. Muad'Dib lets you look at the top card). Empty when unknown. */
  cards: string[];
  /** How many cards would be milled. */
  count: number;
  /** Cards left in your library. */
  library: number;
  /** Card types already in your graveyard (Forge's names: Creature, Land…). */
  graveyardTypes: string[];
  hand: string[];
  /** Your permanents. */
  battlefield: string[];
  /** Every card in the deck, to see whether it uses its graveyard. */
  deck: string[];
  /** Your Nth turn. */
  turn: number;
}

export interface MillAdvice {
  mill: boolean;
  /** True when it's nearly a coin flip. */
  close: boolean;
  headline: string;
  reasons: Array<{ tone: Tone; text: string }>;
}

const TYPES = ["Artifact", "Battle", "Creature", "Enchantment", "Instant", "Kindred", "Land", "Planeswalker", "Sorcery", "Tribal"] as const;

/** Card types on a type line (front face), as Forge names them. */
export function cardTypes(typeLine: string): string[] {
  const front = typeLine.split(" // ")[0]!.split("—")[0]!;
  return TYPES.filter((t) => new RegExp(`\\b${t}\\b`).test(front)).map((t) => (t === "Tribal" ? "Kindred" : t));
}

/** Keywords that let a card be used from the graveyard. */
const FROM_GRAVE = /\b(flashback|escape|unearth|retrace|jump-start|disturb|embalm|eternalize|aftermath|scavenge|encore|mayhem|harmonize)\b/i;
/** Cards that get something out of a full graveyard. */
const USES_GRAVE =
  /\b(from your graveyard|cards? in your graveyard|delirium|threshold|delve|descend|reanimate|return (?:target|up to \w+|all) [^.]*from (?:your|a) graveyard|card types among cards in your graveyard)\b/i;

const deckUses = (deck: string[], cards: Map<string, AdviceCard>) => {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const n of deck) {
    if (seen.has(n)) continue;
    seen.add(n);
    const c = cards.get(n);
    if (c && (USES_GRAVE.test(c.oracleText) || FROM_GRAVE.test(c.oracleText))) out.push(n);
  }
  return out;
};

const isLand = (c?: AdviceCard) => !!c && /\bLand\b/.test(c.typeLine.split(" // ")[0]!);

interface CardVerdict {
  /** > 0: better in the graveyard; < 0: better on top. */
  score: number;
  reasons: Array<{ tone: Tone; text: string }>;
}

/** Is this one card better on top of your library (drawn next) or gone? */
export function judgeCard(name: string, input: Omit<MillInput, "cards" | "count">, cards: Map<string, AdviceCard>, toGrave: boolean, delirium: boolean, gy: Set<string>): CardVerdict {
  const c = cards.get(name);
  const reasons: CardVerdict["reasons"] = [];
  let score = 0;
  const landsInHand = input.hand.filter((n) => isLand(cards.get(n))).length;
  const landsOut = input.battlefield.filter((n) => isLand(cards.get(n))).length;
  if (!c) return { score: 0, reasons: [{ tone: "info", text: `${name}: no card data, so no read on it.` }] };

  if (isLand(c)) {
    if (landsInHand === 0 && landsOut < 6) {
      score -= 3;
      reasons.push({ tone: "bad", text: `${name} is a land, and you have none in hand with only ${landsOut} out. Keep it to draw.` });
    } else if ((landsInHand >= 2 || landsOut >= 7) && input.deck.some((n) => /\bretrace\b/i.test(cards.get(n)?.oracleText ?? ""))) {
      score -= 0.5;
      reasons.push({ tone: "info", text: `${name} is a land, but your deck has retrace: a spare land in hand pays for casting a card from your graveyard.` });
    } else if (landsInHand >= 2 || landsOut >= 7) {
      score += 2;
      reasons.push({ tone: "good", text: `${name} is a land and you have enough (${landsOut} out, ${landsInHand} in hand). A spell is a better draw.` });
    } else {
      score -= 0.5;
      reasons.push({ tone: "info", text: `${name} is a land; you could still use one more (${landsOut} out, ${landsInHand} in hand).` });
    }
  } else {
    const key = c.roles.find((r) => r === "wincon" || r === "tutor" || r === "wipe" || r === "extraTurn");
    const useful = c.roles.find((r) => r === "draw" || r === "removal" || r === "protection" || (r === "ramp" && input.turn <= 6));
    const reach = landsOut + landsInHand + 1;
    if (key) {
      score -= 3;
      reasons.push({ tone: "bad", text: `${name} is a key card (${ROLE_WORD[key]}). Keep it to draw.` });
    } else if (useful) {
      score -= 2;
      reasons.push({ tone: "bad", text: `${name} is a good draw (${ROLE_WORD[useful]}).` });
    } else if (c.mv > reach + 1) {
      score += 1;
      reasons.push({ tone: "good", text: `${name} costs ${c.mv}; you won't cast it for a while.` });
    } else {
      score -= 1;
      reasons.push({ tone: "info", text: `${name} is a spell you can cast soon.` });
    }
  }

  if (toGrave) {
    if (FROM_GRAVE.test(c.oracleText)) {
      const kw = FROM_GRAVE.exec(c.oracleText)![1]!.toLowerCase();
      score += 2;
      reasons.push({ tone: "good", text: `${name} can still be used from the graveyard (${kw}).` });
    }
    if (delirium && gy.size < 4) {
      const fresh = cardTypes(c.typeLine).filter((t) => !gy.has(t));
      if (fresh.length) {
        const after = gy.size + fresh.length;
        score += after >= 4 ? 4 : 2;
        reasons.push({
          tone: "good",
          text: after >= 4 ? `${name} adds ${fresh.join(" and ")}, which turns on delirium (${after}/4 types).` : `${name} adds ${fresh.join(" and ")} toward delirium (${after}/4 types).`,
        });
      }
    }
  }
  return { score, reasons };
}

const ROLE_WORD: Record<string, string> = { wincon: "win condition", tutor: "tutor", wipe: "board wipe", extraTurn: "extra turn", draw: "card draw", removal: "removal", protection: "protection", ramp: "ramp" };

/** Should you take an optional mill? */
export function adviseMill(input: MillInput, cards: Map<string, AdviceCard>): MillAdvice {
  const reasons: MillAdvice["reasons"] = [];
  let score = 0;
  const gy = new Set(input.graveyardTypes.map((t) => (t === "Tribal" ? "Kindred" : t)));
  const users = deckUses(input.deck, cards);
  const delirium = input.deck.some((n) => /\bdelirium\b/i.test(cards.get(n)?.oracleText ?? ""));
  const left = input.library - input.count;

  if (left < 5) {
    score -= 6;
    reasons.push({ tone: "bad", text: `Only ${input.library} cards left in your library. Milling brings you closer to losing by drawing from an empty library.` });
  } else if (left < 15) {
    score -= 1;
    reasons.push({ tone: "info", text: `${input.library} cards left in your library: not many.` });
  }

  if (input.cards.length) {
    for (const n of input.cards) {
      const v = judgeCard(n, input, cards, true, delirium, gy);
      score += v.score;
      reasons.push(...v.reasons);
      // Count its types once for the next card's delirium math.
      for (const t of cardTypes(cards.get(n)?.typeLine ?? "")) gy.add(t);
    }
  } else {
    reasons.push({ tone: "info", text: `You can't see the card${input.count === 1 ? "" : "s"}, so milling doesn't change what you draw on average.` });
    if (delirium && gy.size < 4) {
      score += 1.5;
      reasons.push({ tone: "good", text: `It may add a card type toward delirium (${gy.size}/4 now).` });
    }
  }

  if (users.length >= 3) {
    score += 1;
    reasons.push({ tone: "good", text: `Your deck uses its graveyard: ${users.slice(0, 4).join(", ")}${users.length > 4 ? ` and ${users.length - 4} more` : ""}.` });
  }

  const mill = score > 0;
  const close = Math.abs(score) < 1;
  if (!input.cards.length && score === 0) {
    return { mill: false, close: true, headline: "Either is fine: a blind mill gains and costs nothing here.", reasons };
  }
  const what = input.cards.length ? input.cards.join(", ") : `${input.count === 1 ? "a card" : `${input.count} cards`}`;
  return {
    mill,
    close,
    headline: close ? (mill ? `Mill ${what}: slightly better, it hardly matters.` : `Keep ${what}: slightly better, it hardly matters.`) : mill ? `Mill ${what}.` : `Don't mill: keep ${what} on top.`,
    reasons,
  };
}

export interface ArrangeAdvice {
  /** Cards to keep on top, in draw order. */
  top: string[];
  /** Cards to send to the graveyard (surveil) or bottom (scry). */
  away: string[];
  /** Why, per card. */
  why: Record<string, Array<{ tone: Tone; text: string }>>;
  headline: string;
}

/** Surveil or scry: which cards to keep on top (best first) and which to send away. */
export function adviseArrange(
  input: Omit<MillInput, "cards" | "count"> & { cards: string[]; away: "graveyard" | "bottom" },
  cards: Map<string, AdviceCard>,
): ArrangeAdvice {
  const gy = new Set(input.graveyardTypes.map((t) => (t === "Tribal" ? "Kindred" : t)));
  const delirium = input.deck.some((n) => /\bdelirium\b/i.test(cards.get(n)?.oracleText ?? ""));
  const toGrave = input.away === "graveyard";
  const scored = input.cards.map((n, i) => {
    const v = judgeCard(n, input, cards, toGrave, delirium, gy);
    if (toGrave && v.score > 0) for (const t of cardTypes(cards.get(n)?.typeLine ?? "")) gy.add(t);
    return { n, i, ...v };
  });
  const keep = scored.filter((s) => s.score <= 0).sort((a, b) => a.score - b.score || a.i - b.i);
  const away = scored.filter((s) => s.score > 0);
  const where = toGrave ? "graveyard" : "bottom";
  return {
    top: keep.map((s) => s.n),
    away: away.map((s) => s.n),
    why: Object.fromEntries(scored.map((s) => [s.n, s.reasons])),
    headline: !away.length ? "Keep them all on top." : !keep.length ? `Send ${away.length === 1 ? "it" : "all of them"} to the ${where}.` : `Keep ${keep.map((s) => s.n).join(", ")}; ${where}: ${away.map((s) => s.n).join(", ")}.`,
  };
}
