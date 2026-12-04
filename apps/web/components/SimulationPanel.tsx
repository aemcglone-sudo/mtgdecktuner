"use client";

import { useCallback, useEffect, useState } from "react";
import { winRateInterval } from "@commander-tuner/core";
import type { ForgeStatus, SimRecord } from "@/lib/forge";
import { panel } from "./ui";
import { SimLiveStatus } from "./SimLiveStatus";
import { ForgePicker } from "./ForgePicker";
import { BracketBadge, matchupWarnings, useBracketFits } from "./BracketBadge";
import type { BracketFit } from "@/lib/bracketFit";
import { fetchJson } from "./fetchJson";
import { RandomTable } from "./RandomTable";
import { StoreNight } from "./StoreNight";

const pct = (x: number) => `${Math.round(x * 100)}%`;
/** Deck name, with its number when several saved decks share the name. */
const label = (d: { id: number; name: string }, all: Array<{ id: number; name: string }>) =>
  all.filter((x) => x.name === d.name).length > 1 ? `${d.name} #${d.id}` : d.name;

/** AI-vs-AI Commander games in Forge: this deck against up to three of your other decks. */
export function SimulationPanel({ deckId, onStarted }: { deckId: string; onStarted?: () => void }) {
  const [status, setStatus] = useState<ForgeStatus | null>(null);
  const [decks, setDecks] = useState<Array<{ id: number; name: string; gauntlet?: { label: string } }>>([]);
  const [opponents, setOpponents] = useState<number[]>([]);
  const [games, setGames] = useState(8);
  const [clock, setClock] = useState(240);
  /** Choose opponents yourself, or let the app seat a random table near this deck's power. */
  // Default: the app picks different opponents every few games (tests the deck against a varied field).
  const [mode, setMode] = useState<"pick" | "random" | "store">("store");
  const [picked, setPicked] = useState<number[]>([]);
  const [dealt, setDealt] = useState<number[]>([]);
  const onTable = useCallback((ids: number[]) => setDealt(ids), []);
  useEffect(() => {
    if (mode === "random") setOpponents(dealt);
  }, [mode, dealt]);
  /** Games at once; null = this computer's default. */
  const [workers, setWorkers] = useState<number | null>(null);
  const [sims, setSims] = useState<SimRecord[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const fits = useBracketFits(status?.ready ? [Number(deckId), ...opponents] : []);
  const fitOf = (id: number) => (typeof fits[id] === "object" ? (fits[id] as BracketFit) : undefined);

  const refresh = useCallback(async () => {
    try {
      setSims((await fetchJson<{ sims: SimRecord[] }>(`/api/decks/${deckId}/sims`)).sims);
    } catch (e) {
      setError((e as Error).message);
    }
  }, [deckId]);

  useEffect(() => {
    fetchJson<ForgeStatus>("/api/forge/status").then(setStatus).catch(() => {});
    fetchJson<{ decks: Array<{ id: number; name: string; gauntlet?: { label: string } }> }>("/api/decks")
      .then((j) => {
        // Gauntlet decks (proven/representative opponents) first, then your own decks.
        const others = j.decks.filter((d) => String(d.id) !== deckId).sort((a, b) => Number(!!b.gauntlet) - Number(!!a.gauntlet));
        setDecks(others);
        setOpponents(others.slice(0, 3).map((d) => d.id));
      })
      .catch(() => {});
    void refresh();
  }, [deckId, refresh]);

  const live = sims.find((s) => s.status === "running");
  useEffect(() => {
    if (!live) return;
    const t = setInterval(() => void refresh(), 3000);
    return () => clearInterval(t);
  }, [live, refresh]);

  const start = async () => {
    setStarting(true);
    setError(null);
    try {
      await fetchJson(`/api/decks/${deckId}/sims`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ opponents, games, clock, ...(workers ? { workers } : {}), ...(mode === "random" ? { randomTable: true } : {}) }) });
      await refresh();
      onStarted?.();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setStarting(false);
    }
  };
  const cancel = async (id: number) => {
    await fetchJson(`/api/sims/${id}/cancel`, { method: "POST" }).catch(() => {});
    await refresh();
  };

  const latest = sims[0];
  return (
    <section className={`${panel} p-4 space-y-3`}>
      <div>
        <h2 className="font-semibold">Simulated games (Forge)</h2>
        <p className="text-sm text-[var(--muted)] max-w-3xl">
          Four-player Commander games played by Forge&apos;s computer players: this deck against opponents the app picks for you, or ones you choose. Use
          it to compare versions or builds. Forge&apos;s AI plays simply, so treat results as relative, and expect a few minutes per
          game on average.
        </p>
      </div>

      {status && !status.ready && (
        <div className="rounded bg-[var(--bg)] p-3 text-sm space-y-1">
          <p className="text-[var(--warn)]">Forge is not set up yet: {status.problem}</p>
          <p className="text-[var(--muted)]">
            Install Java 17 or newer and Forge (unpack Forge into Applications or your home folder); the app finds it
            automatically, or choose its folder with “change” above. Step-by-step instructions are in the README under “Simulated games”.
          </p>
        </div>
      )}

      <ForgePicker status={status} onChange={setStatus} />

      {status?.ready && (
        <div className="space-y-2 text-sm">
          <div className="flex flex-wrap items-center gap-2" role="radiogroup" aria-label="How to choose opponents">
            <span className="font-medium">Opponents</span>
            {([
              ["store", "Let the app pick: different decks every few games"],
              ["random", "One random table"],
              ["pick", "I'll choose"],
            ] as const).map(([m, text]) => (
              <button
                key={m}
                type="button"
                role="radio"
                aria-checked={mode === m}
                onClick={() => {
                  if (m === mode) return;
                  if (mode === "pick") setPicked(opponents);
                  if (m === "pick") setOpponents(picked);
                  setMode(m);
                }}
                className={`rounded-full border px-3 py-0.5 ${mode === m ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--ink)]" : "border-[var(--line)] text-[var(--muted)] hover:text-[var(--ink)]"}`}
              >
                {text}
              </button>
            ))}
          </div>
          {mode === "random" && <RandomTable deckId={deckId} onTable={onTable} />}
          {mode === "store" && <StoreNight deckId={deckId} parallel={status.parallel ?? 1} onStarted={onStarted} />}
          {mode === "pick" && (
          <div>
            <span className="text-[var(--muted)]">Up to 3</span>
            {decks.length ? (
              <>
              {[
                { title: "Gauntlet", list: decks.filter((d) => d.gauntlet), empty: <>No gauntlet decks yet: <a className="underline" href="/gauntlet">add proven or popular decks</a>.</> },
                { title: "Your decks", list: decks.filter((d) => !d.gauntlet), empty: null },
              ].map((grp) => (
              <div key={grp.title} className="mt-1">
                <div className="text-xs text-[var(--muted)]">{grp.title}</div>
                {!grp.list.length && grp.empty && <p className="text-xs text-[var(--muted)]">{grp.empty}</p>}
              <div className="flex flex-wrap gap-x-4 gap-y-1">
                {grp.list.map((d) => (
                  <label key={d.id} className="flex items-center gap-1" title={d.gauntlet?.label}>
                    <input
                      type="checkbox"
                      checked={opponents.includes(d.id)}
                      disabled={!opponents.includes(d.id) && opponents.length >= 3}
                      onChange={(e) => setOpponents(e.target.checked ? [...opponents, d.id] : opponents.filter((x) => x !== d.id))}
                    />
                    {label(d, decks)}
                  </label>
                ))}
              </div>
              </div>
              ))}
              </>
            ) : (
              <p className="text-[var(--muted)]">Save or build at least one other deck to play against.</p>
            )}
          </div>
          )}
          {mode !== "store" && opponents.length > 0 && (
            <div className="rounded bg-[var(--bg)] p-2 text-xs space-y-1">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span className="font-medium">Power check:</span>
                <span className="flex items-center gap-1">This deck <BracketBadge fit={fits[Number(deckId)]} /></span>
                {opponents.map((o) => (
                  <span key={o} className="flex items-center gap-1">{label(decks.find((d) => d.id === o) ?? { id: o, name: `#${o}` }, decks)} <BracketBadge fit={fits[o]} /></span>
                ))}
              </div>
              {matchupWarnings(fitOf(Number(deckId)), opponents.map((o) => ({ name: decks.find((d) => d.id === o)?.name ?? `#${o}`, fit: fitOf(o) }))).map((w) => (
                <p key={w} className="text-[var(--warn)]">⚠ {w}</p>
              ))}
            </div>
          )}
          {mode !== "store" && (
          <div className="flex flex-wrap items-center gap-3">
            <label>
              Games{" "}
              <select value={games} onChange={(e) => setGames(Number(e.target.value))} className="rounded border border-[var(--line)] bg-[var(--panel)] px-1 py-0.5">
                {[4, 8, 16, 32, 64].map((n) => <option key={n} value={n}>{n}</option>)}
              </select>
            </label>
            <label>
              Time limit per game{" "}
              <select value={clock} onChange={(e) => setClock(Number(e.target.value))} className="rounded border border-[var(--line)] bg-[var(--panel)] px-1 py-0.5">
                {[120, 240, 480].map((n) => <option key={n} value={n}>{n / 60} min</option>)}
              </select>
            </label>
            <label title="Each game at once is its own copy of Forge, using about 4 GB of memory and one processor core. Auto picks what this computer can handle.">
              At once{" "}
              <select value={workers ?? ""} onChange={(e) => setWorkers(e.target.value ? Number(e.target.value) : null)} className="rounded border border-[var(--line)] bg-[var(--panel)] px-1 py-0.5">
                <option value="">Auto ({status?.parallel ?? 1})</option>
                {[1, 2, 3, 4].map((n) => <option key={n} value={n}>{n}</option>)}
              </select>
            </label>
            <button
              disabled={starting || !!live || !opponents.length}
              onClick={() => void start()}
              className="rounded bg-[var(--accent)] px-3 py-1 text-[var(--on-accent)] disabled:opacity-50"
            >
              {starting ? "Starting…" : `Play ${games} games`}
            </button>
            <span className="text-xs text-[var(--muted)]">
              {(() => {
                const at = Math.min(games, workers ?? status?.parallel ?? 1);
                const rounds = Math.ceil(games / at);
                return `Roughly ${Math.max(1, Math.round(rounds * 0.9) + 1)}–${rounds * 2 + 1} minutes${at > 1 ? `, ${at} games at a time` : ""}. You can leave this page.`;
              })()}
            </span>
          </div>
          )}
        </div>
      )}
      {error && <p className="text-sm text-[var(--bad)]">{error}</p>}

      {latest && mode !== "store" && <SimResult sim={latest} onCancel={() => void cancel(latest.id)} />}

      {sims.length > 1 && (
        <details className="text-sm">
          <summary className="cursor-pointer text-[var(--muted)]">Earlier runs ({sims.length - 1})</summary>
          <ul className="mt-1 space-y-0.5">
            {sims.slice(1).map((s) => {
              const n = s.games.length;
              return (
                <li key={s.id} className="tabular-nums">
                  <a className="text-[var(--accent)] hover:underline" href={`/sims/${s.id}`}>#{s.id}</a> · {new Date(s.startedAt).toLocaleString()} · vs {s.seats.slice(1).map((x) => x.name).join(", ")} · this deck won {s.wins[0]} of {n}
                  {n ? ` (${pct(s.wins[0]! / n)})` : ""} · {s.status}
                </li>
              );
            })}
          </ul>
        </details>
      )}
    </section>
  );
}

function SimResult({ sim, onCancel }: { sim: SimRecord; onCancel: () => void }) {
  const n = sim.games.length;
  const seats = sim.seats.length;
  const avgRounds = n ? sim.games.reduce((s, g) => s + (g.turns ?? 0) / seats, 0) / Math.max(1, sim.games.filter((g) => g.turns).length) : 0;
  const avgMin = n ? sim.games.reduce((s, g) => s + g.ms, 0) / n / 60000 : 0;
  const lossReasons = new Map<string, number>();
  for (const g of sim.games) for (const l of g.losses) if (l.seat === 1) lossReasons.set(l.reason, (lossReasons.get(l.reason) ?? 0) + 1);
  return (
    <div className="space-y-2 rounded bg-[var(--bg)] p-3">
      <div className="flex flex-wrap items-baseline gap-x-3 text-sm">
        <span className="font-medium">{sim.status === "running" ? "Running" : sim.status === "done" ? "Finished" : sim.status === "cancelled" ? "Cancelled" : "Failed"}</span>
        <span className="text-[var(--muted)]">
          {n} of {sim.request.games} games · started {new Date(sim.startedAt).toLocaleTimeString()}
        </span>
        <a href={`/sims/${sim.id}`} className="text-[var(--accent)] hover:underline">Open the full report: each game, insights, tuning →</a>
        {sim.status === "running" && (
          <button onClick={onCancel} className="ml-auto text-xs text-[var(--muted)] hover:underline">
            Cancel
          </button>
        )}
      </div>
      <SimLiveStatus sim={sim} />
      {sim.errors.length > 0 && <ul className="text-sm text-[var(--bad)]">{sim.errors.map((e, i) => <li key={i}>{e}</li>)}</ul>}
      {n > 0 && (
        <>
          <table className="w-full text-sm tabular-nums">
            <thead className="text-left text-[var(--muted)]">
              <tr className="border-b border-[var(--line)]">
                <th className="py-1">Deck</th>
                <th className="py-1 text-right">Wins</th>
                <th className="py-1 text-right">Win rate</th>
                <th className="py-1 pl-4">95% range</th>
              </tr>
            </thead>
            <tbody>
              {sim.seats.map((s, i) => {
                const w = winRateInterval(sim.wins[i] ?? 0, n);
                return (
                  <tr key={i} className={`border-b border-[var(--line)] last:border-0 ${i === 0 ? "font-medium" : ""}`}>
                    <td className="py-1">
                      {label({ id: s.deckId, name: s.name }, sim.seats.map((x) => ({ id: x.deckId, name: x.name })))}
                      {i === 0 ? " (this deck)" : ""}
                    </td>
                    <td className="py-1 text-right">{sim.wins[i]}</td>
                    <td className="py-1 text-right">{pct(w.rate)}</td>
                    <td className="py-1 pl-4 text-[var(--muted)]">{pct(w.low)}–{pct(w.high)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <p className="text-xs text-[var(--muted)]">
            An even four-player pod wins {pct(1 / seats)} each. Draws/timeouts: {sim.draws}
            {sim.timeouts ? ` (${sim.timeouts} hit the time limit)` : ""}. Average game: about {avgRounds.toFixed(1)} rounds, {avgMin.toFixed(1)} min.
            {lossReasons.size > 0 && ` This deck lost to: ${[...lossReasons].map(([r, k]) => `${r} (${k})`).join(", ")}.`}
            {n < 16 && " Few games: the range is wide, so run more before drawing conclusions."}
          </p>
        </>
      )}
    </div>
  );
}
