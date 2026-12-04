"use client";

import { AutoTestPanel } from "@/components/AutoTest";
import { useEffect, useState } from "react";
import Link from "next/link";
import type { SimSeatView } from "@/lib/simReport";
import type { SimRecord } from "@/lib/forge";
import { SimulationPanel } from "@/components/SimulationPanel";
import { fetchJson } from "@/components/fetchJson";
import { panel } from "@/components/ui";

type Row = Omit<SimRecord, "seatInfo"> & { hasLogs: boolean; seatViews: SimSeatView[] };
const COLORS = ["#2563eb", "#dc2626", "#16a34a", "#a855f7"];

export default function SimsPage() {
  const [sims, setSims] = useState<Row[] | null>(null);
  const [decks, setDecks] = useState<Array<{ id: number; name: string; gauntlet?: unknown }>>([]);
  const [deckId, setDeckId] = useState<string>("");

  const load = () => fetchJson<{ sims: Row[] }>("/api/sims").then((j) => setSims(j.sims)).catch(() => setSims([]));
  useEffect(() => {
    void load();
    fetchJson<{ decks: Array<{ id: number; name: string; gauntlet?: unknown }> }>("/api/decks")
      .then((j) => setDecks(j.decks.filter((d) => !d.gauntlet)))
      .catch(() => {});
  }, []);
  const anyRunning = sims?.some((s) => s.status === "running");
  useEffect(() => {
    if (!anyRunning) return;
    const t = setInterval(() => void load(), 5000);
    return () => clearInterval(t);
  }, [anyRunning]);

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-lg font-semibold">Simulations</h1>
        <p className="text-sm text-[var(--muted)] max-w-3xl">
          Four-player Commander games played by Forge&apos;s computer players. Open a run to see what happened in each game, what the
          games say about each deck, and to tune a deck from that evidence.
        </p>
      </div>

      <AutoTestPanel />

      <section className={`${panel} p-4 space-y-3`}>
        <label className="text-sm">
          <span className="font-medium">New run for</span>{" "}
          <select value={deckId} onChange={(e) => setDeckId(e.target.value)} className="rounded border border-[var(--line)] bg-[var(--panel)] px-1 py-0.5">
            <option value="">choose one of your decks…</option>
            {decks.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
          </select>
        </label>
        {deckId && <SimulationPanel key={deckId} deckId={deckId} onStarted={() => void load()} />}
      </section>

      <section className={`${panel} p-4 space-y-2`}>
        <h2 className="font-semibold">Runs</h2>
        {!sims && <p className="text-sm text-[var(--muted)]">Loading…</p>}
        {sims && !sims.length && <p className="text-sm text-[var(--muted)]">No runs yet.</p>}
        {sims && sims.length > 0 && (
          <table className="w-full text-sm tabular-nums">
            <thead className="text-left text-[var(--muted)]">
              <tr className="border-b border-[var(--line)]">
                <th className="py-1">Run</th>
                <th className="py-1">Decks (wins)</th>
                <th className="py-1">Games</th>
                <th className="py-1">Status</th>
              </tr>
            </thead>
            <tbody>
              {sims.map((s) => (
                <tr key={s.id} className="border-b border-[var(--line)] last:border-0 align-top">
                  <td className="py-1.5">
                    <Link className="text-[var(--accent)] hover:underline" href={`/sims/${s.id}`}>#{s.id}</Link>
                    <div className="text-xs text-[var(--muted)]">{new Date(s.startedAt).toLocaleString()}</div>
                    {s.request.series && (
                      <Link href={`/sims/series/${s.request.series.id}`} className="block text-xs text-[var(--accent)] hover:underline">
                        Store night #{s.request.series.id} · table {s.request.series.table}
                      </Link>
                    )}
                    {s.request.benchmark && <div className="text-xs text-[var(--muted)]">benchmark</div>}
                  </td>
                  <td className="py-1.5">
                    <ul>
                      {s.seatViews.map((v) => (
                        <li key={v.seat} className="flex items-center gap-1.5">
                          <span aria-hidden className="inline-block h-2.5 w-2.5 rounded-full" style={{ background: COLORS[(v.seat - 1) % 4] }} />
                          <span className={v.seat === 1 ? "font-medium" : ""}>{v.name}</span>
                          <span className="text-[var(--muted)]">({s.wins[v.seat - 1] ?? 0})</span>
                        </li>
                      ))}
                    </ul>
                  </td>
                  <td className="py-1.5">{s.games.length} of {s.request.games}</td>
                  <td className="py-1.5">
                    {s.status}
                    {!s.hasLogs && <div className="text-xs text-[var(--muted)]">totals only</div>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}
