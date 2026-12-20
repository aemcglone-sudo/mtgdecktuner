/**
 * Shocklands ("As this land enters, you may pay 2 life. If you don't, it enters tapped."): pay only when the untapped
 * land lets you do more this turn, or keeps up an instant you'd want to cast before your next turn.
 */
import { type AdviceCard, type AdviceInput, recommendPlays } from "./plays";
import type { Color } from "../types";

export interface ShockAdvice {
  pay: boolean;
  /** Reasonable either way. */
  close: boolean;
  headline: string;
  reasons: string[];
}

/** `input` is the turn as it stands with the shockland on its way in (not in hand, not on the battlefield). */
export function adviseShock(land: string, input: AdviceInput & { life: number }, cards: Map<string, AdviceCard>, identity: Color[] = []): ShockAdvice {
  const after = { ...input, landPlayed: true, landsPlayed: (input.landsPlayed ?? (input.landPlayed ? 1 : 0)) + 1, playable: undefined, hand: input.hand.filter((n, i) => i !== input.hand.indexOf(land)) };
  const untapped = recommendPlays({ ...after, battlefield: [...input.battlefield, { name: land }] }, cards, identity);
  const tapped = recommendPlays({ ...after, battlefield: [...input.battlefield, { name: land, tapped: true }] }, cards, identity);
  const gained = untapped.casts.filter((c) => !tapped.casts.some((t) => t.name === c.name)).map((c) => c.name);
  const moreMana = untapped.manaUsed > tapped.manaUsed;
  const low = input.life <= 5;

  if (moreMana && gained.length) {
    if (low) {
      return {
        pay: false,
        close: true,
        headline: `Close call: paying lets you cast ${gained.join(", ")}, but you're at ${input.life} life.`,
        reasons: [`Untapped, ${land} pays for ${gained.join(", ")} this turn.`, `2 life matters at ${input.life}: only pay if that play matters more than surviving a hit.`],
      };
    }
    return {
      pay: true,
      close: false,
      headline: `Pay 2 life: untapped, ${land} lets you cast ${gained.join(", ")} this turn.`,
      reasons: [`With it tapped you can only ${tapped.casts.length ? `cast ${tapped.casts.map((c) => c.name).join(", ")}` : "make your land drop"}.`, `${input.life} life is plenty to spend 2 on tempo.`],
    };
  }
  // Instants or flash you could hold up with it untapped.
  const holdUp = untapped.hold.map((h) => h.name).filter((n) => {
    const c = cards.get(n);
    return c && c.mv <= untapped.manaAvailable - untapped.manaUsed;
  });
  if (holdUp.length && !low) {
    return {
      pay: false,
      close: true,
      headline: `Close call: nothing this turn needs it, but untapped it would keep ${holdUp.join(", ")} available.`,
      reasons: [`Pay 2 only if you expect to cast ${holdUp.join(", ")} before your next turn.`, "Otherwise let it enter tapped: it will be untapped next turn anyway."],
    };
  }
  return {
    pay: false,
    close: false,
    headline: `Don't pay: let ${land} enter tapped. Nothing you can cast this turn needs it, so the 2 life buys nothing.`,
    reasons: [
      untapped.casts.length ? `You can cast ${untapped.casts.map((c) => c.name).join(", ")} either way.` : "You have no spell to cast with it this turn.",
      "It untaps on your next turn, the same as if you'd paid.",
    ],
  };
}
