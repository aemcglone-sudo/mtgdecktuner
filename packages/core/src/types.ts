/** WUBRG color letters as used by Scryfall. Colorless is the empty set. */
export type Color = "W" | "U" | "B" | "R" | "G";
export const COLORS: readonly Color[] = ["W", "U", "B", "R", "G"];

export type Legality = "legal" | "not_legal" | "banned" | "restricted";

export interface CardFace {
  name: string;
  manaCost: string;
  typeLine: string;
  oracleText: string;
}

/**
 * A card as the app sees it. Every field is copied from Scryfall data;
 * nothing here is ever produced by a model.
 */
export interface Card {
  /** Scryfall print id of the representative printing. */
  id: string;
  oracleId: string;
  /** Full name; double-faced and split cards use "Front // Back". */
  name: string;
  layout: string;
  manaCost: string;
  /** Mana value. For DFCs Scryfall reports the front face's value. */
  cmc: number;
  typeLine: string;
  /** Oracle text; multi-face cards have faces joined with "\n//\n". */
  oracleText: string;
  faces: CardFace[];
  colors: Color[];
  colorIdentity: Color[];
  keywords: string[];
  producedMana: string[];
  commanderLegality: Legality;
  gameChanger: boolean;
  scryfallUri: string;
  imageUri?: string;
  /** One image per face for double-faced cards (front first); absent for single-image cards. */
  faceImageUris?: string[];
  /** Cheapest current USD price from Scryfall (non-foil, else foil/etched); null if none listed. */
  priceUsd?: number | null;
  /** ISO timestamp when this record was fetched from Scryfall. */
  fetchedAt: string;
}

/** A deck entry once its name is resolved (or not) against Scryfall. */
export interface ResolvedEntry {
  /** The name as typed in the decklist. */
  inputName: string;
  quantity: number;
  isCommander: boolean;
  /** Undefined when the name could not be resolved: the card is "unverified". */
  card?: Card;
  /** Fuzzy-match suggestions for unresolved names. */
  suggestions?: string[];
}

export interface Deck {
  entries: ResolvedEntry[];
}

export const isVerified = (e: ResolvedEntry): e is ResolvedEntry & { card: Card } =>
  e.card !== undefined;
