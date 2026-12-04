"use client";

import { useCallback, useEffect, useState } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import type { SeriesReport } from "@/lib/series";
import { fetchJson } from "@/components/fetchJson";
import { WhyItWon } from "@/components/WhyItWon";
import { SampleNote } from "@/components/Findings";
import { ProgressBar } from "@/components/ProgressBar";
import { panel } from "@/components/ui";

const pct = (x: number) => `${Math.round(x * 100)}%`;
const short = (n: string) => n.replace(/ \([^)]*\)$/, "");

/**
 * "Who beat you": one bar per opponent deck, its wins at tables with you. A single series (one hue,
 * no legend), bars ≤ 24px thick with rounded ends on a shared baseline, the count at the tip, a
 * tooltip-free label row (every value is printed), and a table view.
 */
function WhoBeatYou({ rows }: { rows: SeriesReport["byOpponent"] }) {
  const [table, setTable] = useState(false);
  const max = Math.max(1, ...rows.map((r) => r.games));
  return (
    <figure>
      <figcaption className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
        <span>
          <span className="font-semibold">Who beat you</span>
          <span className="block text-xs text-[var(--muted)]">Each opponent: how many of the games it played with you it won. The gray track is the games it played.</span>
        </span>
        <button type="button" onClick={() => setTable(!table)} className="text-xs text-[var(--accent)] hover:underline">
          {table ? "Show chart" : "Show table"}
        </button>
      </figcaption>
      {table ? (
        <table className="w-full text-sm tabular-nums">
          <thead className="text-left text-xs text-[var(--muted)]">
            <tr className="border-b border-[var(--line)]">
              <th className="py-1 font-medium">Opponent</th>
              <th className="py-1 font-medium">Games together</th>
              <th className="py-1 font-medium">It won</th>
              <th className="py-1 font-medium">You won</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.deckId} className="border-b border-[var(--line)] last:border-0">
                <td className="py-1">{short(r.name)}</td>
                <td className="py-1">{r.games}</td>
                <td className="py-1">{r.theirWins}</td>
                <td className="py-1">{r.yourWins}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <ul className="space-y-2">
          {rows.map((r) => (
            <li key={r.deckId} className="grid grid-cols-[minmax(8rem,16rem)_1fr] items-center gap-3 text-sm">
              <span className="truncate" title={r.name}>{short(r.name)}</span>
              <span className="flex items-center gap-2">
                <span className="relative h-4 flex-none rounded-r bg-[var(--panel-2)]" style={{ width: `${(r.games / max) * 70}%` }}>
                  {r.theirWins > 0 && (
                    <span className="absolute inset-y-0 left-0 rounded-r-[4px] bg-[var(--accent)]" style={{ width: `${(r.theirWins / r.games) * 100}%` }} />
                  )}
                </span>
                <span className="whitespace-nowrap tabular-nums text-[var(--muted)]">
                  <span className="font-medium text-[var(--ink)]">{r.theirWins}</span> of {r.games}
                </span>
              </span>
            </li>
          ))}
        </ul>
      )}
    </figure>
  );
}

/** One store night: overall result, who beat you, why you won and lost, and every table. */
export default function SeriesPage() {
  const { seriesId } = useParams<{ seriesId: string }>();
  const [r, setR] = useState<SeriesReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => fetchJson<SeriesReport>(`/api/series/${seriesId}`).then(setR).catch((e: Error) => setError(e.message)), [seriesId]);
  useEffect(() => {
    void load();
  }, [load]);
  const running = r?.series.status === "running";
  useEffect(() => {
    if (!running) return;
    const t = setInterval(() => void load(), 4000);
    return () => clearInterval(t);
  }, [running, load]);

  if (!r) return <p className="text-sm text-[var(--muted)]">{error ?? "Loading…"}</p>;
  const s = r.series;
  const done = r.tables.filter((t) => t.status !== "running" && t.status !== "waiting").length;
  const lastRun = [...s.runs].reverse().find((id) => r.tables.some((t) => t.runId === id && t.games > 0));
  return (
    <div className="space-y-5">
      <Link href="/sims" className="text-sm text-[var(--muted)] hover:underline">← All simulations</Link>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold">Store night #{s.id}</h1>
          <p className="text-sm text-[var(--muted)]">
            <Link href={`/decks/${s.deckId}`} className="hover:underline">{r.deckName}</Link> · a new table every {s.perTable} games · {s.tables.length} tables ·
            started {new Date(s.startedAt).toLocaleString()}
          </p>
        </div>
        {running && (
          <button type="button" onClick={() => void fetchJson(`/api/series/${s.id}/cancel`, { method: "POST" }).then(load)} className="rounded border border-[var(--line)] px-3 py-1 text-sm">
            Stop
          </button>
        )}
      </div>
      {running && <ProgressBar pct={(r.played / s.games) * 100} stage={`${r.played} of ${s.games} games · ${done} of ${s.tables.length} tables done`} />}
      {s.error && <p className="text-sm text-[var(--warn)]">{s.error}</p>}

      <section className={`${panel} p-4 space-y-4`}>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="font-display text-2xl font-bold">
              Won {r.wins} of {r.played} <span className="text-[var(--muted)]">({pct(r.rate)})</span>
            </p>
            <p className="text-sm text-[var(--muted)]">
              Against {r.byOpponent.length} different decks. A fair share is 25%; the true rate likely lies between {pct(r.low)} and {pct(r.high)}.
            </p>
          </div>
          {lastRun && (
            <Link href={`/decks/${s.deckId}?sim=${lastRun}#tuning`} className="shrink-0 rounded-md bg-[var(--accent)] px-3 py-1.5 text-sm font-medium text-[var(--on-accent)]">
              Get swaps from these games →
            </Link>
          )}
        </div>
        <SampleNote games={r.played} />
        {r.byOpponent.length > 0 && <WhoBeatYou rows={r.byOpponent} />}
      </section>

      {r.why.length > 0 && (
        <section className={`${panel} p-4`}>
          <WhyItWon why={r.why} name={(seat, g) => g.names[seat] ?? `seat ${seat}`} watchHref={(g) => `/sims/${g.runId}?game=${g.runGame}`} />
        </section>
      )}

      <section className={`${panel} p-4`}>
        <h2 className="mb-2 font-semibold">Tables</h2>
        <ol className="space-y-1.5 text-sm">
          {r.tables.map((t) => (
            <li key={t.table} className="flex flex-wrap items-baseline gap-x-3">
              <span className="w-16 font-medium">Table {t.table}</span>
              <span className="min-w-0 flex-1 text-[var(--muted)]">{t.opponents.map(short).join(" · ")}</span>
              <span className="tabular-nums">
                {t.status === "waiting"
                  ? "waiting"
                  : t.status === "running"
                    ? !t.live || t.live.game === 0
                      ? "starting Forge…"
                      : `playing game ${t.games + 1} of ${s.perTable}`
                    : `won ${t.wins} of ${t.games}`}
              </span>
              {t.runId && <Link href={`/sims/${t.runId}`} className="text-xs text-[var(--accent)] hover:underline">report</Link>}
            </li>
          ))}
        </ol>
      </section>
    </div>
  );
}
