import data from "./presets.json";

export interface Range {
  min?: number;
  max?: number;
  /** "fail" fails the check when out of range; "warn" only warns. Default "fail". */
  severity?: "fail" | "warn";
  note?: string;
}

export type TargetId = "lands" | "ramp" | "draw" | "interaction" | "wipes" | "avgManaValue" | "lowCurvePlays" | "tutors" | "protection";

export interface BracketPreset {
  id: string;
  bracket: number;
  name: string;
  description: string;
  deckSize: number;
  targets: Partial<Record<TargetId, Range>>;
  /** null = no cap. */
  gameChangers: { max: number | null };
  /**
   * Low-curve decks with extra ramp may run fewer lands:
   * if average MV <= avgManaValueAtMost, lower the land minimum by
   * floor((ramp - ramp.min) / extraRampPerLand), up to maxReduction.
   */
  landAdjustment: { enabled: boolean; maxReduction: number; avgManaValueAtMost: number; extraRampPerLand: number };
  wipes: { flagSymmetricWhenCreaturesAtLeast: number };
  restrictions: {
    massLandDenial: "forbidden" | "flag" | "allowed";
    /** forbidden: no extra-turn cards. noChaining: extra-turn cards are fine, loops/chains are not. */
    extraTurns: "forbidden" | "noChaining" | "allowed";
    /** flag: each two-card combo is listed for the user to accept or cut. */
    twoCardCombos: "forbidden" | "flag" | "allowed";
  };
  preferMultiRole?: boolean;
}

export const BRACKET_PRESETS = data.presets as BracketPreset[];
export const DEFAULT_PRESET_ID = data.defaultPresetId;

export function getPreset(id: string | undefined): BracketPreset {
  return BRACKET_PRESETS.find((p) => p.id === id) ?? BRACKET_PRESETS.find((p) => p.id === DEFAULT_PRESET_ID)!;
}

export function formatRange(r: Range, digits = 0): string {
  const f = (n: number) => n.toFixed(digits);
  if (r.min !== undefined && r.max !== undefined) return `${f(r.min)}–${f(r.max)}`;
  if (r.min !== undefined) return `≥ ${f(r.min)}`;
  if (r.max !== undefined) return `≤ ${f(r.max)}`;
  return "any";
}

export const inRange = (v: number, r: Range) => (r.min === undefined || v >= r.min) && (r.max === undefined || v <= r.max);
