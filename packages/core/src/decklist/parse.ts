export interface ParsedLine {
  quantity: number;
  name: string;
  /** 1-based line number in the source text. */
  line: number;
  section: Section;
  /** True if the line itself carried a commander marker (e.g. `[Commander]`, `*CMDR*`). */
  commanderTag: boolean;
}

export type Section = "commander" | "main" | "sideboard" | "maybeboard" | "companion";

export interface ParsedDecklist {
  /** Mainboard + commander lines. Sideboard/maybeboard are kept separately and never counted. */
  cards: ParsedLine[];
  ignored: ParsedLine[];
  /** Names detected as commander(s), in order. Empty when nothing could be detected. */
  commanders: string[];
  /** How the commander was detected, for display. */
  commanderSource: "section" | "tag" | "block" | "first-line" | "none";
  errors: Array<{ line: number; text: string; message: string }>;
}

const HEADER_RE = /^\s*(?:\/\/\s*)?(commanders?|command zone|deck|main(?:board| deck)?|sideboard|maybeboard|considering|companion|tokens?)\s*:?\s*(?:\(\d+\))?\s*$/i;
const LINE_RE = /^\s*(\d+)\s*x?\s+(.+?)\s*$/i;

function headerSection(h: string): Section | "skip" {
  const s = h.toLowerCase();
  if (s.startsWith("command")) return "commander";
  if (s.startsWith("side")) return "sideboard";
  if (s.startsWith("maybe") || s.startsWith("consider")) return "maybeboard";
  if (s.startsWith("companion")) return "companion";
  if (s.startsWith("token")) return "skip";
  return "main";
}

/**
 * Strip export decorations so only the card name remains:
 *  "Sol Ring (CMM) 400 *F*"  -> "Sol Ring"
 *  "Sol Ring [Commander{top}]" -> "Sol Ring" (and flags commander)
 *  "Sol Ring #ramp ^Have^"     -> "Sol Ring"
 */
function cleanName(raw: string): { name: string; commanderTag: boolean } {
  let s = raw;
  let commanderTag = false;
  if (/\*cmdr\*/i.test(s) || /\[\s*commander\b[^\]]*\]/i.test(s)) commanderTag = true;
  s = s.replace(/\[[^\]]*\]/g, " "); // Archidekt categories
  s = s.replace(/\^[^^]*\^/g, " "); // Archidekt color tags
  s = s.replace(/\*[A-Za-z]+\*/g, " "); // *F*, *E*, *CMDR*
  s = s.replace(/\s#\S+/g, " "); // Moxfield-style #tags
  s = s.replace(/\s\([A-Za-z0-9]{2,6}\)(?:\s+[A-Za-z0-9★†-]+)?\s*$/u, " "); // (SET) 123
  s = s.replace(/\s+/g, " ").trim();
  return { name: s, commanderTag };
}

/**
 * Parse a pasted decklist. Accepts `1 Name` and `1x Name`, section headers
 * (Commander/Deck/Sideboard/...), Moxfield/Archidekt decorations, and a
 * blank-line-separated commander block (one or two cards, first or last).
 */
export function parseDecklist(text: string): ParsedDecklist {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const blocks: ParsedLine[][] = [[]];
  const errors: ParsedDecklist["errors"] = [];
  let section: Section | "skip" = "main";
  let sawHeader = false;

  lines.forEach((rawLine, i) => {
    const lineNo = i + 1;
    const text = rawLine.trim();
    if (!text) {
      if (blocks[blocks.length - 1]!.length) blocks.push([]);
      return;
    }
    const h = HEADER_RE.exec(text);
    if (h) {
      section = headerSection(h[1]!);
      sawHeader = true;
      if (blocks[blocks.length - 1]!.length) blocks.push([]);
      return;
    }
    if (text.startsWith("//") || text.startsWith("#")) return; // comment
    if (section === "skip") return;
    let qty = 1;
    let rest = text;
    const m = LINE_RE.exec(text);
    if (m) {
      qty = Number(m[1]);
      rest = m[2]!;
    } else if (/^\d/.test(text)) {
      errors.push({ line: lineNo, text, message: "Could not read quantity and card name" });
      return;
    }
    const { name, commanderTag } = cleanName(rest);
    if (!name) {
      errors.push({ line: lineNo, text, message: "Missing card name" });
      return;
    }
    if (qty < 1) {
      errors.push({ line: lineNo, text, message: "Quantity must be at least 1" });
      return;
    }
    blocks[blocks.length - 1]!.push({ quantity: qty, name, line: lineNo, section, commanderTag });
  });

  const all = blocks.flat();
  let commanderSource: ParsedDecklist["commanderSource"] = "none";
  let commanderLines: ParsedLine[] = all.filter((l) => l.section === "commander");
  if (commanderLines.length) commanderSource = "section";
  else if ((commanderLines = all.filter((l) => l.commanderTag)).length) commanderSource = "tag";
  else if (!sawHeader) {
    // Blank-line-separated commander block: a block of 1-2 single copies at the start or end.
    const nonEmpty = blocks.filter((b) => b.length);
    const isCmdBlock = (b: ParsedLine[] | undefined) =>
      !!b && b.length <= 2 && b.every((l) => l.quantity === 1);
    if (nonEmpty.length >= 2) {
      const first = nonEmpty[0];
      const last = nonEmpty[nonEmpty.length - 1];
      const firstOk = isCmdBlock(first);
      const lastOk = isCmdBlock(last);
      // Prefer the start (our own export format); fall back to the end (MTGO-style).
      const pick = firstOk ? first : lastOk ? last : undefined;
      if (pick) {
        commanderLines = pick;
        commanderSource = "block";
      }
    }
  }
  for (const l of commanderLines) l.section = "commander";

  const counted = all.filter((l) => l.section === "commander" || l.section === "main");
  const ignored = all.filter((l) => !(l.section === "commander" || l.section === "main"));
  return {
    cards: counted,
    ignored,
    commanders: commanderLines.map((l) => l.name),
    commanderSource,
    errors,
  };
}

/** Fallback used when the user asks to "use the first line as the commander". */
export function withFirstLineCommander(p: ParsedDecklist): ParsedDecklist {
  const first = p.cards[0];
  if (!first || p.commanders.length) return p;
  first.section = "commander";
  return { ...p, commanders: [first.name], commanderSource: "first-line" };
}

/** Override detection with an explicit choice from the UI. */
export function withCommanders(p: ParsedDecklist, names: string[]): ParsedDecklist {
  // Match double-faced commanders by either the full name or the front face ("Kefka, Court Mage").
  const front = (n: string) => n.split(" // ")[0]!.trim().toLowerCase();
  const wanted = new Set(names.flatMap((n) => [n.toLowerCase(), front(n)]));
  const cards = p.cards.map((l) => ({
    ...l,
    section: (wanted.has(l.name.toLowerCase()) || wanted.has(front(l.name)) ? "commander" : "main") as Section,
  }));
  return { ...p, cards, commanders: names, commanderSource: "section" };
}
