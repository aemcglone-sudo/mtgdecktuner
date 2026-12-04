"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import type { AutoTestConfig, DeckTestStatus } from "@/lib/autotest";
import { fetchJson } from "./fetchJson";
import { panel } from "./ui";

const fmtTime = (iso: string) => new Date(iso).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

/** A two-part bar: varied games and benchmark games against their targets. */
function TestBars({ s }: { s: DeckTestStatus }) {
  const part = (n: number, of: number, label: string) => (
    <span className="flex min-w-[10rem] flex-1 items-center gap-2 text-xs">
      <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-[var(--panel-2)]">
        <span className="block h-full rounded-full bg-[var(--accent)]" style={{ width: `${Math.min(100, (n / of) * 100)}%` }} />
      </span>
      <span className="whitespace-nowrap tabular-nums text-[var(--muted)]">
        {Math.min(n, of)}/{of} {label}
      </span>
    </span>
  );
  return (
    <span className="flex flex-wrap gap-x-4 gap-y-1">
      {part(s.storeGames, s.storeTarget, "varied games")}
      {part(s.benchmarkGames, s.benchmarkTarget, "benchmark")}
    </span>
  );
}

/** The "Test this deck" switch, with how tested the current version is. */
export function AutoTestToggle({ deckId, detailed = false }: { deckId: string; detailed?: boolean }) {
  const [on, setOn] = useState<boolean | null>(null);
  const [status, setStatus] = useState<DeckTestStatus | null>(null);
  const load = useCallback(
    () =>
      fetchJson<{ enabled: boolean; status: DeckTestStatus | null }>(`/api/decks/${deckId}/autotest`)
        .then((r) => {
          setOn(r.enabled);
          setStatus(r.status);
        })
        .catch(() => {}),
    [deckId],
  );
  useEffect(() => {
    void load();
  }, [load]);
  const toggle = async (v: boolean) => {
    setOn(v);
    const r = await fetchJson<{ enabled: boolean; status: DeckTestStatus | null }>(`/api/decks/${deckId}/autotest`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ enabled: v }),
    });
    setOn(r.enabled);
    setStatus(r.status);
  };
  if (on === null) return null;
  return (
    <div className={detailed ? `${panel} space-y-2 p-3` : ""}>
      <label className="inline-flex cursor-pointer items-center gap-2 text-sm" title="Test this deck's newest version automatically overnight (on power), or with Run now on the Simulations page.">
        <span
          role="switch"
          aria-checked={on}
          tabIndex={0}
          onClick={() => void toggle(!on)}
          onKeyDown={(e) => (e.key === " " || e.key === "Enter") && (e.preventDefault(), void toggle(!on))}
          className={`relative inline-block h-5 w-9 rounded-full transition-colors ${on ? "bg-[var(--accent)]" : "bg-[var(--line)]"}`}
        >
          <span className={`absolute top-0.5 h-4 w-4 rounded-full bg-[var(--panel)] shadow transition-all ${on ? "left-[18px]" : "left-0.5"}`} />
        </span>
        <span className="font-medium">Test this deck</span>
      </label>
      {detailed && on && status && (
        <div className="space-y-1">
          <TestBars s={status} />
          <p className="text-xs text-[var(--muted)]">
            {status.next
              ? "This version still needs testing: it runs during the overnight hours, or right away with Run now on the Simulations page."
              : "This version is fully tested. When you change the deck, the new version is queued."}{" "}
            <Link href="/sims#autotest" className="text-[var(--accent)] hover:underline">Automatic testing settings</Link>
          </p>
        </div>
      )}
      {detailed && !on && (
        <p className="text-xs text-[var(--muted)]">Turn on to test every new version of this deck automatically: 60 varied games plus its benchmark, overnight while your Mac is plugged in.</p>
      )}
    </div>
  );
}

interface AutoTestResponse {
  config: AutoTestConfig;
  status: { active: boolean; reason: string };
  job: { kind: "store" | "benchmark"; id: number; deckId: number } | null;
  decks: DeckTestStatus[];
  log: Array<{ at: string; text: string }>;
  tuning: Array<{ deckId: number; name: string; phase: string; message: string; round: number; target: number; start?: number; now?: number }>;
}

/** Automatic testing: what it's doing, Run now / Stop, the hours, each flagged deck, and the log. */
export function AutoTestPanel() {
  const [d, setD] = useState<AutoTestResponse | null>(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => fetchJson<AutoTestResponse>("/api/autotest").then(setD).catch(() => {}), []);
  useEffect(() => {
    void load();
    const t = setInterval(() => void load(), 5000);
    return () => clearInterval(t);
  }, [load]);
  const post = async (body: object) => {
    setBusy(true);
    try {
      await fetchJson("/api/autotest", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      await load();
    } finally {
      setBusy(false);
    }
  };
  if (!d) return null;
  const c = d.config;
  const sel = "rounded border border-[var(--line)] bg-[var(--panel)] px-1 py-0.5";
  const hours = Array.from({ length: 24 }, (_, h) => `${String(h).padStart(2, "0")}:00`);
  const label = (hhmm: string) => new Date(2000, 0, 1, Number(hhmm.slice(0, 2)), Number(hhmm.slice(3))).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  const pending = d.decks.filter((x) => x.next).length;
  return (
    <section id="autotest" className={`${panel} space-y-3 p-4 scroll-mt-4`}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="font-display text-lg font-bold">Automatic testing</h2>
          <p className="max-w-3xl text-sm text-[var(--muted)]">
            Decks marked <span className="font-medium text-[var(--ink)]">Test this deck</span> get each new version tested without you: {c.storeGames} games against varied
            decks plus {c.benchmarkGames} on its benchmark table, so the Progress tab can say whether a change helped.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button type="button" disabled={busy || (!d.decks.length && !d.tuning.length)} onClick={() => void post({ action: "run-now" })} className="rounded-md bg-[var(--accent)] px-3 py-1.5 text-sm font-medium text-[var(--on-accent)] disabled:opacity-50">
            Run now
          </button>
          {d.status.active && (
            <button type="button" disabled={busy} onClick={() => void post({ action: "stop" })} className="rounded-md border border-[var(--line)] px-3 py-1.5 text-sm">
              Stop
            </button>
          )}
        </div>
      </div>

      <p className="flex items-center gap-2 text-sm">
        <span aria-hidden className={`h-2 w-2 rounded-full ${d.status.active ? "animate-pulse bg-[var(--accent)]" : "bg-[var(--line)]"}`} />
        <span className="font-medium">{d.status.reason}</span>
        {d.job && (
          <Link href={d.job.kind === "store" ? `/sims/series/${d.job.id}` : `/sims/${d.job.id}`} className="text-xs text-[var(--accent)] hover:underline">
            watch
          </Link>
        )}
        {!d.status.active && pending > 0 && <span className="text-xs text-[var(--muted)]">· {pending} deck{pending === 1 ? "" : "s"} waiting</span>}
      </p>

      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
        <label>
          Overnight from{" "}
          <select value={c.start} onChange={(e) => void post({ action: "config", start: e.target.value })} className={sel}>
            {hours.map((h) => <option key={h} value={h}>{label(h)}</option>)}
          </select>
        </label>
        <label>
          until{" "}
          <select value={c.end} onChange={(e) => void post({ action: "config", end: e.target.value })} className={sel}>
            {hours.map((h) => <option key={h} value={h}>{label(h)}</option>)}
          </select>
        </label>
        <label className="flex items-center gap-1">
          <input type="checkbox" checked={c.pluggedInOnly} onChange={(e) => void post({ action: "config", pluggedInOnly: e.target.checked })} /> Only when plugged in
        </label>
        <span className="text-xs text-[var(--muted)]">Keep the Mac awake and the app running overnight. Updates install once testing finishes.</span>
      </div>

      {d.tuning.length > 0 && (
        <ul className="space-y-2">
          {d.tuning.map((x) => (
            <li key={`t${x.deckId}`} className="rounded-md border border-[var(--line)] p-2 text-sm">
              <div className="flex flex-wrap items-baseline gap-x-2">
                <Link href={`/decks/${x.deckId}#tuning`} className="font-medium hover:underline">{x.name}</Link>
                <span className="rounded-full bg-[var(--accent-soft)] px-2 text-xs font-semibold">auto-tuning</span>
                {x.start !== undefined && x.now !== undefined && (
                  <span className="text-xs tabular-nums text-[var(--muted)]">
                    {Math.round(x.start * 100)}% → {Math.round(x.now * 100)}% (target {Math.round(x.target * 100)}%) · round {x.round}
                  </span>
                )}
              </div>
              <p className="text-xs text-[var(--muted)]">{x.message}</p>
            </li>
          ))}
        </ul>
      )}
      {d.decks.length ? (
        <ul className="space-y-2">
          {d.decks.map((x) => (
            <li key={x.deckId} className="space-y-1 rounded-md border border-[var(--line)] p-2">
              <div className="flex flex-wrap items-baseline gap-x-2 text-sm">
                <Link href={`/decks/${x.deckId}#progress`} className="font-medium hover:underline">{x.name}</Link>
                <span className="text-xs text-[var(--muted)]">
                  {x.next ? (d.job?.deckId === x.deckId ? "testing now" : "waiting") : "tested ✓"} · version of {fmtTime(x.version)}
                </span>
              </div>
              <TestBars s={x} />
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-[var(--muted)]">No decks marked yet. Open a deck and switch on <span className="font-medium">Test this deck</span> (top of the deck page).</p>
      )}

      {d.log.length > 0 && (
        <details>
          <summary className="cursor-pointer text-sm font-medium">What it did ({d.log.length})</summary>
          <ul className="mt-1 space-y-0.5 text-xs">
            {d.log.map((l, i) => (
              <li key={i}>
                <span className="tabular-nums text-[var(--muted)]">{fmtTime(l.at)}</span> {l.text}
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}
