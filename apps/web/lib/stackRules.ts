import type { TableState } from "./table";

/**
 * The name of the card whose trigger is on top of the stack, when that trigger can't do anything: it only affects
 * "equipped creature" or "enchanted creature" and its source (still on the battlefield) is attached to nothing.
 */
export function idleTrigger(state: Pick<TableState, "stack" | "players">): string | undefined {
  const top = state.stack[0];
  if (!top?.id || !/\b(equipped|enchanted) creature\b/i.test(top.text)) return undefined;
  const source = state.players.flatMap((p) => p.battlefield).find((c) => c.id === top.id);
  // A spell on the stack has no battlefield card: only abilities of permanents count.
  if (!source || source.attachedTo !== undefined) return undefined;
  return source.name;
}
