"use client";

import { useCallback, useEffect, useState } from "react";
import type { Comparison, DeckVersion } from "@/lib/versions";
import { StatusPill, panel } from "./ui";
import { fetchJson } from "./fetchJson";
import { CardName, CardPreviewProvider } from "./CardPreview";

/** Save, compare and restore versions of a deck. */
export function VersionsPanel({ deckId, deckVersion, onRestored }: { deckId: string; deckVersion: string; onRestored: () => void }) {
  const [versions, setVersions] = useState<DeckVersion[]>([]);
  const [label, setLabel] = useState("");
  const [a, setA] = useState<string>("");
  const [b, setB] = useState<string>("current");
  const [cmp, setCmp] = useState<Comparison | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const j = await fetchJson<{ versions: DeckVersion[] }>(`/api/decks/${deckId}/versions`);
      setVersions(j.versions);
      setA((cur) => cur || (j.versions.length ? String(j.versions[j.versions.length - 1]!.id) : ""));
    } catch (e) {
      setError((e as Error).message);
    }
  }, [deckId]);
  useEffect(() => {
    void refresh();
  }, [refresh, deckVersion]);

  const save = async () => {
    setBusy("save");
    setError(null);
    try {
      await fetchJson(`/api/decks/${deckId}/versions`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ label }) });
      setLabel("");
      await refresh();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  };
  const runCompare = async (va = a, vb = b) => {
    if (!va) return;
    setBusy("compare");
    setError(null);
    try {
      const j = await fetchJson<{ comparison: Comparison }>(`/api/decks/${deckId}/versions/compare?a=${va}&b=${vb}`);
      setCmp(j.comparison);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  };
  const restore = async (v: DeckVersion) => {
    if (!window.confirm(`Restore v${v.number} (“${v.label}”)? Your current list is saved as a new version first.`)) return;
    setBusy(`restore-${v.id}`);
    setError(null);
    try {
      await fetchJson(`/api/decks/${deckId}/versions/restore`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ versionId: v.id }) });
      setCmp(null);
      await refresh();
      onRestored();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  };
  const opt = (v: DeckVersion) => `v${v.number} · ${v.label}`;

  return (
    <section className={`${panel} p-4 space-y-4`}>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="font-semibold">Versions</h2>
          <p className="text-sm text-[var(--muted)]">Save snapshots of the list, compare any two, or go back to one.</p>
        </div>
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <input
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            placeholder="Label, e.g. after Claude tuning"
            className="w-64 rounded border border-[var(--line)] bg-[var(--panel)] px-2 py-1 text-sm"
          />
          <button disabled={busy === "save"} className="rounded bg-[var(--accent)] px-3 py-1 text-sm text-[var(--on-accent)] disabled:opacity-50">
            {busy === "save" ? "Saving…" : "Save version"}
          </button>
        </form>
      </div>

      {versions.length ? (
        <ul className="divide-y divide-[var(--line)] text-sm">
          {versions.map((v) => (
            <li key={v.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-1.5">
              <span className="font-medium tabular-nums">v{v.number}</span>
              <span>{v.label}</span>
              <span className="text-xs text-[var(--muted)]">{new Date(v.createdAt).toLocaleString()}</span>
              <span className="ml-auto flex gap-3 text-xs">
                <button
                  className="text-[var(--accent)] hover:underline"
                  onClick={() => {
                    setA(String(v.id));
                    setB("current");
                    void runCompare(String(v.id), "current");
                  }}
                >
                  Compare with current
                </button>
                <button disabled={busy === `restore-${v.id}`} className="text-[var(--muted)] hover:underline disabled:opacity-50" onClick={() => void restore(v)}>
                  {busy === `restore-${v.id}` ? "Restoring…" : "Restore"}
                </button>
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-[var(--muted)]">No versions yet. Save one before you start tuning, so you can compare later.</p>
      )}

      {versions.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          Compare
          <select value={a} onChange={(e) => setA(e.target.value)} className="rounded border border-[var(--line)] bg-[var(--panel)] px-1 py-0.5">
            {versions.map((v) => (
              <option key={v.id} value={v.id}>{opt(v)}</option>
            ))}
            <option value="current">Current</option>
          </select>
          with
          <select value={b} onChange={(e) => setB(e.target.value)} className="rounded border border-[var(--line)] bg-[var(--panel)] px-1 py-0.5">
            <option value="current">Current</option>
            {versions.map((v) => (
              <option key={v.id} value={v.id}>{opt(v)}</option>
            ))}
          </select>
          <button disabled={busy === "compare"} onClick={() => void runCompare()} className="rounded border border-[var(--line)] px-3 py-0.5 disabled:opacity-50">
            {busy === "compare" ? "Comparing…" : "Compare"}
          </button>
        </div>
      )}
      {error && <p className="text-sm text-[var(--bad)]">{error}</p>}

      {cmp && (
        <CardPreviewProvider extra={Object.entries(cmp.images ?? {}).map(([name, images]) => ({ name, images }))}>
          <ComparisonView c={cmp} />
        </CardPreviewProvider>
      )}
    </section>
  );
}

function ComparisonView({ c }: { c: Comparison }) {
  const changed = c.checks.filter((x) => x.a?.value !== x.b?.value || x.a?.status !== x.b?.status);
  const same = c.checks.length - changed.length;
  return (
    <div className="space-y-3 rounded bg-[var(--bg)] p-3">
      <p className="text-sm">
        <span className="font-medium">{c.a.label}</span> → <span className="font-medium">{c.b.label}</span>
        <span className="text-[var(--muted)]"> · {c.diff.removed.reduce((s, x) => s + x.qty, 0)} out, {c.diff.added.reduce((s, x) => s + x.qty, 0)} in</span>
      </p>
      {(c.diff.commanders.before.join() !== c.diff.commanders.after.join()) && (
        <p className="text-sm">Commander: {c.diff.commanders.before.join(" + ") || "—"} → {c.diff.commanders.after.join(" + ") || "—"}</p>
      )}
      <div className="grid gap-3 sm:grid-cols-2 text-sm">
        <div>
          <div className="font-medium mb-1" style={{ color: "var(--bad)" }}>Out</div>
          {c.diff.removed.length ? (
            <ul>{c.diff.removed.map((x) => <li key={x.name}>− {x.qty > 1 ? `${x.qty}× ` : ""}<CardName name={x.name} /></li>)}</ul>
          ) : <p className="text-[var(--muted)]">Nothing</p>}
        </div>
        <div>
          <div className="font-medium mb-1" style={{ color: "var(--ok)" }}>In</div>
          {c.diff.added.length ? (
            <ul>{c.diff.added.map((x) => <li key={x.name}>+ {x.qty > 1 ? `${x.qty}× ` : ""}<CardName name={x.name} /></li>)}</ul>
          ) : <p className="text-[var(--muted)]">Nothing</p>}
        </div>
      </div>
      <table className="w-full text-sm tabular-nums">
        <thead className="text-left text-[var(--muted)]">
          <tr className="border-b border-[var(--line)]">
            <th className="py-1">Check</th>
            <th className="py-1">{c.a.label}</th>
            <th className="py-1">{c.b.label}</th>
            <th className="py-1">Target</th>
          </tr>
        </thead>
        <tbody>
          {changed.map((x) => (
            <tr key={x.id} className="border-b border-[var(--line)] last:border-0">
              <td className="py-1">{x.label}</td>
              <td className="py-1">{x.a ? <span className="inline-flex items-center gap-2">{x.a.value} <StatusPill status={x.a.status} direction={x.a.direction} range={x.a.range} /></span> : "—"}</td>
              <td className="py-1">{x.b ? <span className="inline-flex items-center gap-2">{x.b.value} <StatusPill status={x.b.status} direction={x.b.direction} range={x.b.range} /></span> : "—"}</td>
              <td className="py-1 text-[var(--muted)]">{x.target}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="text-xs text-[var(--muted)]">{changed.length ? `${same} other check(s) unchanged.` : "No check changed."}</p>
    </div>
  );
}
