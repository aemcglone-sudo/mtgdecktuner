/**
 * Spotting a robot stuck in a loop: Forge's AI can repeat a combo (infinite mana, bounce and recast)
 * forever without winning. A loop shows as a long run of game-log lines from one player made of a few
 * actions repeated again and again.
 */
export interface LoopFinding {
  /** The looping player's name, as it starts the log lines. */
  player: string;
  /** Cards in the loop, most frequent first. */
  cards: string[];
  /** How many times the most repeated action happened in the window. */
  repeats: number;
}

/** Mana choices ("X picked {U}") are noise between loop steps. */
const NOISE = /\bpicked \{/;

const WINDOW = 40;
const MIN_REPEATS = 8;
const MAX_DISTINCT = 10;

/** The card an action line names: "P cast X", "P activated X", "P triggered X → Y". */
function cardOf(line: string, player: string): string | null {
  const rest = line.slice(player.length).trim();
  const m = /^(?:cast|activated|triggered|played)\s+(.+?)(?:\s+→.*)?(?:\s+targeting.*)?$/.exec(rest);
  return m?.[1] ? m[1].trim() : null;
}

/**
 * Looks at the last lines of the log (oldest first) for one player repeating a handful of actions.
 * `players` are the seat names, so lines can be matched to who did them.
 */
export function detectLoop(log: string[], players: string[]): LoopFinding | null {
  const lines = log.filter((l) => !NOISE.test(l)).slice(-WINDOW);
  if (lines.length < WINDOW) return null;
  const names = [...players].sort((a, b) => b.length - a.length);
  const by = new Map<string, number>();
  for (const l of lines) {
    const who = names.find((n) => l.startsWith(n + " "));
    if (who) by.set(who, (by.get(who) ?? 0) + 1);
  }
  const top = [...by.entries()].sort((a, b) => b[1] - a[1])[0];
  if (!top || top[1] < lines.length * 0.9) return null;
  const player = top[0];
  const counts = new Map<string, number>();
  for (const l of lines) counts.set(l, (counts.get(l) ?? 0) + 1);
  if (counts.size > MAX_DISTINCT) return null;
  const repeats = Math.max(...counts.values());
  if (repeats < MIN_REPEATS) return null;
  const cardCounts = new Map<string, number>();
  for (const l of lines) {
    if (!l.startsWith(player + " ")) continue;
    const c = cardOf(l, player);
    if (c) cardCounts.set(c, (cardCounts.get(c) ?? 0) + 1);
  }
  const cards = [...cardCounts.entries()].sort((a, b) => b[1] - a[1]).map(([c]) => c);
  return { player, cards, repeats };
}
