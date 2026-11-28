"use client";

import { useEffect, useState } from "react";
import { DEFAULT_NEVER_CUT, type ProtectRule, userTypeRule } from "@commander-tuner/core";
import { CardName } from "./CardPreview";

/** What Claude must respect when tuning: your plan, protection rules, and the Keep list. */
export function TuningSettings({
  plan,
  onSavePlan,
  rules,
  protectCounts,
  onRulesChange,
  keep,
  onKeep,
}: {
  plan: string;
  onSavePlan: (plan: string) => void;
  rules: ProtectRule[];
  protectCounts: Record<string, number>;
  onRulesChange: (rules: ProtectRule[]) => void;
  /** This deck's Keep list (without the default staples). */
  keep: string[];
  onKeep: (name: string, keep: boolean) => void;
}) {
  const [draft, setDraft] = useState(plan);
  useEffect(() => setDraft(plan), [plan]);
  const [newType, setNewType] = useState("");
  const countFor = (id: string) => protectCounts[id] ?? 0;

  return (
    <div className="grid gap-4 md:grid-cols-2 rounded bg-[var(--bg)] p-3">
      <div>
        <label className="text-sm font-semibold">Deck plan</label>
        <p className="text-xs text-[var(--muted)] mb-1">How the deck wins and what matters. Claude must follow this and never cut cards that carry it out.</p>
        <textarea
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          rows={5}
          placeholder="e.g. Get Shrines onto the battlefield; they draw cards, add mana, make creatures, drain opponents and make them discard. Blink Hei Bai to find more Shrines. Big hands matter (Reliquary Tower)."
          className="w-full rounded border border-[var(--line)] bg-[var(--panel)] p-2 text-sm"
        />
        <button
          disabled={draft === plan}
          onClick={() => onSavePlan(draft)}
          className="mt-1 rounded bg-[var(--accent)] px-3 py-1 text-sm text-[var(--on-accent)] disabled:opacity-40"
        >
          {draft === plan ? "Plan saved" : "Save plan"}
        </button>
      </div>

      <div className="space-y-3">
        <div>
          <div className="text-sm font-semibold">Protected from cuts</div>
          <ul className="mt-1 space-y-1 text-sm">
            {rules.map((r) => (
              <li key={r.id} className="flex items-start gap-2">
                <input
                  type="checkbox"
                  className="mt-1"
                  checked={r.enabled}
                  onChange={() => onRulesChange(rules.map((x) => (x.id === r.id ? { ...x, enabled: !x.enabled } : x)))}
                />
                <span className="min-w-0">
                  <span title={r.why}>{r.label}</span>
                  <span className="text-[var(--muted)] tabular-nums"> · {countFor(r.id)} card{countFor(r.id) === 1 ? "" : "s"}</span>
                  <span className="block text-xs text-[var(--muted)]">{r.why}</span>
                </span>
                {r.source === "user" && (
                  <button className="ml-auto text-xs text-[var(--muted)] hover:underline" onClick={() => onRulesChange(rules.filter((x) => x.id !== r.id))}>
                    remove
                  </button>
                )}
              </li>
            ))}
          </ul>
          <form
            className="mt-2 flex gap-2 text-sm"
            onSubmit={(e) => {
              e.preventDefault();
              if (!newType.trim()) return;
              const rule = userTypeRule(newType);
              if (!rules.some((r) => r.id === rule.id)) onRulesChange([...rules, rule]);
              setNewType("");
            }}
          >
            <input
              value={newType}
              onChange={(e) => setNewType(e.target.value)}
              placeholder="Protect a card type, e.g. Shrine"
              className="min-w-0 flex-1 rounded border border-[var(--line)] bg-[var(--panel)] px-2 py-1"
            />
            <button className="rounded border border-[var(--line)] px-2">Add</button>
          </form>
        </div>
        <div>
          <div className="text-sm font-semibold">Keep list</div>
          <div className="mt-1 flex flex-wrap gap-1 text-xs">
            {DEFAULT_NEVER_CUT.map((n) => (
              <span key={n} className="rounded border border-[var(--line)] px-2 py-0.5 text-[var(--muted)]" title="Default staple">
                {n}
              </span>
            ))}
            {keep.map((n) => (
              <span key={n} className="rounded border border-[var(--line)] px-2 py-0.5">
                <CardName name={n} />{" "}
                <button aria-label={`Remove ${n} from Keep list`} className="text-[var(--muted)] hover:text-[var(--bad)]" onClick={() => onKeep(n, false)}>
                  ×
                </button>
              </span>
            ))}
          </div>
          <p className="mt-1 text-xs text-[var(--muted)]">Add cards with “keep” in Cards by role, or “Never cut” on a suggestion.</p>
        </div>
      </div>
    </div>
  );
}
