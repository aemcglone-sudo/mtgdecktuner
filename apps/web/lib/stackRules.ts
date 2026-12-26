import type { TableCard, TableState } from "./table";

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

/**
 * Identical tokens shown as one card with a count: the same name, and the same in everything you can see (tapped,
 * attacking or blocking, summoning sick, counters, damage, power and toughness, keywords, nothing attached).
 */
export function groupTokens(cards: TableCard[], attached?: Map<number, TableCard[]>): Array<{ c: TableCard; ids: number[] }> {
  const out: Array<{ c: TableCard; ids: number[] }> = [];
  const byKey = new Map<string, { c: TableCard; ids: number[] }>();
  for (const c of cards) {
    if (!c.token || attached?.get(c.id)?.length) {
      out.push({ c, ids: [c.id] });
      continue;
    }
    const key = JSON.stringify([c.name, !!c.tapped, !!c.sick, c.attacking ? (c.attackingPlayer ?? -1) : null, c.blocking ?? [], c.power, c.toughness, c.damage ?? 0, c.counters ?? {}, c.keywords ?? [], c.controller]);
    const g = byKey.get(key);
    if (g) g.ids.push(c.id);
    else {
      const fresh = { c, ids: [c.id] };
      byKey.set(key, fresh);
      out.push(fresh);
    }
  }
  return out;
}
