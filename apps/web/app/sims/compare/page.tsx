"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import type { CompareView } from "@/lib/simCompare";
import { CardName, CardPreviewProvider } from "@/components/CardPreview";
import { fetchJson } from "@/components/fetchJson";
import { panel } from "@/components/ui";

const TONE = {
  better: "var(--ok)",
  worse: "var(--bad)",
  "leaning-better": "var(--ok)",
  "leaning-worse": "var(--warn)",
  "cant-tell": "var(--muted)",
} as const;
const TITLE = { better: "Better", worse: "Worse", "leaning-better": "Probably better", "leaning-worse": "Possibly worse", "cant-tell": "Can't tell yet" } as const;
const pct = (x: number) => `${Math.round(x * 100)}%`;
const resultText = (r: { result: string; round?: number }) => (r.result === "won" ? "won" : r.result === "draw" ? "draw" : `out in round ${r.round ?? "?"}`);

export default function ComparePage() {
  const [v, setV] = useState<CompareView | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    fetchJson<CompareView>(`/api/sims/compare?${q.toString()}`)
      .then(setV)
      .catch((e: Error) => setError(e.message));
  }, []);
  const extra = useMemo(() => Object.entries(v?.images ?? {}).map(([name, images]) => ({ name, images })), [v?.images]);
  if (error) return <p className="text-[var(--bad)]">{error}</p>;
  if (!v) return <p className="text-sm text-[var(--muted)]">Comparing…</p>;
  const c = v.comparison;

  return (
    <CardPreviewProvider extra={extra}>
      <div className="space-y-5">
        <div>
          <Link href={`/sims/${v.after.id}`} className="text-sm text-[var(--muted)] hover:underline">← Simulation #{v.after.id}</Link>
          <h1 className="text-lg font-semibold">
            {v.deckName}: run #{v.before.id} → run #{v.after.id}
          </h1>
          <p className="text-sm text-[var(--muted)]">
            Before: {new Date(v.before.startedAt).toLocaleString()} · After: {new Date(v.after.startedAt).toLocaleString()} · vs {v.after.opponents.join(", ")}
          </p>
        </div>

        <section className={`${panel} p-4 space-y-2 border-l-4`} style={{ borderLeftColor: TONE[c.verdict] }}>
          <h2 className="text-lg font-semibold" style={{ color: TONE[c.verdict] }}>{TITLE[c.verdict]}</h2>
          <p className="text-sm">{c.verdictText.replace(/^(Better|Worse|Probably better, not proven|Possibly worse, not proven|Can't tell yet)\.\s*/, "")}</p>
          <p className="text-xs text-[var(--muted)]">
            {c.paired
              ? `Both runs used the same seed and opponents, so game N of each started from the same shuffles; each pair is compared directly (${c.test}). Games cut off by the time limit can still differ by timing.`
              : `Games couldn't be paired because ${c.unpairedReason}, so win rates are compared instead (${c.test}). Pairing is much more sensitive: use “Repeat this run” for before/after tests.`}
          </p>
        </section>

        <section className={`${panel} p-4 space-y-2`}>
          <h2 className="font-semibold">What changed in the deck</h2>
          {c.deckChanges.removed.length || c.deckChanges.added.length ? (
            <div className="grid gap-4 sm:grid-cols-2 text-sm">
              <div>
                <h3 className="text-xs font-semibold uppercase tracking-wide text-[var(--bad)]">Out ({c.deckChanges.removed.length})</h3>
                <ul>{c.deckChanges.removed.map((n, i) => <li key={n + i}><CardName name={n} /></li>)}</ul>
              </div>
              <div>
                <h3 className="text-xs font-semibold uppercase tracking-wide text-[var(--ok)]">In ({c.deckChanges.added.length})</h3>
                <ul>{c.deckChanges.added.map((n, i) => <li key={n + i}><CardName name={n} /></li>)}</ul>
              </div>
            </div>
          ) : (
            <p className="text-sm text-[var(--muted)]">Same list in both runs, so any difference is luck or the time limit. Useful as a check on how noisy results are.</p>
          )}
        </section>

        <section className={`${panel} p-4 space-y-2`}>
          <h2 className="font-semibold">Numbers</h2>
          <table className="w-full text-sm tabular-nums">
            <thead className="text-left text-[var(--muted)]">
              <tr className="border-b border-[var(--line)]">
                <th className="py-1">Measure</th>
                <th className="py-1 text-right">Before</th>
                <th className="py-1 text-right">After</th>
                <th className="py-1 pl-4">Change</th>
              </tr>
            </thead>
            <tbody>
              <tr className="border-b border-[var(--line)]">
                <td className="py-1">Wins</td>
                <td className="py-1 text-right">{c.before.wins} of {c.before.games} ({pct(c.before.low)}–{pct(c.before.high)})</td>
                <td className="py-1 text-right">{c.after.wins} of {c.after.games} ({pct(c.after.low)}–{pct(c.after.high)})</td>
                <td className="py-1 pl-4 text-[var(--muted)]">range = likely true win rate</td>
              </tr>
              {c.metrics.slice(1).map((m) => (
                <tr key={m.label} className="border-b border-[var(--line)] last:border-0">
                  <td className="py-1">{m.label}</td>
                  <td className="py-1 text-right">{m.before ?? "–"}{m.unit ?? ""}</td>
                  <td className="py-1 text-right">{m.after ?? "–"}{m.unit ?? ""}</td>
                  <td className="py-1 pl-4" style={{ color: m.change === "better" ? "var(--ok)" : m.change === "worse" ? "var(--bad)" : "var(--muted)" }}>
                    {m.change === "same" ? "about the same" : m.change}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="text-xs text-[var(--muted)]">These are averages over few games; only the verdict above accounts for luck.</p>
        </section>

        <section className={`${panel} p-4 space-y-2`}>
          <h2 className="font-semibold">Problems the games showed</h2>
          <ul className="text-sm space-y-0.5">
            {c.findings.fixed.map((t) => <li key={`f${t}`}><span className="font-medium text-[var(--ok)]">Gone:</span> {t}</li>)}
            {c.findings.appeared.map((t) => <li key={`a${t}`}><span className="font-medium text-[var(--bad)]">New:</span> {t}</li>)}
            {c.findings.remaining.map((t) => <li key={`r${t}`}><span className="font-medium text-[var(--warn)]">Still there:</span> {t}</li>)}
            {!c.findings.fixed.length && !c.findings.appeared.length && !c.findings.remaining.length && <li className="text-[var(--muted)]">No moderate or strong problems in either run.</li>}
          </ul>
        </section>

        {c.pairs && (
          <section className={`${panel} p-4 space-y-2`}>
            <h2 className="font-semibold">Game by game</h2>
            <table className="w-full text-sm tabular-nums">
              <thead className="text-left text-[var(--muted)]">
                <tr className="border-b border-[var(--line)]">
                  <th className="py-1">Game</th>
                  <th className="py-1">Before</th>
                  <th className="py-1">After</th>
                  <th className="py-1">Change</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {c.pairs.rows.map((r) => (
                  <tr key={r.game} className="border-b border-[var(--line)] last:border-0">
                    <td className="py-1">{r.game}</td>
                    <td className="py-1">{resultText(r.before)}</td>
                    <td className="py-1">{resultText(r.after)}</td>
                    <td className="py-1" style={{ color: r.change === "better" ? "var(--ok)" : r.change === "worse" ? "var(--bad)" : "var(--muted)" }}>{r.change}</td>
                    <td className="py-1 text-right text-xs space-x-3">
                      <Link className="text-[var(--accent)] hover:underline" href={`/sims/${v.before.id}?game=${r.game}`}>before</Link>
                      <Link className="text-[var(--accent)] hover:underline" href={`/sims/${v.after.id}?game=${r.game}`}>after</Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="text-xs text-[var(--muted)]">Better = won instead of lost, or lasted longer. Open both versions of a game to see where they split.</p>
          </section>
        )}
      </div>
    </CardPreviewProvider>
  );
}
