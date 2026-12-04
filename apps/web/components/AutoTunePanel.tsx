"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import type { AutoTune } from "@/lib/autotune";
import type { LedgerEntry } from "@/lib/ledger";
import { fetchJson } from "./fetchJson";
import { VersionChart } from "./VersionChart";
import { panel } from "./ui";

const pct = (x: number) => `${Math.round(x * 100)}%`;
const PHASE: Record<AutoTune["phase"], string> = {
  setup: "Waiting to start",
  baseline: "Measuring the starting point",
  trying: "Choosing the next change",
  measuring: "Testing a change",
  confirming: "Confirming on fresh opponents",
  reached: "Target reached",
  plateau: "Stopped: no further improvement",
};

/**
 * Auto-tuning for one deck: the switch and target, what it's doing, win rate on the test suite
 * after each kept change, every round (kept or undone, with the numbers), and the swap history.
 */
export function AutoTunePanel({ deckId, onChanged }: { deckId: string; onChanged?: () => void }) {
  const [t, setT] = useState<AutoTune | null>(null);
  const [history, setHistory] = useState<LedgerEntry[]>([]);
  const [loaded, setLoaded] = useState(false);
  const load = useCallback(
    () =>
      fetchJson<{ tune: AutoTune | null; history: LedgerEntry[] }>(`/api/decks/${deckId}/autotune`)
        .then((r) => {
          setT((prev) => {
            if (prev && r.tune && prev.rounds.length !== r.tune.rounds.length) onChanged?.();
            return r.tune;
          });
          setHistory(r.history);
          setLoaded(true);
        })
        .catch(() => setLoaded(true)),
    [deckId, onChanged],
  );
  useEffect(() => {
    void load();
    const i = setInterval(() => void load(), 6000);
    return () => clearInterval(i);
  }, [load]);
  const put = async (body: object) => {
    const r = await fetchJson<{ tune: AutoTune; history: LedgerEntry[] }>(`/api/decks/${deckId}/autotune`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    setT(r.tune);
    setHistory(r.history);
  };
  if (!loaded) return null;

  const on = !!t?.enabled;
  const kept = (t?.rounds ?? []).filter((r) => r.kept);
  const start = t?.rounds[0]?.before;
  const dots =
    start === undefined
      ? []
      : [
          { label: "start", value: start, low: start, high: start, tip: [`${pct(start)} on the test suite`] },
          ...kept.map((r) => ({
            label: `r${r.round}`,
            value: r.after,
            low: r.after,
            high: r.after,
            tip: [`${pct(r.before)} → ${pct(r.after)}`, ...r.swaps.map((s) => `−${s.cut} +${s.add}`)],
          })),
        ];
  return (
    <section className={`${panel} space-y-3 p-4`}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="font-display text-lg font-bold">Let the app tune this deck</h2>
          <p className="max-w-3xl text-sm text-[var(--muted)]">
            The app plays a fixed test suite of 40 games against varied decks, tries 2–3 swaps, plays the same games again, and keeps the swaps only if they
            measurably helped. Otherwise it puts the cards back. It repeats until the deck reaches the target, confirmed against fresh opponents. It never
            repeats a swap that failed or brings back a card it cut. Runs overnight with automatic testing, or with{" "}
            <Link href="/sims#autotest" className="text-[var(--accent)] hover:underline">Run now</Link>.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <label className="text-sm">
            Target win rate{" "}
            <select value={Math.round((t?.target ?? 0.4) * 100)} onChange={(e) => void put({ target: Number(e.target.value) / 100 })} className="rounded border border-[var(--line)] bg-[var(--panel)] px-1 py-0.5">
              {[...new Set([30, 35, 40, 45, 50, Math.round((t?.target ?? 0.4) * 100)])].sort((a, b) => a - b).map((n) => <option key={n} value={n}>{n}%</option>)}
            </select>
          </label>
          <label className="inline-flex cursor-pointer items-center gap-2 text-sm">
            <span
              role="switch"
              aria-checked={on}
              tabIndex={0}
              onClick={() => void put({ enabled: !on })}
              onKeyDown={(e) => (e.key === " " || e.key === "Enter") && (e.preventDefault(), void put({ enabled: !on }))}
              className={`relative inline-block h-5 w-9 rounded-full transition-colors ${on ? "bg-[var(--accent)]" : "bg-[var(--line)]"}`}
            >
              <span className={`absolute top-0.5 h-4 w-4 rounded-full bg-[var(--panel)] shadow transition-all ${on ? "left-[18px]" : "left-0.5"}`} />
            </span>
            <span className="font-medium">{on ? "On" : "Off"}</span>
          </label>
        </div>
      </div>
      <p className="text-xs text-[var(--muted)]">A fair share at a 4-player table is 25%; against decks at your power, 35–40% is strong.</p>

      {t && (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span className="rounded-full bg-[var(--accent-soft)] px-2 py-0.5 text-xs font-semibold">{t.enabled ? PHASE[t.phase] : "Off"}</span>
          <span>{t.message}</span>
          {(t.phase === "reached" || t.phase === "plateau") && t.enabled && (
            <button type="button" onClick={() => void put({ resume: true })} className="text-[var(--accent)] hover:underline">Keep tuning</button>
          )}
        </div>
      )}

      {dots.length > 1 && (
        <VersionChart title="Win rate on the test suite" subtitle="The same 40 games each time: the starting point, then after each kept change." dots={dots} format={pct} reference={{ value: t!.target, label: `target ${pct(t!.target)}` }} floor={0} ceiling={1} height={200} />
      )}

      {t && t.rounds.length > 0 && (
        <div>
          <h3 className="mb-1 font-semibold">Rounds</h3>
          <ol className="space-y-1.5 text-sm">
            {[...t.rounds].reverse().map((r) => (
              <li key={r.round} className="rounded-md border border-[var(--line)] px-3 py-2">
                <div className="flex flex-wrap items-baseline gap-x-2">
                  <span className="font-medium">Round {r.round}</span>
                  <span className="font-semibold" style={{ color: r.kept ? "var(--ok)" : "var(--muted)" }}>{r.kept ? "✓ kept" : "↺ undone"}</span>
                  <span className="tabular-nums text-[var(--muted)]">{pct(r.before)} → {pct(r.after)} on {r.games} games</span>
                </div>
                <div>
                  {r.swaps.map((s) => (
                    <span key={s.cut + s.add} className="mr-3">
                      <span className="text-[var(--bad)]">−</span> {s.cut} <span className="text-[var(--ok)]">+</span> {s.add}
                      {s.fixes && <span className="text-xs text-[var(--muted)]"> (for: {s.fixes})</span>}
                    </span>
                  ))}
                </div>
                <div className="text-xs text-[var(--muted)]">{r.note}</div>
              </li>
            ))}
          </ol>
        </div>
      )}

      {history.length > 0 && (
        <details>
          <summary className="cursor-pointer text-sm font-medium">Swap history ({history.length}): what tuning remembers</summary>
          <p className="mt-1 text-xs text-[var(--muted)]">Tuning, by you or the app, won&apos;t bring back a card that was cut and stayed out, cut one that was added and kept, or repeat a swap that failed.</p>
          <ul className="mt-1 space-y-0.5 text-xs">
            {[...history].reverse().map((h, i) => (
              <li key={i}>
                <span className="tabular-nums text-[var(--muted)]">{new Date(h.at).toLocaleDateString()}</span> {h.source === "auto" ? `auto-tune${h.round ? ` r${h.round}` : ""}` : "you"}: −{h.cut} +{h.add} ·{" "}
                <span style={{ color: h.outcome === "kept" || h.outcome === "accepted" ? "var(--ok)" : "var(--muted)" }}>{h.outcome}</span>
                {h.note ? ` · ${h.note}` : ""}
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}
