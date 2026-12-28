/** Game-log helpers shared by the server's game log file and the table page (no Node imports). */

/**
 * The lines of a game-log window that weren't in the previous window: the window slides, so find where the old
 * one's end overlaps the new one's start. Matching by position, not text, keeps a repeated line ("Rocco played Forest").
 */
export function newLines(prev: string[], cur: string[]): string[] {
  for (let k = Math.min(prev.length, cur.length); k > 0; k--) {
    let same = true;
    for (let i = 0; i < k && same; i++) same = prev[prev.length - k + i] === cur[i];
    if (same) return cur.slice(k);
  }
  return cur;
}

/** An attack tax someone paid (Ghostly Prison, Propaganda, Windborn Muse…), from the bridge's game-log line. */
export interface AttackTax {
  who: string;
  paid: string;
  target: string;
  creatures: number;
  sources: string;
}

/** "Teval paid {6} to attack You with 3 creatures (Ghostly Prison)." */
export function parseAttackTax(line: string): AttackTax | undefined {
  const m = /^(.+?) paid (.+?) to attack (.+?) with (\d+) creatures? \((.+)\)\.?$/.exec(line.trim());
  return m ? { who: m[1]!, paid: m[2]!, target: m[3]!, creatures: Number(m[4]), sources: m[5]! } : undefined;
}
