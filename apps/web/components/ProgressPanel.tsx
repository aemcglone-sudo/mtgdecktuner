"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { type ChangeVerdict, type MetricComparison, type MetricId, METRICS } from "@commander-tuner/core";
import type { Progress, VersionPoint } from "@/lib/progress";
import type { PlayedSummary } from "@/lib/playedGames";
import { fetchJson } from "./fetchJson";
import { VersionChart } from "./VersionChart";
import { WinRadar, combineProfiles } from "./WinRadar";
import { panel } from "./ui";

const pctOf = (v: number) => `${Math.round(v * 100)}%`;
const fmt = (m: MetricId) => (v: number) => (METRICS[m].unit === "%" ? pctOf(v) : (Math.round(v * 10) / 10).toString());
const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric" });

/** A verdict as an icon plus a word (never color alone), in the status colors. */
const VERDICT: Record<ChangeVerdict, { word: string; icon: string; color: string }> = {
  better: { word: "Better", icon: "✓", color: "var(--ok)" },
  "leaning-better": { word: "Probably better", icon: "↗", color: "var(--ok)" },
  "no-clear-change": { word: "No clear change", icon: "=", color: "var(--muted)" },
  "leaning-worse": { word: "Possibly worse", icon: "↘", color: "var(--warn)" },
  worse: { word: "Worse", icon: "✕", color: "var(--bad)" },
  "too-few-games": { word: "Too few games", icon: "…", color: "var(--muted)" },
};

export function VerdictTag({ v }: { v: ChangeVerdict }) {
  const d = VERDICT[v];
  return (
    <span className="inline-flex items-center gap-1 whitespace-nowrap text-sm font-semibold" style={{ color: d.color }}>
      <span aria-hidden>{d.icon}</span>
      {d.word}
    </span>
  );
}

function ComparisonList({ rows }: { rows: MetricComparison[] }) {
  return (
    <table className="w-full max-w-2xl text-sm">
      <thead className="sr-only">
        <tr>
          <th>Measurement</th>
          <th>Before → after</th>
          <th>Verdict</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((c) => (
          <tr key={c.metric} className="border-t border-[var(--line)]">
            <td className="py-1 pr-3">{METRICS[c.metric].label}</td>
            <td className="whitespace-nowrap py-1 pr-3 text-right tabular-nums text-[var(--muted)]">
              {fmt(c.metric)(c.before.mean)} → <span className="text-[var(--ink)]">{fmt(c.metric)(c.after.mean)}</span>
            </td>
            <td className="py-1 text-right">
              <VerdictTag v={c.verdict} />
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** One plain sentence for a step's overall result. */
function headline(rows: MetricComparison[]): { verdict: ChangeVerdict; text: string } {
  const win = rows.find((r) => r.metric === "win")!;
  const targets = rows.filter((r) => r.metric !== "win" && r.metric !== "roundsSurvived");
  const good = targets.filter((r) => r.verdict === "better" || r.verdict === "leaning-better");
  const bad = [...targets, win].filter((r) => r.verdict === "worse" || r.verdict === "leaning-worse");
  if (win.verdict === "too-few-games") return { verdict: "too-few-games", text: "Not enough games yet. Each version needs at least 8 benchmark games; 32 gives a useful read." };
  if (win.verdict === "better" || win.verdict === "worse") return { verdict: win.verdict, text: `Win rate ${win.verdict === "better" ? "went up" : "went down"} by more than luck explains.` };
  if (bad.length && !good.length) return { verdict: bad.some((r) => r.verdict === "worse") ? "worse" : "leaning-worse", text: `${bad.map((r) => METRICS[r.metric].label.toLowerCase()).join(", ")} got worse.` };
  if (good.length) {
    return {
      verdict: good.some((r) => r.verdict === "better") ? "better" : "leaning-better",
      text: `What the swaps targeted improved (${good.map((r) => METRICS[r.metric].label.toLowerCase()).join(", ")})${win.verdict === "no-clear-change" ? "; win rate hasn't moved beyond luck yet, which needs many more games to show" : ""}.`,
    };
  }
  return { verdict: "no-clear-change", text: "No measurement moved beyond what luck explains. More games may show a small change; or the swaps didn't matter much here." };
}

/** Did the deck get better? Benchmark table, verdicts, charts by version, and the version list. */
export function ProgressPanel({ deckId, onRestored }: { deckId: string; onRestored: () => void }) {
  const [p, setP] = useState<Progress | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [games, setGames] = useState(32);

  const load = useCallback(async () => {
    try {
      setP(await fetchJson<Progress>(`/api/decks/${deckId}/progress`));
    } catch (e) {
      setError((e as Error).message);
    }
  }, [deckId]);
  useEffect(() => {
    void load();
  }, [load]);
  useEffect(() => {
    if (!p?.running) return;
    const t = setInterval(() => void load(), 4000);
    return () => clearInterval(t);
  }, [p?.running, load]);

  const act = async (key: string, body: object) => {
    setBusy(key);
    setError(null);
    try {
      await fetchJson(`/api/decks/${deckId}/benchmark`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      await load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  };
  const restore = async (v: VersionPoint) => {
    if (!v.versionId || !window.confirm(`Restore ${v.label}? The current list is saved as a version first, so nothing is lost.`)) return;
    setBusy(`restore-${v.label}`);
    try {
      await fetchJson(`/api/decks/${deckId}/versions/restore`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ versionId: v.versionId }) });
      onRestored();
      await load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  if (!p) return <div className={`${panel} h-40 animate-pulse`}>{error && <p className="p-4 text-sm text-[var(--bad)]">{error}</p>}</div>;

  const vs = p.versions;
  const last = vs.at(-1);
  const current = vs.find((v) => v.current);
  const benchmarked = p.source === "benchmark";
  const targets = [...new Set(vs.flatMap((v) => v.targets))].filter((m) => m !== "roundsSurvived");
  const step = last?.vsPrevious ? headline(last.vsPrevious) : undefined;
  const overall = last?.vsFirst ? headline(last.vsFirst) : undefined;
  const dotsFor = (m: MetricId) =>
    vs.map((v) => {
      const s = v.metrics[m]!;
      const cmp = v.vsPrevious?.find((c) => c.metric === m);
      return {
        label: v.label,
        sub: day(v.date),
        value: s.mean,
        low: Math.max(0, s.low),
        high: METRICS[m].unit === "%" ? Math.min(1, s.high) : s.high,
        current: v.current,
        tip: [
          `${fmt(m)(s.mean)} (likely ${fmt(m)(Math.max(0, s.low))}–${fmt(m)(METRICS[m].unit === "%" ? Math.min(1, s.high) : s.high)})`,
          m === "win" ? `won ${v.wins} of ${v.games}` : `${s.n} games`,
          ...(cmp ? [`vs previous: ${VERDICT[cmp.verdict].word.toLowerCase()}`] : []),
        ],
      };
    });

  return (
    <div className="space-y-4">
      <section className={`${panel} p-4 space-y-3`}>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="font-display text-lg font-bold">Is the deck getting better?</h2>
            <p className="max-w-3xl text-sm text-[var(--muted)]">
              Every version plays the same <span className="font-medium text-[var(--ink)]">benchmark table</span>, so results compare fairly. Each change is judged
              on what its swaps targeted (commander casts, lands by round 3…), which shows real change in far fewer games than win rate.
            </p>
          </div>
        </div>
        {p.benchmark ? (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
            <span>
              <span className="text-[var(--muted)]">Benchmark table: </span>
              {p.benchmark.names.join(" · ")}
            </span>
            <button type="button" disabled={!!busy || !!p.running} onClick={() => window.confirm("Pick a new random table near this deck's power? Earlier benchmark results stay, but new versions are compared on the new table only.") && void act("setup", { action: "setup" })} className="text-xs text-[var(--accent)] hover:underline disabled:opacity-50">
              Change table
            </button>
          </div>
        ) : (
          <p className="text-sm">No benchmark table yet. The app picks three opponents near your deck&apos;s power and keeps them for every version.</p>
        )}
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            disabled={!!busy || !!p.running}
            onClick={() => void act("run", { action: "run", games })}
            className="rounded-md bg-[var(--accent)] px-4 py-2 text-sm font-medium text-[var(--on-accent)] disabled:opacity-50"
          >
            {busy === "run" ? "Starting…" : !p.benchmark ? `Set up and benchmark this version` : current && benchmarked ? `Add ${games} more games to ${current.label}` : "Benchmark this version"}
          </button>
          <label className="text-sm">
            Games{" "}
            <select value={games} onChange={(e) => setGames(Number(e.target.value))} className="rounded border border-[var(--line)] bg-[var(--panel)] px-1 py-0.5">
              {[16, 32, 64].map((n) => <option key={n} value={n}>{n}</option>)}
            </select>
          </label>
          {p.running && (
            <Link href={`/sims/${p.running.id}`} className="inline-flex items-center gap-2 text-sm text-[var(--muted)] hover:underline">
              <span aria-hidden className="h-2 w-2 animate-pulse rounded-full bg-[var(--accent)]" />
              Benchmark running: {p.running.games} of {p.running.of} games
            </Link>
          )}
          {current && benchmarked && <span className="text-xs text-[var(--muted)]">{current.label} has {current.games} benchmark games. More games narrow the ranges.</span>}
        </div>
        {error && <p className="text-sm text-[var(--bad)]">{error}</p>}
      </section>

      <YourGames played={p.played} />

      {p.source === "all-runs" && (
        <p className="rounded-lg border-l-4 border-[var(--warn)] bg-[var(--panel-2)] px-3 py-2 text-sm">
          <span className="font-semibold">These versions played different tables,</span> so the charts below are only a rough guide: a version that faced weaker
          opponents looks better than it is. Benchmark each version from now on for a fair comparison.
        </p>
      )}

      {vs.length === 0 && <p className={`${panel} p-4 text-sm text-[var(--muted)]`}>No simulated games yet. Benchmark this version to start tracking.</p>}

      {(step || overall) && (
        <section className={`grid gap-3 ${step && overall ? "md:grid-cols-2" : ""}`}>
          {step && last?.vsPrevious && (
            <div className={`${panel} p-4 space-y-2`}>
              <div className="text-xs font-bold uppercase tracking-wide text-[var(--muted)]">Latest change · {vs.at(-2)!.label} → {last.label}</div>
              <VerdictTag v={step.verdict} />
              <p className="text-sm">{step.text}</p>
              <ComparisonList rows={last.vsPrevious} />
            </div>
          )}
          {overall && last?.vsFirst && (
            <div className={`${panel} p-4 space-y-2`}>
              <div className="text-xs font-bold uppercase tracking-wide text-[var(--muted)]">Since you started · v1 → {last.label}</div>
              <VerdictTag v={overall.verdict} />
              <p className="text-sm">{overall.text}</p>
              <ComparisonList rows={last.vsFirst} />
            </div>
          )}
        </section>
      )}

      {vs.length > 0 && (
        <section className={`${panel} p-4 space-y-5`}>
          <VersionChart
            title="Win rate by version"
            subtitle="Dot: the version's win rate. Bar: where the true rate likely lies (95%). Bars that overlap a lot mean the difference could be luck."
            dots={dotsFor("win")}
            format={pctOf}
            reference={{ value: p.fairShare, label: `fair share ${pctOf(p.fairShare)}` }}
            floor={0}
            ceiling={1}
          />
          {targets.length > 0 && (
            <div>
              <h3 className="font-semibold">The problems you&apos;re fixing</h3>
              <p className="mb-2 text-xs text-[var(--muted)]">
                What the swaps said they fix, plus the problems the games found. Measured in every game, so these show change sooner than win rate. Hover a version for its verdict.
              </p>
              <div className="grid gap-5 md:grid-cols-2">
                {targets.map((m) => (
                  <VersionChart
                    key={m}
                    compact
                    height={170}
                    title={METRICS[m].label}
                    subtitle={METRICS[m].goodWhen === "higher" ? "Higher is better" : "Lower is better"}
                    dots={dotsFor(m)}
                    format={fmt(m)}
                    floor={0}
                    ceiling={METRICS[m].unit === "%" ? 1 : undefined}
                  />
                ))}
              </div>
            </div>
          )}
          <div className="grid gap-5 md:grid-cols-2">
            <VersionChart compact height={170} title="Rounds survived" subtitle="Higher is better" dots={dotsFor("roundsSurvived")} format={fmt("roundsSurvived")} floor={0} />
            <VersionChart compact height={170} title="Damage dealt per game" subtitle="Higher is better" dots={dotsFor("damageDealt")} format={fmt("damageDealt")} floor={0} />
          </div>
        </section>
      )}

      {vs.length > 0 && <HowItWins versions={vs} />}

      {vs.length > 0 && (
        <section className={`${panel} p-4`}>
          <h3 className="mb-2 font-semibold">Versions</h3>
          <ol className="space-y-3">
            {[...vs].reverse().map((v) => {
              const win = v.vsPrevious?.find((c) => c.metric === "win");
              const h = v.vsPrevious ? headline(v.vsPrevious) : undefined;
              return (
                <li key={v.key} className="rounded-lg border border-[var(--line)] p-3">
                  <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                    <span className="font-display font-bold">{v.label}{v.current ? " (now)" : ""}</span>
                    <span className="text-xs text-[var(--muted)]">{day(v.date)} · {v.games} games · runs {v.runs.map((r) => `#${r}`).join(", ")}</span>
                    <span className="text-sm tabular-nums">won {v.wins} of {v.games} ({pctOf(v.metrics.win!.mean)})</span>
                    {h && <span className="ml-auto"><VerdictTag v={h.verdict} /></span>}
                  </div>
                  {v.changes && (v.changes.removed.length || v.changes.added.length) ? (
                    <p className="mt-1 text-sm">
                      {v.changes.removed.map((c) => <span key={`r${c}`} className="mr-2"><span className="text-[var(--bad)]">−</span> {c}</span>)}
                      {v.changes.added.map((c) => <span key={`a${c}`} className="mr-2"><span className="text-[var(--ok)]">+</span> {c}</span>)}
                    </p>
                  ) : v.changes ? (
                    <p className="mt-1 text-sm text-[var(--muted)]">Same list as the previous version (settings changed).</p>
                  ) : (
                    <p className="mt-1 text-sm text-[var(--muted)]">Starting point.</p>
                  )}
                  {(() => {
                    const mine = p.played.find((x) => x.key === v.key);
                    return mine ? <p className="text-xs">You: {playedLine(mine)}</p> : null;
                  })()}
                  {v.fixes.length > 0 && <p className="text-xs text-[var(--muted)]">Swaps aimed to fix: {v.fixes.join(" · ")}</p>}
                  {win && <p className="text-xs text-[var(--muted)]">Win rate vs previous: {VERDICT[win.verdict].word.toLowerCase()} (luck alone: {Math.round(win.p * 100)}% of the time).</p>}
                  {!v.current && v.versionId && (
                    <button type="button" disabled={!!busy} onClick={() => void restore(v)} className="mt-1 text-xs text-[var(--accent)] hover:underline disabled:opacity-50">
                      {busy === `restore-${v.label}` ? "Restoring…" : `Go back to ${v.label}`}
                    </button>
                  )}
                </li>
              );
            })}
          </ol>
        </section>
      )}
    </div>
  );
}

const turnOf = (n: number) => (Math.round(n * 10) / 10).toString();

/** "won 2 of 5 at the table (average place 2.4) · play tester: killed the goldfish on turn 7.5 on average" */
function playedLine(v: PlayedSummary): string {
  const parts: string[] = [];
  if (v.table.games)
    parts.push(`won ${v.table.wins} of ${v.table.games} at the table${v.table.avgPlace !== undefined && v.table.games > v.table.wins ? ` (average finish ${turnOf(v.table.avgPlace)} of ${v.table.players})` : ""}`);
  if (v.goldfish.games)
    parts.push(
      v.goldfish.kills
        ? `play tester: goldfish dead by your turn ${turnOf(v.goldfish.avgKillTurn!)} on average (fastest ${v.goldfish.fastest}), ${v.goldfish.kills} of ${v.goldfish.games} games`
        : `play tester: ${v.goldfish.games} ${v.goldfish.games === 1 ? "game" : "games"}, goldfish never killed`,
    );
  return parts.join(" · ");
}

/** Your own games with the deck, version by version: kept apart from the simulations, since you play differently from Forge's computer players. */
function YourGames({ played }: { played: PlayedSummary[] }) {
  const table = played.reduce((a, v) => ({ games: a.games + v.table.games, wins: a.wins + v.table.wins }), { games: 0, wins: 0 });
  return (
    <section className={`${panel} p-4 space-y-2`}>
      <div>
        <h3 className="font-semibold">Your games</h3>
        <p className="text-sm text-[var(--muted)]">
          Games you play yourself at the table and in the play tester, by version of the list. They&apos;re kept apart from the simulations, since you play
          differently from Forge&apos;s computer players. Games you stop before they&apos;re decided aren&apos;t counted.
        </p>
      </div>
      {!played.length ? (
        <p className="text-sm">No games yet. Play the deck at the table (Play in the menu) or in the Play tester, and every decided game shows up here.</p>
      ) : (
        <>
          {table.games > 0 && (
            <p className="text-sm">
              In all: won <span className="font-semibold tabular-nums">{table.wins} of {table.games}</span> at the table ({pctOf(table.wins / table.games)}).
            </p>
          )}
          <ol className="space-y-2">
            {[...played].reverse().map((v) => (
              <li key={v.key} className="rounded-lg border border-[var(--line)] p-2 text-sm">
                <div className="flex flex-wrap items-baseline gap-x-3">
                  <span className="font-display font-bold">{v.label}{v.current ? " (now)" : ""}</span>
                  <span>{playedLine(v)}</span>
                </div>
                {v.table.how.length > 0 && (
                  <p className="text-xs text-[var(--muted)]">
                    How you went out: {v.table.how.map((h) => `${h.how}${h.n > 1 ? ` (${h.n}×)` : ""}`).join(" · ")}
                  </p>
                )}
              </li>
            ))}
          </ol>
        </>
      )}
    </section>
  );
}

const ALL = "__all";

/** The "how it wins" spider chart, for one version (or all of them) against another. */
function HowItWins({ versions }: { versions: VersionPoint[] }) {
  const latest = versions.at(-1)!;
  const [show, setShow] = useState(latest.key);
  const [against, setAgainst] = useState(versions.length > 1 ? versions.at(-2)!.key : "");
  const pick = (key: string) =>
    key === ALL
      ? { key, label: "All versions", profile: combineProfiles(versions.map((v) => v.winStyle).filter(Boolean)) }
      : (() => {
          const v = versions.find((x) => x.key === key);
          return v?.winStyle ? { key, label: v.label + (v.current ? " (now)" : ""), profile: v.winStyle } : undefined;
        })();
  const a = pick(versions.some((v) => v.key === show) || show === ALL ? show : latest.key);
  const b = against && against !== show ? pick(against) : undefined;
  const select = "rounded border border-[var(--line)] bg-[var(--panel)] px-1 py-0.5";
  return (
    <section className={`${panel} p-4 space-y-3`}>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h3 className="font-semibold">How it wins</h3>
          <p className="text-xs text-[var(--muted)]">The share of its wins that came from each route. A lopsided shape means one plan does the work; a rounder one means it has backups.</p>
        </div>
        <div className="flex flex-wrap gap-3 text-sm">
          <label>
            Show{" "}
            <select value={show} onChange={(e) => setShow(e.target.value)} className={select}>
              {[...versions].reverse().map((v) => <option key={v.key} value={v.key}>{v.label}{v.current ? " (now)" : ""}</option>)}
              {versions.length > 1 && <option value={ALL}>All versions</option>}
            </select>
          </label>
          {versions.length > 1 && (
            <label>
              against{" "}
              <select value={against} onChange={(e) => setAgainst(e.target.value)} className={select}>
                <option value="">nothing</option>
                {[...versions].reverse().map((v) => <option key={v.key} value={v.key}>{v.label}{v.current ? " (now)" : ""}</option>)}
                <option value={ALL}>All versions</option>
              </select>
            </label>
          )}
        </div>
      </div>
      <WinRadar series={[a, b].filter((x): x is NonNullable<typeof x> => !!x)} />
    </section>
  );
}
