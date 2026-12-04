"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import type { Series } from "@/lib/series";
import { fetchJson } from "./fetchJson";
import { ProgressBar } from "./ProgressBar";

interface PoolInfo {
  mine: number;
  same: number;
  near: number;
}
const bracketName = (b: number) => (b <= 2 ? "Bracket 1–2" : b === 3 ? "Bracket 3" : "Bracket 4+");

/**
 * Store night: a new random table every few games, from the opponent pool near this deck's power,
 * so the deck faces many different decks. Tables play side by side; results come together on one page.
 */
export function StoreNight({ deckId, parallel, onStarted }: { deckId: string; parallel: number; onStarted?: () => void }) {
  const [pool, setPool] = useState<PoolInfo | null>(null);
  const [games, setGames] = useState(60);
  const [perTable, setPerTable] = useState(4);
  const [clock, setClock] = useState(240);
  const [list, setList] = useState<Series[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => fetchJson<{ series: Series[] }>(`/api/decks/${deckId}/series`).then((r) => setList(r.series)).catch(() => {}), [deckId]);
  useEffect(() => {
    fetchJson<PoolInfo>(`/api/decks/${deckId}/random-table`).then(setPool).catch((e: Error) => setError(e.message));
    void load();
  }, [deckId, load]);
  const running = list.find((s) => s.status === "running");
  useEffect(() => {
    if (!running) return;
    const t = setInterval(() => void load(), 4000);
    return () => clearInterval(t);
  }, [running, load]);

  const start = async () => {
    setBusy(true);
    setError(null);
    try {
      await fetchJson(`/api/decks/${deckId}/series`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ games, perTable, clock }) });
      await load();
      onStarted?.();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const available = pool ? (pool.same >= 6 ? pool.same : pool.same + pool.near) : 0;
  const tables = Math.ceil(games / perTable);
  const sel = "rounded border border-[var(--line)] bg-[var(--panel)] px-1 py-0.5";
  return (
    <div className="space-y-3 rounded-lg border border-[var(--line)] p-3">
      <p className="text-sm">
        Just pick how many games. The app chooses the opponents: a <span className="font-medium">new mix of three decks every few games</span>, drawn from
        decks near your deck&apos;s power, going through every one before repeating any. Results come together as a &ldquo;store night&rdquo;.
      </p>
      {pool && (
        <p className="text-xs text-[var(--muted)]">
          Your deck measures as <span className="font-medium text-[var(--ink)]">{bracketName(pool.mine)}</span>. {available} opponent{available === 1 ? "" : "s"} near that power
          {available < 9 ? (
            <span className="text-[var(--warn)]">
              {" "}
              : few enough that tables will repeat decks. Add more with <span className="font-medium">Random table → Fill the pool</span>.
            </span>
          ) : (
            "."
          )}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <label>
          Games{" "}
          <select value={games} onChange={(e) => setGames(Number(e.target.value))} className={sel}>
            {[16, 32, 60, 100].map((n) => <option key={n} value={n}>{n}</option>)}
          </select>
        </label>
        <label title="Each table starts its own copy of Forge, which takes a little while; more games per table is faster overall, fewer gives more variety.">
          New table every{" "}
          <select value={perTable} onChange={(e) => setPerTable(Number(e.target.value))} className={sel}>
            {[2, 4, 8].map((n) => <option key={n} value={n}>{n} games</option>)}
          </select>
        </label>
        <label>
          Time limit per game{" "}
          <select value={clock} onChange={(e) => setClock(Number(e.target.value))} className={sel}>
            {[120, 240, 480].map((n) => <option key={n} value={n}>{n / 60} min</option>)}
          </select>
        </label>
        <button type="button" onClick={() => void start()} disabled={busy || !!running || available < 3} className="rounded bg-[var(--accent)] px-3 py-1 text-[var(--on-accent)] disabled:opacity-50">
          {busy ? "Dealing tables…" : `Play ${games} games against ${Math.min(available, tables * 3)} different decks`}
        </button>
        <span className="text-xs text-[var(--muted)]">{Math.min(parallel, tables)} table{Math.min(parallel, tables) === 1 ? "" : "s"} at a time. You can leave this page.</span>
      </div>
      {error && <p className="text-sm text-[var(--bad)]">{error}</p>}
      {list.slice(0, 3).map((s) => (
        <div key={s.id} className="space-y-1 rounded-md bg-[var(--panel-2)] p-2 text-sm">
          <div className="flex flex-wrap items-baseline gap-x-3">
            <Link href={`/sims/series/${s.id}`} className="font-medium hover:underline">Store night #{s.id}</Link>
            <span className="text-xs text-[var(--muted)]">
              {s.status === "running" ? `table ${Math.min(s.runs.length, s.tables.length)} of ${s.tables.length} started` : `${s.status} · ${s.tables.length} tables of ${s.perTable}`} · {new Date(s.startedAt).toLocaleString()}
            </span>
            <Link href={`/sims/series/${s.id}`} className="ml-auto text-xs text-[var(--accent)] hover:underline">Open the results →</Link>
          </div>
          {s.status === "running" && <ProgressBar pct={(Math.max(0, s.runs.length - 1) / s.tables.length) * 100} stage={`Tables playing: ${s.runs.length} started of ${s.tables.length}`} />}
        </div>
      ))}
    </div>
  );
}
