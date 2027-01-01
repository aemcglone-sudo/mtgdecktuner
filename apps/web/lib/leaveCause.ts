/**
 * Why a card left the battlefield, from the lines just before Forge's bare "X was put into Graveyard from Battlefield."
 * Forge logs the event but not its cause, so this reads the clues around it, in order of certainty:
 * a spell or ability that targeted it, damage dealt to it, its own ability (fetch lands, Uro), a player leaving the
 * game, or a spell cast just before (board wipes, blink effects). Lines are Forge's raw log, oldest first.
 */

const LEAVE = /^(.+?) was put into (Graveyard|Exile|Hand|Library) from Battlefield\.?$/;
const ZONE_WORD: Record<string, string> = { Graveyard: "died", Exile: "was exiled", Hand: "returned to its owner's hand", Library: "went into its owner's library" };

const possessive = (who: string) => (who === "You" ? "your" : `${who}'s`);

/** "You cast Swords to Plowshares targeting [Birds of Paradise]" → {who: "You", verb: "cast", source: "Swords to Plowshares", targets}. */
function action(line: string): { who: string; verb: string; source: string; targets: string } | undefined {
  const m = /^(.+?) (cast|triggered|activated) (.+?)(?: targeting \[(.*)\])?$/.exec(line);
  return m ? { who: m[1]!, verb: m[2]!, source: m[3]!, targets: m[4] ?? "" } : undefined;
}

const BASIC = /^(Snow-Covered )?(Plains|Island|Swamp|Mountain|Forest|Wastes)$/;

/** `permanents`: names of cards on the battlefield now; a spell among them was a permanent, not a board wipe. */
export function leaveCause(lines: string[], i: number, permanents?: Set<string>): string | undefined {
  const m = LEAVE.exec(lines[i] ?? "");
  if (!m) return undefined;
  const name = m[1]!;
  const zone = m[2]!;
  const before = lines.slice(Math.max(0, i - 20), i).reverse();
  const near = before.slice(0, 8);

  // 1. A spell or ability that targeted it.
  for (const l of near) {
    const a = action(l);
    // Card names hold commas ("Adeline, Resplendent Cathar"), so match the name inside the target list.
    if (a?.targets && a.targets.includes(name)) {
      if (a.source === name) return `its own ability (${a.source}).`;
      return `${possessive(a.who)} ${a.source} ${a.verb === "cast" ? "targeted it" : "ability targeted it"}.`;
    }
  }

  // 2. Damage dealt to it (combat or not), until the last time it left or a new turn's worth of lines.
  if (zone === "Graveyard") {
    const hits: string[] = [];
    let total = 0;
    let combat = false;
    for (const l of before.slice(0, 14)) {
      if (LEAVE.test(l) && LEAVE.exec(l)![1] === name) break;
      const d = /^(.+?) deals (\d+) (combat )?damage to (.+?)\.?$/.exec(l);
      if (d && d[4] === name) {
        total += Number(d[2]);
        if (d[3]) combat = true;
        if (!hits.includes(d[1]!)) hits.push(d[1]!);
      }
    }
    hits.reverse();
    if (total) return `${total} damage${combat ? " in combat" : ""} from ${hits.slice(0, 3).join(", ")}${hits.length > 3 ? " and more" : ""}.`;
  }

  // 3. Its own ability: a land or card its controller just used (fetch lands), or its own trigger (Uro).
  for (const l of near) {
    if (!BASIC.test(name) && new RegExp(`^(.+?) played ${escape(name)}$`).test(l) && zone === "Graveyard") return `sacrificed for its own ability.`;
    const a = action(l);
    if (a && a.source === name && a.verb !== "cast") return `its own ability (sacrificed or exiled itself).`;
  }

  // 4. Its controller just lost the game: their cards leave with them.
  const lost = near.find((l) => / lost the game/.test(l));
  if (lost) return `${lost.split(" lost the game")[0]} lost the game, and a player's cards leave with them.`;

  // 5. A spell cast just before that didn't target (board wipes, mass blink).
  const spell = before.slice(0, 5).map(action).find((a) => a && a.verb === "cast" && !permanents?.has(a.source));
  if (spell) return `probably ${possessive(spell.who)} ${spell.source} (it didn't target, so it may affect many cards).`;

  return zone === "Graveyard" ? "not in Forge's log: usually 0 toughness (−1/−1 effects), 0 loyalty, a sacrifice or a legend rule." : "not in Forge's log.";
}

/** Forge's leave line with its cause: "Adeline died. Why: Yuriko's Feed the Swarm targeted it." */
export function explainLeave(lines: string[], i: number, permanents?: Set<string>): string {
  const line = lines[i] ?? "";
  const m = LEAVE.exec(line);
  if (!m) return line;
  const why = leaveCause(lines, i, permanents);
  return `${m[1]} ${ZONE_WORD[m[2]!]}. Why: ${why}`;
}

function escape(s: string) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
