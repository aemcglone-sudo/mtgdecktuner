"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import type { Series, SeriesReport } from "@/lib/series";
import { fetchJson } from "./fetchJson";
import { ProgressBar } from "./ProgressBar";
import { readNdjson } from "./ndjson";

interface PoolInfo {
  skipped: number;
  pending: number;
  total: number;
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
  const [checking, setChecking] = useState(true);
  const [filling, setFilling] = useState<{ pct: number; stage: string } | null>(null);
  const loadPool = useCallback(async () => {
    setChecking(true);
    try {
      setPool(await fetchJson<PoolInfo>(`/api/decks/${deckId}/random-table`));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setChecking(false);
    }
  }, [deckId]);
  // Opponents not measured yet are measured in the background: ask again until they're all done.
  useEffect(() => {
    if (!pool?.pending) return;
    const t = setTimeout(() => void loadPool(), 3000);
    return () => clearTimeout(t);
  }, [pool, loadPool]);
  /** Import popular decks at this deck's bracket into the opponent pool (the Gauntlet). */
  const fill = async () => {
    setFilling({ pct: 0, stage: "Starting" });
    setError(null);
    try {
      const res = await fetch(`/api/decks/${deckId}/random-table/fill`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ count: 12 }) });
      const out = await readNdjson<{ added: string[] }>(res, setFilling);
      if (out.error) throw new Error(out.error);
      await loadPool();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setFilling(null);
    }
  };

  const load = useCallback(() => fetchJson<{ series: Series[] }>(`/api/decks/${deckId}/series`).then((r) => setList(r.series)).catch(() => {}), [deckId]);
  useEffect(() => {
    void loadPool();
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
      {checking && !pool && <p className="text-sm text-[var(--muted)]">Checking which opponents are near your deck&apos;s power…</p>}
      {pool && pool.pending > 0 && (
        <div className="space-y-1">
          <ProgressBar
            pct={((pool.total - pool.pending) / Math.max(1, pool.total)) * 100}
            stage={`Measuring opponents' power: ${pool.total - pool.pending} of ${pool.total} done (only the first time; it's saved)`}
          />
          {available >= 3 && <p className="text-xs text-[var(--muted)]">You can start now with the {available} found so far, or wait for the rest.</p>}
        </div>
      )}
      {pool && available >= 3 && (
        <p className="text-xs text-[var(--muted)]">
          Your deck measures as <span className="font-medium text-[var(--ink)]">{bracketName(pool.mine)}</span>. {available} opponents near that power
          {available < 9 ? <span className="text-[var(--warn)]">: few enough that decks will repeat often.</span> : "."}{" "}
          <button type="button" onClick={() => void fill()} disabled={!!filling} className="text-[var(--accent)] hover:underline disabled:opacity-50">
            Add 12 more
          </button>
        </p>
      )}
      {pool && available < 3 && !pool.pending && !filling && (
        <div className="rounded-md border-l-4 border-[var(--warn)] bg-[var(--panel-2)] px-3 py-2 text-sm">
          <p>
            <span className="font-semibold">No opponents to draw from yet.</span> The app picks from your Gauntlet decks that are near your deck&apos;s power (
            {bracketName(pool.mine)}), and {available === 0 ? "there are none" : `there ${available === 1 ? "is only 1" : `are only ${available}`}`}
            {pool.skipped ? ` (${pool.skipped} other Gauntlet deck${pool.skipped === 1 ? " is" : "s are"} too far in power or ${pool.skipped === 1 ? "has" : "have"} unverified cards)` : ""}.
          </p>
          <button type="button" onClick={() => void fill()} className="mt-2 rounded bg-[var(--accent)] px-3 py-1 font-medium text-[var(--on-accent)]">
            Fill the pool: add 12 popular decks at {bracketName(pool.mine)}
          </button>
          <span className="ml-2 text-xs text-[var(--muted)]">Takes a few minutes; then press Play.</span>
        </div>
      )}
      {filling && (
        <div className="space-y-1">
          <ProgressBar pct={filling.pct} stage={filling.stage} />
          <p className="text-xs text-[var(--muted)]">Importing decks from EDHREC and checking their cards on Scryfall.</p>
        </div>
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
        <button type="button" onClick={() => void start()} disabled={busy || !!running || available < 3 || !!filling}
          title={running ? "A store night is already running" : available < 3 ? "Fill the opponent pool first (above)" : undefined}
          className="rounded bg-[var(--accent)] px-3 py-1 text-[var(--on-accent)] disabled:opacity-50">
          {busy ? "Dealing tables…" : checking && !pool ? "Checking opponents…" : available < 3 ? (pool?.pending ? "Measuring opponents…" : `Play ${games} games (needs opponents)`) : `Play ${games} games against ${Math.min(available, tables * 3)} different decks`}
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
          {s.status === "running" && <RunningNight id={s.id} />}
        </div>
      ))}
    </div>
  );
}

const clockOf = (sec: number) => `${Math.floor(sec / 60)}:${String(Math.max(0, sec) % 60).padStart(2, "0")}`;

/** Live view of a running store night: games played, and what the tables are doing right now. */
function RunningNight({ id }: { id: number }) {
  const [r, setR] = useState<SeriesReport | null>(null);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    let live = true;
    const load = () => fetchJson<SeriesReport>(`/api/series/${id}`).then((x) => live && setR(x)).catch(() => {});
    void load();
    const t = setInterval(() => {
      void load();
      setNow(Date.now());
    }, 4000);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, [id]);
  if (!r) return null;
  const playing = r.tables.filter((t) => t.status === "running");
  const done = r.tables.filter((t) => t.status !== "running" && t.status !== "waiting").length;
  return (
    <div className="space-y-1">
      <ProgressBar pct={(r.played / Math.max(1, r.series.games)) * 100} stage={`${r.played} of ${r.series.games} games played · ${done} of ${r.tables.length} tables done`} />
      {playing.map((t) => {
        const since = t.live ? Math.round((now - new Date(t.live.startedAt).getTime()) / 1000) : 0;
        return (
          <p key={t.table} className="text-xs text-[var(--muted)]">
            Table {t.table}:{" "}
            {!t.live || t.live.game === 0
              ? `starting Forge and loading its cards · ${clockOf(since)}`
              : `game ${t.games + 1} of ${r.series.perTable} in progress · ${clockOf(since)} (a game is called a draw at ${Math.round(r.series.clock / 60)} min)`}
            {t.runId && (
              <>
                {" · "}
                <Link href={`/sims/${t.runId}`} className="text-[var(--accent)] hover:underline">watch</Link>
              </>
            )}
          </p>
        );
      })}
    </div>
  );
}
