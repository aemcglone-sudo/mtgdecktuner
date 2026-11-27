import type { ResolvedEntry } from "../types";

/**
 * Forge (open-source MTG engine, card-forge/forge) integration: deck export to its .dck format and
 * parsing of its `sim` mode output. The engine itself runs as a separate program on your computer.
 */

/** Forge names double-faced/adventure cards by their front face, and split cards by "A // B". */
export function forgeCardName(card: { name: string; layout: string; faces: { name: string }[] }): string {
  if (["split", "aftermath"].includes(card.layout)) return card.name;
  return card.faces[0]?.name ?? card.name.split(" // ")[0]!;
}

/** Forge deck file text with [Commander] and [Main] sections. */
export function toForgeDck(name: string, entries: ResolvedEntry[]): string {
  const line = (e: ResolvedEntry) => `${e.quantity} ${e.card ? forgeCardName(e.card) : e.inputName}`;
  const clean = name.replace(/[\r\n]/g, " ").trim() || "Deck";
  return [
    "[metadata]",
    `Name=${clean}`,
    "[Commander]",
    ...entries.filter((e) => e.isCommander).map(line),
    "[Main]",
    ...entries.filter((e) => !e.isCommander).map(line),
    "",
  ].join("\n");
}

export interface ForgeGameResult {
  game: number;
  /** Last turn number reached (Forge counts every player's turn), if the log showed it. */
  turns?: number;
  /** Players eliminated this game, in order, with Forge's reason (e.g. "life total reached 0"). */
  losses: Array<{ seat: number; reason: string }>;
  /** 1-based seat of the winner (the order decks were passed), or null for a draw/timeout. */
  winnerSeat: number | null;
  ms: number;
  /** True when Forge stopped the game at its time limit (counted as a draw). */
  timedOut: boolean;
}

export interface ForgeRunSummary {
  games: ForgeGameResult[];
  /** Wins per seat (index 0 = seat 1). */
  wins: number[];
  draws: number;
  timeouts: number;
  /** Problems Forge reported (decks it could not load, errors). */
  errors: string[];
}

/**
 * Parse Forge `sim` output. Result lines look like:
 *   Game Result: Game 3 ended in 41250 ms. Ai(2)-My Deck has won!
 *   Game Result: Game 4 ended in a Draw! Took 300004 ms.
 * "Stopping slow match as draw" just before a draw marks a timeout.
 */
export function parseForgeOutput(text: string, seats: number): ForgeRunSummary {
  const games: ForgeGameResult[] = [];
  const errors: string[] = [];
  let pendingTimeout = false;
  let lastTurn: number | undefined;
  let losses: Array<{ seat: number; reason: string }> = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (/^Stopping slow match as draw/.test(line)) pendingTimeout = true;
    const turn = /^(?:Turn: Turn|Game Outcome: Turn) (\d+)\b/.exec(line);
    if (turn) lastTurn = Math.max(lastTurn ?? 0, Number(turn[1]));
    const lost = /^Game Outcome: Ai\((\d+)\)-.* has lost (?:because (?:of )?)?(.+)$/.exec(line);
    if (lost && !losses.some((l) => l.seat === Number(lost[1]))) losses.push({ seat: Number(lost[1]), reason: lost[2]! });
    if (/Could not load deck|match cannot start|Exception|Unknown AI profile/i.test(line) && !/^\s*at /.test(raw)) errors.push(line);
    const won = /^Game Result: Game (\d+) ended in (\d+) ms\. Ai\((\d+)\)-.* has won!/.exec(line);
    if (won) {
      games.push({ game: Number(won[1]), ms: Number(won[2]), winnerSeat: Number(won[3]), timedOut: false, turns: lastTurn, losses });
      pendingTimeout = false;
      lastTurn = undefined;
      losses = [];
      continue;
    }
    const draw = /^Game Result: Game (\d+) ended in a Draw! Took (\d+) ms\./.exec(line);
    if (draw) {
      games.push({ game: Number(draw[1]), ms: Number(draw[2]), winnerSeat: null, timedOut: pendingTimeout, turns: lastTurn, losses });
      pendingTimeout = false;
      lastTurn = undefined;
      losses = [];
    }
  }
  const wins = Array.from({ length: seats }, (_, i) => games.filter((g) => g.winnerSeat === i + 1).length);
  return {
    games,
    wins,
    draws: games.filter((g) => g.winnerSeat === null).length,
    timeouts: games.filter((g) => g.timedOut).length,
    errors: [...new Set(errors)].slice(0, 20),
  };
}

/** Wilson 95% interval for a win rate, so small samples are shown honestly. */
export function winRateInterval(wins: number, games: number): { rate: number; low: number; high: number } {
  if (!games) return { rate: 0, low: 0, high: 0 };
  const z = 1.96;
  const p = wins / games;
  const denom = 1 + (z * z) / games;
  const center = (p + (z * z) / (2 * games)) / denom;
  const half = (z * Math.sqrt((p * (1 - p)) / games + (z * z) / (4 * games * games))) / denom;
  return { rate: p, low: Math.max(0, center - half), high: Math.min(1, center + half) };
}
