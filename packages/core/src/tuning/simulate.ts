import type { Card, ResolvedEntry } from "../types";
import type { BracketPreset } from "../brackets/presets";
import { type AuditReport, type DeckSettings, auditDeck } from "../audit/audit";
import type { Role } from "../audit/roles";
import { applySwapsToEntries } from "./swaps";

/**
 * Re-run the audit with one swap applied and report checks that pass now but would fail after it,
 * e.g. "Lands 36 → 35 (target 36–38)". Uses the roles the audit already assigned, plus the added
 * card's candidate roles, so no new lookups are needed.
 */
export function newFailuresAfterSwap(
  audit: AuditReport,
  entries: ResolvedEntry[],
  preset: BracketPreset,
  swap: { cut: string; add: Card; addRoles: Role[] },
  settings?: DeckSettings,
): string[] {
  const overrides: Record<string, Role[]> = {};
  for (const c of audit.cards) overrides[c.name] = c.classification.roles;
  overrides[swap.add.name] = swap.addRoles;
  const gcNames = audit.metrics.gameChangers!.cards.map((c) => c.name);
  if (swap.add.gameChanger) gcNames.push(swap.add.name);

  const after = auditDeck({
    entries: applySwapsToEntries(entries, [{ cut: swap.cut, add: swap.add }]),
    preset,
    overrides,
    gameChangerNames: gcNames,
    settings,
  });
  const before = new Map(audit.checks.map((c) => [c.id, c]));
  const problems: string[] = [];
  for (const c of after.checks) {
    const b = before.get(c.id);
    if (!b || b.status === "fail" || c.status !== "fail") continue;
    problems.push(`Would make ${c.label} fail (${b.value} → ${c.value}, target ${c.target})`);
  }
  return problems;
}
