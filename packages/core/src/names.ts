/**
 * Name normalization used everywhere a typed name is compared with a Scryfall name.
 * Lowercases, folds accents, unifies quotes/dashes and the split-card separator.
 */
export function normalizeName(name: string): string {
  return name
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[‘’ʼ]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[–—]/g, "-")
    .replace(/\s*\/\/?\s*/g, " // ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

/**
 * All names a card can be referenced by: the full name first, then each face name.
 * A face name must never shadow another card's full name ("Rampant Growth" vs
 * "Studious First-Year // Rampant Growth"); caches use `isFullNameKey` to rank them.
 */
export function nameKeys(card: { name: string; faces: { name: string }[] }): string[] {
  const keys = new Set<string>([normalizeName(card.name)]);
  for (const f of card.faces) keys.add(normalizeName(f.name));
  return [...keys];
}

/** True when `key` is the card's full name (not just one of its faces). */
export const isFullNameKey = (card: { name: string }, key: string) => normalizeName(card.name) === key;
