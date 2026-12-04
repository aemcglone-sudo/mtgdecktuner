"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { type ChangeVerdict, METRICS } from "@commander-tuner/core";
import type { VersionTestReport } from "@/lib/abtest";
import type { DeckVersion } from "@/lib/versions";
import { fetchJson } from "./fetchJson";
import { panel } from "./ui";

const pct = (x: number) => `${Math.round(x * 100)}%`;
const num = (x: number, unit: string) => (unit === "%" ? pct(x) : x.toFixed(1));
const TONE: Record<ChangeVerdict, string> = {
  better: "var(--ok)",
  "leaning-better": "var(--ok)",
  "no-clear-change": "var(--muted)",
  "leaning-worse": "var(--bad)",
  worse: "var(--bad)",
  "too-few-games": "var(--muted)",
};
const WORD: Record<ChangeVerdict, string> = {
  better: "better",
  "leaning-better": "probably better",
  "no-clear-change": "no clear difference",
  "leaning-worse": "probably worse",
  worse: "worse",
  "too-few-games": "too few games",
};

/** One finished (or running) test: the verdict, win rates side by side, the other measurements, and the card differences. */
function TestResult({ r, onCancel }: { r: VersionTestReport; onCancel: () => void }) {
  const t = r.test;
  const A = t.a.label;
  const B = t.b.label;
  const running = t.status === "running";
  const bar = (rate: number, low: number, high: number) => (
    <span className="relative block h-2 flex-1 rounded-full bg-[var(--panel-2)]">
      <span className="absolute inset-y-0 rounded-full bg-[var(--accent-soft)]" style={{ left: `${low * 100}%`, width: `${Math.max(0.5, (high - low) * 100)}%` }} />
      <span className="absolute inset-y-0 left-0 rounded-full bg-[var(--accent)]" style={{ width: `${rate * 100}%` }} />
    </span>
  );
  return (
    <li className="space-y-2 rounded-md border border-[var(--line)] p-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div className="flex flex-wrap items-baseline gap-x-2">
          <span className="font-medium">{A} vs {B}</span>
          <span className="text-xs text-[var(--muted)]">
            {new Date(t.startedAt).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })} · {r.played.total} games each
          </span>
        </div>
        <span className="flex gap-3 text-xs">
          {t.a.seriesId && <Link href={`/sims/series/${t.a.seriesId}`} className="text-[var(--accent)] hover:underline">{A}&apos;s games</Link>}
          {t.b.seriesId && <Link href={`/sims/series/${t.b.seriesId}`} className="text-[var(--accent)] hover:underline">{B}&apos;s games</Link>}
          {running && <button type="button" onClick={onCancel} className="text-[var(--muted)] hover:underline">Stop</button>}
        </span>
      </div>

      <p className="text-sm font-semibold" style={{ color: running ? "var(--ink)" : TONE[r.verdict] }}>
        {running && <span aria-hidden className="mr-2 inline-block h-2 w-2 animate-pulse rounded-full bg-[var(--accent)]" />}
        {r.text}
      </p>

      {(r.played.a > 0 || r.played.b > 0) && (
        <div className="space-y-1 text-sm">
          {([["a", A], ["b", B]] as const).map(([k, label]) => {
            const w = r.win[k];
            return (
              <div key={k} className="flex items-center gap-3">
                <span className="w-24 shrink-0 font-medium">{label}</span>
                {bar(w.rate, w.low, w.high)}
                <span className="w-40 shrink-0 text-right tabular-nums">
                  {w.games ? `${pct(w.rate)} · ${w.wins} of ${w.games}` : "waiting"}
                </span>
              </div>
            );
          })}
          <p className="text-xs text-[var(--muted)]">The light band is the range the true win rate is likely in. Both versions faced the same opponents with the same shuffles.</p>
        </div>
      )}

      {!running && r.played.a > 0 && r.played.b > 0 && (
        <details>
          <summary className="cursor-pointer text-sm font-medium">Other measurements</summary>
          <table className="mt-1 w-full text-sm">
            <thead>
              <tr className="text-left text-xs text-[var(--muted)]">
                <th className="py-1 font-normal"></th>
                <th className="py-1 text-right font-normal">{A}</th>
                <th className="py-1 text-right font-normal">{B}</th>
                <th className="py-1 pl-3 font-normal">{B} is…</th>
              </tr>
            </thead>
            <tbody>
              {r.measures.slice(1).map((m) => (
                <tr key={m.metric} className="border-t border-[var(--line)]">
                  <td className="py-1">{METRICS[m.metric].label} <span className="text-xs text-[var(--muted)]">({METRICS[m.metric].goodWhen} is better)</span></td>
                  <td className="py-1 text-right tabular-nums">{num(m.before.mean, METRICS[m.metric].unit)}</td>
                  <td className="py-1 text-right tabular-nums">{num(m.after.mean, METRICS[m.metric].unit)}</td>
                  <td className="py-1 pl-3" style={{ color: TONE[m.verdict] }}>{WORD[m.verdict]}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      )}

      {(r.changes.added.length > 0 || r.changes.removed.length > 0) && (
        <details>
          <summary className="cursor-pointer text-sm font-medium">What&apos;s different ({Math.max(r.changes.added.length, r.changes.removed.length)} card{Math.max(r.changes.added.length, r.changes.removed.length) === 1 ? "" : "s"})</summary>
          <div className="mt-1 grid gap-2 text-sm sm:grid-cols-2">
            <div>
              <div className="text-xs text-[var(--muted)]">Only in {A}</div>
              {r.changes.removed.map((c, i) => <div key={i}><span className="text-[var(--bad)]">−</span> {c}</div>)}
            </div>
            <div>
              <div className="text-xs text-[var(--muted)]">Only in {B}</div>
              {r.changes.added.map((c, i) => <div key={i}><span className="text-[var(--ok)]">+</span> {c}</div>)}
            </div>
          </div>
        </details>
      )}
    </li>
  );
}

/**
 * "Which version is better?": play two versions of this deck on the same games and compare.
 * Your current deck isn't changed; saved versions are played from their snapshots.
 */
export function VersionTestPanel({ deckId, deckVersion }: { deckId: string; deckVersion: string }) {
  const [versions, setVersions] = useState<DeckVersion[]>([]);
  const [tests, setTests] = useState<VersionTestReport[]>([]);
  const [a, setA] = useState("");
  const [b, setB] = useState("current");
  const [tables, setTables] = useState(10);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(
    () =>
      fetchJson<{ tests: VersionTestReport[] }>(`/api/decks/${deckId}/version-tests`)
        .then((j) => setTests(j.tests))
        .catch(() => {}),
    [deckId],
  );
  useEffect(() => {
    fetchJson<{ versions: DeckVersion[] }>(`/api/decks/${deckId}/versions`)
      .then((j) => {
        setVersions(j.versions);
        setA((cur) => cur || (j.versions.length ? String(j.versions[0]!.id) : ""));
      })
      .catch(() => {});
  }, [deckId, deckVersion]);
  const running = tests.some((t) => t.test.status === "running");
  useEffect(() => {
    void load();
    const i = setInterval(() => void load(), running ? 5000 : 30000);
    return () => clearInterval(i);
  }, [load, running]);

  const id = (v: string) => (v === "current" ? "current" : Number(v));
  const start = async () => {
    setBusy(true);
    setError(null);
    try {
      await fetchJson(`/api/decks/${deckId}/version-tests`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ a: id(a), b: id(b), tables }),
      });
      await load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const cancel = async (testId: number) => {
    await fetchJson(`/api/decks/${deckId}/version-tests/${testId}`, { method: "DELETE" }).catch(() => {});
    await load();
  };

  const sel = "rounded border border-[var(--line)] bg-[var(--panel)] px-1 py-0.5";
  const options = [
    <option key="current" value="current">Current list</option>,
    ...versions.map((v) => (
      <option key={v.id} value={String(v.id)}>
        v{v.number}{v.label ? ` · ${v.label}` : ""} ({new Date(v.createdAt).toLocaleDateString()})
      </option>
    )),
  ];
  const games = tables * 4;
  return (
    <section className={`${panel} space-y-3 p-4`}>
      <div>
        <h2 className="font-display text-lg font-bold">Which version is better?</h2>
        <p className="max-w-3xl text-sm text-[var(--muted)]">
          Plays two versions of this deck against the same tables of varied opponents, with the same shuffles, so the only difference is the cards. Use it
          after accepting swaps: if the new list doesn&apos;t win more, restore the old one below. Your deck isn&apos;t changed while it runs.
        </p>
      </div>
      {versions.length === 0 ? (
        <p className="text-sm text-[var(--muted)]">Save a version first (below), or accept swaps on the Tune tab: the list before the swaps is saved automatically.</p>
      ) : (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-sm">
          <label>Version A <select value={a} onChange={(e) => setA(e.target.value)} className={sel}>{options}</select></label>
          <label>Version B <select value={b} onChange={(e) => setB(e.target.value)} className={sel}>{options}</select></label>
          <label>
            Games{" "}
            <select value={tables} onChange={(e) => setTables(Number(e.target.value))} className={sel}>
              <option value={10}>40 each (about an hour)</option>
              <option value={20}>80 each (more certain)</option>
            </select>
          </label>
          <button type="button" disabled={busy || running || !a || a === b} onClick={() => void start()} className="rounded-md bg-[var(--accent)] px-3 py-1.5 font-medium text-[var(--on-accent)] disabled:opacity-50">
            {busy ? "Starting…" : `Play ${games * 2} games`}
          </button>
          {a === b && <span className="text-xs text-[var(--muted)]">Pick two different versions.</span>}
          {running && <span className="text-xs text-[var(--muted)]">One test at a time.</span>}
        </div>
      )}
      {error && <p className="text-sm text-[var(--bad)]">{error}</p>}
      {tests.length > 0 && (
        <ul className="space-y-2">
          {tests.map((r) => <TestResult key={r.test.id} r={r} onCancel={() => void cancel(r.test.id)} />)}
        </ul>
      )}
    </section>
  );
}
