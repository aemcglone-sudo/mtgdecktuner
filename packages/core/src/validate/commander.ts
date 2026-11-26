import type { Card } from "../types";
import { parseTypeLine } from "../rules/predicate";

const frontTypes = (c: Card) => parseTypeLine(c.faces[0]?.typeLine ?? c.typeLine);

export function canBeCommander(c: Card): boolean {
  const t = frontTypes(c);
  if (t.supertypes.has("legendary") && t.types.has("creature")) return true;
  return /can be your commander/i.test(c.oracleText);
}

export const isBackground = (c: Card) => frontTypes(c).subtypes.has("background") && frontTypes(c).types.has("enchantment");

const hasKeyword = (c: Card, k: string) => c.keywords.some((x) => x.toLowerCase() === k.toLowerCase());

/** Returns undefined if the pair is allowed, otherwise a reason. */
export function pairingProblem(a: Card, b: Card): string | undefined {
  const text = (c: Card) => c.oracleText;
  // Partner with <Name>
  const pw = (c: Card) => /Partner with ([^\n(]+?)(?:\s*\(|\n|$)/.exec(text(c))?.[1]?.trim();
  const pwa = pw(a);
  const pwb = pw(b);
  if (pwa || pwb) {
    return pwa === b.name && pwb === a.name ? undefined : `"Partner with" requires the named pair: ${a.name} names ${pwa ?? "nothing"}, ${b.name} names ${pwb ?? "nothing"}.`;
  }
  // Partner—<Group> variants (e.g. "Partner—Survivors"): both must share the same group.
  const group = (c: Card) => /Partner\s*[—-]\s*([^\n(]+?)(?:\s*\(|\n|$)/.exec(text(c))?.[1]?.trim();
  const ga = group(a);
  const gb = group(b);
  if (ga || gb) return ga && ga === gb ? undefined : `Both commanders need the same "Partner—${ga ?? gb}" ability.`;
  // Plain Partner
  const plain = (c: Card) => hasKeyword(c, "Partner") && /(^|\n)Partner(\s*\(|$|\n)/.test(text(c));
  if (plain(a) && plain(b)) return undefined;
  if (hasKeyword(a, "Friends forever") && hasKeyword(b, "Friends forever")) return undefined;
  // Choose a Background
  const cab = (c: Card) => /Choose a Background/i.test(text(c));
  if ((cab(a) && isBackground(b)) || (cab(b) && isBackground(a))) return undefined;
  // Doctor's companion + a Time Lord Doctor
  const companion = (c: Card) => /Doctor's companion/i.test(text(c));
  const doctor = (c: Card) => {
    const t = frontTypes(c);
    return t.subtypes.has("time") && t.subtypes.has("doctor") && t.types.has("creature");
  };
  if ((companion(a) && doctor(b)) || (companion(b) && doctor(a))) return undefined;
  return `${a.name} and ${b.name} cannot be paired (no matching Partner, Friends forever, Background or Doctor's companion ability).`;
}
