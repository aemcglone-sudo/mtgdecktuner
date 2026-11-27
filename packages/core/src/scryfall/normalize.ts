import type { Card, CardFace, Color, Legality } from "../types";
import { COLORS } from "../types";

/** The subset of the Scryfall card object we read. */
export interface ScryfallCardJson {
  object: "card";
  id: string;
  oracle_id?: string;
  name: string;
  layout: string;
  mana_cost?: string;
  cmc?: number;
  type_line?: string;
  oracle_text?: string;
  colors?: string[];
  color_identity: string[];
  keywords?: string[];
  produced_mana?: string[];
  legalities: Record<string, string>;
  game_changer?: boolean;
  prices?: { usd?: string | null; usd_foil?: string | null; usd_etched?: string | null };
  scryfall_uri: string;
  image_uris?: { normal?: string; small?: string };
  card_faces?: Array<{
    name: string;
    mana_cost?: string;
    type_line?: string;
    oracle_text?: string;
    colors?: string[];
    oracle_id?: string;
    image_uris?: { normal?: string; small?: string };
  }>;
}

const toColors = (xs: string[] | undefined): Color[] =>
  COLORS.filter((c) => (xs ?? []).includes(c));

export function normalizeScryfallCard(j: ScryfallCardJson, fetchedAt = new Date().toISOString()): Card {
  const faces: CardFace[] = (j.card_faces ?? []).map((f) => ({
    name: f.name,
    manaCost: f.mana_cost ?? "",
    typeLine: f.type_line ?? "",
    oracleText: f.oracle_text ?? "",
  }));
  const oracleText =
    j.oracle_text ?? (faces.length ? faces.map((f) => f.oracleText).join("\n//\n") : "");
  const typeLine = j.type_line ?? faces.map((f) => f.typeLine).join(" // ");
  const manaCost = j.mana_cost ?? faces.map((f) => f.manaCost).filter(Boolean).join(" // ");
  const colors = j.colors ?? [...new Set((j.card_faces ?? []).flatMap((f) => f.colors ?? []))];
  return {
    id: j.id,
    oracleId: j.oracle_id ?? j.card_faces?.[0]?.oracle_id ?? j.id,
    name: j.name,
    layout: j.layout,
    manaCost,
    cmc: j.cmc ?? 0,
    typeLine,
    oracleText,
    faces,
    colors: toColors(colors),
    colorIdentity: toColors(j.color_identity),
    keywords: j.keywords ?? [],
    producedMana: j.produced_mana ?? [],
    commanderLegality: (j.legalities["commander"] ?? "not_legal") as Legality,
    gameChanger: j.game_changer === true,
    scryfallUri: j.scryfall_uri,
    imageUri: j.image_uris?.normal ?? j.card_faces?.[0]?.image_uris?.normal,
    faceImageUris: j.image_uris
      ? undefined
      : (j.card_faces ?? []).map((f) => f.image_uris?.normal).filter((u): u is string => !!u),
    priceUsd: priceOf(j.prices),
    fetchedAt,
  };
}

function priceOf(p: ScryfallCardJson["prices"]): number | null {
  for (const v of [p?.usd, p?.usd_foil, p?.usd_etched]) {
    const n = v ? Number(v) : NaN;
    if (Number.isFinite(n)) return n;
  }
  return null;
}
