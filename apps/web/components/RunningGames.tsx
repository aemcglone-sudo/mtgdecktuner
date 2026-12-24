"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";

interface Running {
  id: number;
  mode: "play" | "watch";
  goldfish?: boolean;
  seats: Array<{ seat: number; name: string }>;
  status: string;
  paused: boolean;
  startedAt: string;
  turn?: number;
  watching: number;
}

const ago = (iso: string) => {
  const m = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60000));
  return m < 1 ? "just now" : m < 60 ? `${m} min ago` : `${Math.floor(m / 60)} h ${m % 60} min ago`;
};

const kind = (t: Running) => (t.goldfish ? "Play tester" : t.mode === "play" ? "You vs the robots" : "Robots playing");

/** Games in progress, each with Open and Stop. compact: only shown when something is running (for the Play page). */
export function RunningGames({ compact = false }: { compact?: boolean }) {
  const [games, setGames] = useState<Running[] | null>(null);
  const [stopping, setStopping] = useState<number[]>([]);
  const load = useCallback(
    () =>
      fetch("/api/table")
        .then((r) => r.json())
        .then((j: { tables?: Running[] }) => setGames(j.tables ?? []))
        .catch(() => {}),
    [],
  );
  useEffect(() => {
    void load();
    const t = setInterval(load, 4000);
    return () => clearInterval(t);
  }, [load]);
  const stop = async (ids: number[]) => {
    setStopping((s) => [...s, ...ids]);
    await Promise.all(ids.map((id) => fetch(`/api/table/${id}/control`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "stop" }) }).catch(() => {})));
    await load();
    setStopping((s) => s.filter((x) => !ids.includes(x)));
  };

  if (games === null) return compact ? null : <p className="text-sm text-[var(--muted)]">Loading…</p>;
  if (!games.length) return compact ? null : <p className="rounded-lg border border-[var(--line)] bg-[var(--panel)] p-4 text-sm text-[var(--muted)]">No games are running.</p>;
  return (
    <section className="space-y-2 rounded-lg border border-[var(--line)] bg-[var(--panel)] p-4">
      <div className="flex items-center gap-3">
        <h2 className="font-semibold">Games in progress</h2>
        <span className="text-xs text-[var(--muted)]">Up to 2 at once</span>
        {games.length > 1 && (
          <button onClick={() => void stop(games.map((g) => g.id))} className="ml-auto text-sm text-[var(--bad)] hover:underline">
            Stop all
          </button>
        )}
      </div>
      <ul className="divide-y divide-[var(--line)]">
        {games.map((t) => (
          <li key={t.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-2">
            <div className="min-w-0 flex-1">
              <div className="text-sm font-medium">
                Table #{t.id} · {kind(t)}
                {t.paused && <span className="ml-2 rounded bg-[var(--bg)] px-1.5 text-xs text-[var(--warn)]">paused</span>}
              </div>
              <div className="truncate text-xs text-[var(--muted)]">
                {(t.goldfish ? t.seats.slice(0, 1) : t.seats).map((s) => s.name).join(" · ")}
              </div>
              <div className="text-xs text-[var(--muted)]">
                {t.status === "starting" ? "Starting" : t.turn ? `Turn ${t.turn}` : "Setting up"} · started {ago(t.startedAt)} ·{" "}
                {t.watching ? `open in ${t.watching} tab${t.watching === 1 ? "" : "s"}` : "not open anywhere"}
              </div>
            </div>
            <Link href={`/table/${t.id}`} className="rounded-md border border-[var(--line)] px-3 py-1.5 text-sm hover:border-[var(--accent)]">
              Open
            </Link>
            <button
              disabled={stopping.includes(t.id)}
              onClick={() => void stop([t.id])}
              className="rounded-md border border-[var(--bad)]/60 px-3 py-1.5 text-sm text-[var(--bad)] hover:bg-[var(--bad)]/10 disabled:opacity-50"
            >
              {stopping.includes(t.id) ? "Stopping…" : "Stop"}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
