import { type MillInput, type Tone, judgeCard } from "./mill";
import type { AdviceCard } from "./plays";

/**
 * Sylvan Library: at your draw step you may draw two more cards; then choose two cards drawn this turn, and for each,
 * pay 4 life or put it back on top of your library.
 *
 * The card you don't choose is yours for free. A card you put back is your next draw, so paying 4 life for it is
 * buying one extra card. That's worth it for a card you need soon when your life total can take it.
 */

export interface SylvanInput extends Omit<MillInput, "cards" | "count"> {
  /** The three cards drawn this turn (Forge offers these to choose from). */
  drawn: string[];
  life: number;
  /** Total power of the opponents' creatures: what could hit you before your next turn. */
  threat: number;
}

export interface SylvanAdvice {
  /** The card to keep for free (don't choose it). */
  keep: string;
  /** The two cards to choose (each costs 4 life or goes back). */
  choose: string[];
  /** Of the chosen two, the ones worth 4 life each. */
  pay: string[];
  /** The cards to put back, in the order to pick them: the last one ends up on top (your next draw). */
  back: string[];
  headline: string;
  reasons: Array<{ tone: Tone; text: string }>;
  /** Why each drawn card is worth what it is. */
  why: Record<string, Array<{ tone: Tone; text: string }>>;
}

/** Should you take Sylvan Library's two extra cards? Almost always: you see two more cards and keep the best. */
export function adviseSylvanDraw(input: { library: number; life: number }): { draw: boolean; headline: string; reasons: Array<{ tone: Tone; text: string }> } {
  if (input.library < 4)
    return { draw: false, headline: "Don't draw extra: your library is almost empty.", reasons: [{ tone: "bad", text: `Only ${input.library} cards left in your library.` }] };
  return {
    draw: true,
    headline: "Yes: draw the two extra cards.",
    reasons: [
      { tone: "good", text: "You see two more cards and keep the best of the three for free." },
      { tone: "info", text: "The other two go back on top unless you pay 4 life each, so it costs nothing unless you choose to pay." },
      ...(input.life <= 12 ? [{ tone: "info" as const, text: `At ${input.life} life you'll probably put both back, but you still get to pick the best card and set up your next draws.` }] : []),
    ],
  };
}

/** Which card to keep free, which to pay 4 life for, and which to put back (and in what order). */
export function adviseSylvan(input: SylvanInput, cards: Map<string, AdviceCard>): SylvanAdvice {
  const gy = new Set(input.graveyardTypes);
  const why: SylvanAdvice["why"] = {};
  // Judge each card against what you hold besides the three drawn.
  const others = [...input.hand];
  for (const n of input.drawn) {
    const k = others.indexOf(n);
    if (k >= 0) others.splice(k, 1);
  }
  const ranked = input.drawn
    .map((n, i) => {
      const v = judgeCard(n, { ...input, hand: others }, cards, false, false, gy);
      why[n] = v.reasons;
      return { n, i, value: -v.score, mv: cards.get(n)?.mv ?? 0 };
    })
    .sort((a, b) => b.value - a.value || a.mv - b.mv || a.i - b.i);
  const keep = ranked[0]!.n;
  const rest = ranked.slice(1);
  const choose = rest.map((r) => r.n);

  // Paying: 4 life for an extra card. Keep a cushion above what the board could hit you for.
  const floor = Math.max(16, input.threat * 2 + 8);
  const reasons: SylvanAdvice["reasons"] = [];
  const pay: string[] = [];
  let life = input.life;
  for (const r of rest) {
    const after = life - 4;
    const worth = r.value >= 2 || (r.value >= 1 && after >= 30);
    if (!worth) continue;
    if (after < floor) {
      reasons.push({ tone: "bad", text: `${r.n} is worth having, but paying 4 more life would put you at ${after}, below a safe ${floor}${input.threat ? ` with ${input.threat} power on their side` : ""}.` });
      continue;
    }
    pay.push(r.n);
    life = after;
  }
  // Put back the rest: the better one last, so it's on top and you draw it next turn.
  const back = rest.filter((r) => !pay.includes(r.n)).sort((a, b) => a.value - b.value || b.mv - a.mv).map((r) => r.n);

  // Two copies of a card among the three: call the chosen one "the other X".
  const nm = (n: string) => (n === keep ? `the other ${n}` : n);
  const both = (xs: string[]) => (xs.length === 2 && xs[0] === xs[1] ? `both ${xs[0]}s` : xs.map(nm).join(" and "));
  reasons.unshift({ tone: "good", text: `Keep ${keep} for free: it's the best of the three.` });
  for (const n of pay) reasons.push({ tone: "good", text: `Pay 4 life for ${nm(n)}: it's worth an extra card now (${input.life} life${pay.length === 2 && n === pay[1] ? `, ${input.life - 8} after both` : ""}).` });
  if (back.length === 2 && back[0] === back[1]) reasons.push({ tone: "info", text: `Put back both ${back[0]}s: you'll draw one next turn.` });
  else if (back.length === 2) reasons.push({ tone: "info", text: `Put back ${nm(back[0]!)} first, then ${nm(back[1]!)}: it ends up on top, so it's your next draw.` });
  else if (back.length === 1) reasons.push({ tone: "info", text: `Put ${nm(back[0]!)} back on top: you'll draw it next turn${rest.find((r) => r.n === back[0])!.value < 1 ? " (or see it again with Sylvan Library and pick something better)" : ""}.` });

  const headline =
    pay.length === 2 ? `Keep all three: ${keep} free, and pay 8 life for ${both(pay)}.` : pay.length === 1 ? `Keep ${keep}, pay 4 life for ${nm(pay[0]!)}, put ${nm(back[0]!)} back.` : `Keep ${keep}; put ${both(back)} back (no life).`;
  return { keep, choose, pay, back, headline, reasons, why };
}
