/**
 * Forge's own messages, in plain words. Forge sends dialog text as "Title: message" (the title is usually just
 * "Forge"), and its refusals of a block say what is wrong but not what to do about it.
 */

/** Drop Forge's window title ("Forge: …", "Error: …") from a message. */
export function dropTitle(text: string): string {
  return text.replace(/^(Forge|Error|Warning|Message)\s*:\s*/i, "");
}

/** A block Forge refused: the reason, with what to change. Undefined if the text isn't a block refusal. */
export function blockProblem(text: string): string | undefined {
  const t = dropTitle(text).trim();
  let m = t.match(/^(.+?) cannot be blocked with (\d+) creatures? you've assigned/i);
  if (m) {
    const n = Number(m[2]);
    return `${m[1]} can't be blocked by ${n === 1 ? "just one creature" : `${n} creatures`} (menace or a similar rule). Add another blocker to it, or take that creature off it.`;
  }
  m = t.match(/^(.+?) can't block alone\.?$/i);
  if (m) return `${m[1]} can't block alone. Have another creature block too, or take ${m[1]} off its block.`;
  m = t.match(/^(.+?) can't block unless at least two other creatures block\.?$/i);
  if (m) return `${m[1]} can only block if two other creatures block too. Add blockers, or take ${m[1]} off its block.`;
  m = t.match(/^(.+?) can't block unless a creature with greater power also blocks\.?$/i);
  if (m) return `${m[1]} can only block if a creature with more power blocks too. Add one, or take ${m[1]} off its block.`;
  m = t.match(/^No more than (\d+) creatures can block each combat\.?$/i);
  if (m) return `Only ${m[1]} creature${m[1] === "1" ? "" : "s"} can block this combat. Take a blocker off.`;
  m = t.match(/^(.+?) must still block (.+?)\.?$/i);
  if (m) return `${m[1]} has to block ${m[2]}. Assign it there before pressing Block.`;
  m = t.match(/^(.+?) must block an attacker, but has not been assigned to block (the right ones|any)\.?$/i);
  if (m) return m[2]!.toLowerCase() === "any" ? `${m[1]} has to block this combat. Assign it to an attacker before pressing Block.` : `${m[1]} has to block a particular attacker. Move it to the right one.`;
  m = t.match(/^(.+?) must block each combat but was not assigned to block any attacker now\.?$/i);
  if (m) return `${m[1]} has to block every combat. Assign it to an attacker before pressing Block.`;
  return undefined;
}

/** A Forge message ready to show: the title gone and a block refusal explained. */
export function explainForge(text: string): string {
  return blockProblem(text) ?? dropTitle(text);
}
