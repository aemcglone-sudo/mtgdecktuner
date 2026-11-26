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

/** All names a card can be referenced by: the full name and each face name. */
export function nameKeys(card: { name: string; faces: { name: string }[] }): string[] {
  const keys = new Set<string>([normalizeName(card.name)]);
  for (const f of card.faces) keys.add(normalizeName(f.name));
  return [...keys];
}
