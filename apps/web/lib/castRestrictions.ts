/**
 * Why Forge won't let you cast a card you can pay for: well-known permanents that stop spells. Only used when Forge
 * already refused the card (it isn't in its playable list) and the mana and timing checks found nothing, so a
 * match here names the likely culprit rather than guessing from scratch.
 */
export interface RestrictionCard {
  name: string;
  cmc: number;
  typeLine: string;
  manaCost?: string;
}
export interface RestrictionContext {
  /** Cards on the battlefield: name and whether you control it. */
  table: Array<{ name: string; mine: boolean }>;
  myTurn: boolean;
  /** You could cast a sorcery now: your main phase, empty stack. */
  sorcerySpeed: boolean;
  /** The card is in your hand (not the command zone or the top of your library). */
  fromHand: boolean;
}
export interface Restriction {
  /** Short, for the label on the card. */
  short: string;
  /** The full reason, for hovering. */
  why: string;
}

type Rule = { names: string[]; opponentsOnly?: boolean; applies: (c: RestrictionCard, x: RestrictionContext) => boolean; why: string };

const front = (n: string) => n.split(" // ")[0]!.toLowerCase();
const isCreature = (c: RestrictionCard) => /\bCreature\b/.test(c.typeLine);
const isArtifact = (c: RestrictionCard) => /\bArtifact\b/.test(c.typeLine);

const RULES: Rule[] = [
  { names: ["Void Winnower"], opponentsOnly: true, applies: (c) => c.cmc % 2 === 0, why: "Your opponents can't cast spells with even mana value (0 counts as even)." },
  {
    names: ["Rule of Law", "Arcane Laboratory", "Eidolon of Rhetoric", "Archon of Emeria", "High Noon"],
    applies: () => true,
    why: "Each player can cast only one spell each turn, and you've likely cast yours.",
  },
  { names: ["Deafening Silence"], applies: (c) => !isCreature(c), why: "Each player can cast only one noncreature spell each turn, and you've likely cast yours." },
  { names: ["Ethersworn Canonist"], applies: (c) => !isArtifact(c), why: "A player who cast a nonartifact spell this turn can't cast another one." },
  { names: ["Drannith Magistrate"], opponentsOnly: true, applies: (_c, x) => !x.fromHand, why: "Your opponents can't cast spells from anywhere other than their hands (your commander included)." },
  { names: ["Grand Abolisher", "Myrel, Shield of Argive", "Dragonlord Dromoka", "Kutzil, Malamet Exemplar"], opponentsOnly: true, applies: (_c, x) => !x.myTurn, why: "Its controller's opponents can't cast spells during that player's turn." },
  { names: ["Teferi, Time Raveler", "Teferi, Mage of Zhalfir"], opponentsOnly: true, applies: (_c, x) => !x.sorcerySpeed, why: "You can cast spells only when you could cast a sorcery (your main phase, empty stack)." },
  { names: ["Dosan the Falling Leaf"], applies: (_c, x) => !x.myTurn, why: "Players can cast spells only during their own turns." },
  { names: ["Gaddock Teeg"], applies: (c) => !isCreature(c) && (c.cmc >= 4 || /\{X\}/.test(c.manaCost ?? "")), why: "Noncreature spells with mana value 4 or more, or with {X} in their cost, can't be cast." },
  { names: ["Meddling Mage", "Nevermore", "Alhammarret, High Arbiter", "Voidstone Gargoyle", "Declaration of Naught"], opponentsOnly: true, applies: () => true, why: "It names a card that can't be cast, probably this one." },
  { names: ["Archon of Valor's Reach"], opponentsOnly: true, applies: () => true, why: "Players can't cast spells of the card type it named; this may be that type." },
];

export function castRestriction(card: RestrictionCard, x: RestrictionContext): Restriction | undefined {
  for (const r of RULES) {
    const by = x.table.find((t) => r.names.some((n) => front(n) === front(t.name)) && !(r.opponentsOnly && t.mine));
    if (by && r.applies(card, x)) return { short: by.name.split(",")[0]!, why: `${by.name}${by.mine ? " (yours)" : ""}: ${r.why}` };
  }
  return undefined;
}
