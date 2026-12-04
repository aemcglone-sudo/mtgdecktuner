"use client";

import { use, useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import type { GameExplanation, GameLog, SeatInsights, SimEvent } from "@commander-tuner/core";
import type { SimReport } from "@/lib/simReport";
import { CardName, CardPreviewProvider } from "@/components/CardPreview";
import { WhyItWon } from "@/components/WhyItWon";
import { FindingCard, HowSure, RELIABLE_GAMES, SampleNote, groupFindings } from "@/components/Findings";
import { SimLiveStatus } from "@/components/SimLiveStatus";
import { BracketBadge, matchupWarnings, useBracketFits } from "@/components/BracketBadge";
import type { BracketFit } from "@/lib/bracketFit";
import { fetchJson } from "@/components/fetchJson";
import { Badge, panel } from "@/components/ui";

const SEAT_COLORS = ["#2563eb", "#dc2626", "#16a34a", "#a855f7"];
const pct = (x: number) => `${Math.round(x * 100)}%`;
const mins = (ms: number) => `${(ms / 60000).toFixed(1)} min`;

function SeatDot({ seat }: { seat: number }) {
  return <span aria-hidden className="inline-block h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: SEAT_COLORS[(seat - 1) % 4] }} />;
}

export default function SimReportPage({ params }: { params: Promise<{ simId: string }> }) {
  const { simId } = use(params);
  const [r, setR] = useState<SimReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [seat, setSeat] = useState(1);
  const [game, setGame] = useState<number | null>(null);
  const [view, setView] = useState<"insights" | "games">("insights");

  const load = useCallback(() => fetchJson<SimReport>(`/api/sims/${simId}`).then(setR).catch((e: Error) => setError(e.message)), [simId]);
  useEffect(() => {
    void load();
    const g = Number(new URLSearchParams(window.location.search).get("game"));
    if (g) {
      setGame(g);
      setView("games");
    }
  }, [load]);
  const running = r?.sim.status === "running";
  useEffect(() => {
    if (!running) return;
    const t = setInterval(() => void load(), 4000);
    return () => clearInterval(t);
  }, [running, load]);

  const extra = useMemo(() => Object.entries(r?.images ?? {}).map(([name, images]) => ({ name, images })), [r?.images]);
  const fits = useBracketFits(r?.seats.filter((s) => s.exists).map((s) => s.deckId) ?? []);
  if (error) return <p className="text-[var(--bad)]">{error}</p>;
  if (!r) return <p className="text-sm text-[var(--muted)]">Loading…</p>;

  const { sim, seats } = r;
  const n = sim.games.length;
  const ins = r.insights.find((i) => i.seat === seat);
  const name = (s: number) => seats[s - 1]?.name ?? `Seat ${s}`;

  return (
    <CardPreviewProvider extra={extra}>
      <div className="space-y-5">
        <div>
          <Link href="/sims" className="text-sm text-[var(--muted)] hover:underline">← All simulations</Link>
          <h1 className="text-lg font-semibold">Simulation #{sim.id}</h1>
          <p className="text-sm text-[var(--muted)]">
            {sim.status === "running" ? "Running" : sim.status === "done" ? "Finished" : sim.status === "cancelled" ? "Cancelled" : "Failed"} · {n} of {sim.request.games} games ·
            started {new Date(sim.startedAt).toLocaleString()}
            {sim.request.seed !== undefined && <span title="Forge's random seed: the same seed, decks and seats give the same shuffles"> · seed {sim.request.seed}</span>}
            {sim.request.randomTable && <span title="The app picked these opponents at random, near this deck's power"> · random table</span>}
            {sim.request.series && (
              <>
                {" · "}
                <Link href={`/sims/series/${sim.request.series.id}`} className="text-[var(--accent)] hover:underline">
                  table {sim.request.series.table} of store night #{sim.request.series.id}
                </Link>
              </>
            )}
            {(sim.request.workers ?? 1) > 1 && <span> · {sim.request.workers} games at a time</span>}
            {sim.request.repeatOf && <> · repeat of <Link className="underline" href={`/sims/${sim.request.repeatOf}`}>#{sim.request.repeatOf}</Link></>}
            {sim.draws ? ` · ${sim.draws} draw${sim.draws === 1 ? "" : "s"}${sim.timeouts ? ` (${sim.timeouts} hit the time limit)` : ""}` : ""}
          </p>
          <div className="mt-2 flex items-start gap-3">
            <div className="grow"><SimLiveStatus sim={sim} /></div>
            {running && (
              <button onClick={() => void fetchJson(`/api/sims/${sim.id}/cancel`, { method: "POST" }).then(load)} className="mt-0.5 text-xs text-[var(--muted)] hover:underline">Cancel</button>
            )}
          </div>
          {sim.errors.length > 0 && <ul className="mt-2 text-sm text-[var(--bad)]">{sim.errors.map((e, i) => <li key={i}>{e}</li>)}</ul>}
        </div>

        {/* Seats */}
        <section className={`${panel} p-4`}>
          <table className="w-full text-sm tabular-nums">
            <thead className="text-left text-[var(--muted)]">
              <tr className="border-b border-[var(--line)]">
                <th className="py-1">Deck</th>
                <th className="py-1">Wins</th>
                <th className="py-1">Win rate (95% range)</th>
                <th className="py-1">Knocked out, avg round</th>
                <th className="py-1">Bracket</th>
              </tr>
            </thead>
            <tbody>
              {seats.map((s) => {
                const i = r.insights.find((x) => x.seat === s.seat);
                const w = sim.wins[s.seat - 1] ?? 0;
                return (
                  <tr key={s.seat} className="border-b border-[var(--line)] last:border-0">
                    <td className="py-1.5">
                      <span className="flex items-center gap-2">
                        <SeatDot seat={s.seat} />
                        {s.exists ? <Link className="hover:underline" href={`/decks/${s.deckId}`}>{s.name}</Link> : <span>{s.name} (deleted)</span>}
                        {s.gauntlet && <Badge tone="muted">gauntlet</Badge>}
                        {s.changedSince && <Badge tone="warn" title="The deck was edited after this run">edited since</Badge>}
                      </span>
                    </td>
                    <td className="py-1.5">{w} of {n}</td>
                    <td className="py-1.5">{i ? `${pct(i.winRate.rate)} (${pct(i.winRate.low)}–${pct(i.winRate.high)})` : n ? pct(w / n) : "–"}</td>
                    <td className="py-1.5">{i?.avgEliminationRound ?? "–"}</td>
                    <td className="py-1.5">{s.exists ? <BracketBadge fit={fits[s.deckId]} /> : "–"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {(() => {
            const get = (id: number) => (typeof fits[id] === "object" ? (fits[id] as BracketFit) : undefined);
            const warn = matchupWarnings(get(seats[0]!.deckId), seats.slice(1).map((o) => ({ name: o.name, fit: get(o.deckId) })));
            return warn.length > 0 ? (
              <div className="mt-2 rounded border-l-4 border-[var(--warn)] bg-[var(--bg)] px-3 py-2 text-sm">
                <span className="font-medium">Uneven table.</span>{" "}
                {(() => {
                  const mine = get(seats[0]!.deckId);
                  const theirs = seats.slice(1).map((o) => get(o.deckId)?.measured.label.replace(/^Bracket /, "")).filter(Boolean);
                  return mine ? `${seats[0]!.name} measures as ${mine.measured.label}; the opponents measure as Bracket ${theirs.join(", ")}. ` : `${warn.join(" ")} `;
                })()}
                Wins and losses partly reflect the power gap, not just how well the deck is built.
              </div>
            ) : null;
          })()}
          <p className="mt-2 text-xs text-[var(--muted)]">
            A fair share at a {seats.length}-player table is {pct(1 / seats.length)}. The range is where the true win rate likely lies; it narrows with more games.
          </p>
        </section>

        {!r.hasLogs && (
          <p className="text-sm text-[var(--muted)]">This run was made before game logs were recorded, so only the totals are available. Run it again to see each game.</p>
        )}

        {r.insights.length > 0 && (
          <nav className="flex gap-1 border-b border-[var(--line)]" role="tablist">
            {([
              ["insights", "What the games show"],
              ["games", `Games (${r.games.length})`],
            ] as const).map(([v, label]) => (
              <button
                key={v}
                role="tab"
                aria-selected={view === v}
                onClick={() => setView(v)}
                className={`-mb-px border-b-2 px-3 py-2 text-sm ${view === v ? "border-[var(--accent)] font-medium" : "border-transparent text-[var(--muted)] hover:text-[var(--ink)]"}`}
              >
                {label}
              </button>
            ))}
          </nav>
        )}

        {view === "insights" && r.insights.length > 0 && (
          <section className={`${panel} p-4 space-y-4`}>
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm text-[var(--muted)] mr-1">Deck:</span>
              {seats.map((s) => (
                <button
                  key={s.seat}
                  onClick={() => setSeat(s.seat)}
                  className={`flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-sm ${seat === s.seat ? "border-[var(--ink)] font-medium" : "border-[var(--line)] text-[var(--muted)]"}`}
                >
                  <SeatDot seat={s.seat} />
                  {s.name}
                </button>
              ))}
            </div>
            {ins && <InsightsView ins={ins} why={r.why?.[seat - 1]} unrecorded={r.unrecorded?.includes(seat)} seatView={seats[seat - 1]!} simId={sim.id} name={name} />}
          </section>
        )}

        {(view === "games" || !r.insights.length) && r.games.length > 0 && (
          <section className={`${panel} p-4 space-y-3`}>
            <h2 className="font-semibold">Games</h2>
            <table className="w-full text-sm tabular-nums">
              <thead className="text-left text-[var(--muted)]">
                <tr className="border-b border-[var(--line)]">
                  <th className="py-1">Game</th>
                  <th className="py-1">Winner</th>
                  <th className="py-1">Rounds</th>
                  <th className="py-1">Knocked out (round)</th>
                  <th className="py-1">Length</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {r.games.map((g) => (
                  <tr key={g.game} className={`border-b border-[var(--line)] last:border-0 ${game === g.game ? "bg-[var(--bg)]" : ""}`}>
                    <td className="py-1.5">{g.game}</td>
                    <td className="py-1.5">
                      {g.winnerSeat ? (
                        <span className="flex items-center gap-1.5"><SeatDot seat={g.winnerSeat} />{name(g.winnerSeat)}</span>
                      ) : (
                        <span className="text-[var(--muted)]">{g.timedOut ? "Draw (time limit)" : "Draw"}</span>
                      )}
                    </td>
                    <td className="py-1.5">{g.rounds}</td>
                    <td className="py-1.5">
                      <span className="flex flex-wrap gap-x-3">
                        {g.seats
                          .filter((s) => s.result === "lost")
                          .sort((a, b) => (a.eliminatedRound ?? 0) - (b.eliminatedRound ?? 0))
                          .map((s) => (
                            <span key={s.seat} className="flex items-center gap-1" title={`${name(s.seat)}: ${s.reason}`}>
                              <SeatDot seat={s.seat} />
                              {s.eliminatedRound}
                            </span>
                          ))}
                      </span>
                    </td>
                    <td className="py-1.5">{mins(g.ms)}</td>
                    <td className="py-1.5 text-right">
                      <button
                        onClick={() => {
                          setGame(game === g.game ? null : g.game);
                          window.history.replaceState(null, "", game === g.game ? `/sims/${sim.id}` : `/sims/${sim.id}?game=${g.game}`);
                        }}
                        className="text-xs text-[var(--accent)] hover:underline"
                      >
                        {game === g.game ? "Hide" : "Watch"}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        )}

        {(view === "games" || !r.insights.length) && game !== null && <GameView simId={sim.id} game={game} name={name} />}

        {r.hasLogs && !running && <TestChange simId={sim.id} repeatOf={sim.request.repeatOf} hasSeed={sim.request.seed !== undefined} defaultGames={sim.request.games} deckName={name(1)} />}
      </div>
    </CardPreviewProvider>
  );
}

// ------------------------------------------------------------------ test a change

interface Comparable {
  id: number;
  startedAt: string;
  games: number;
  sameSeed: boolean;
  repeatOf?: number;
  opponents: string[];
}

/** Repeat this run with the deck as it is now (same seed and opponents), or compare with another run. */
function TestChange({ simId, repeatOf, hasSeed, defaultGames, deckName }: { simId: number; repeatOf?: number; hasSeed: boolean; defaultGames: number; deckName: string }) {
  const [games, setGames] = useState(defaultGames);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [runs, setRuns] = useState<Comparable[]>([]);
  const [other, setOther] = useState<string>("");
  useEffect(() => {
    fetchJson<{ runs: Comparable[] }>(`/api/sims/${simId}/comparable`)
      .then((j) => {
        setRuns(j.runs);
        const pick = repeatOf ? j.runs.find((r) => r.id === repeatOf) : j.runs.find((r) => r.sameSeed);
        if (pick) setOther(String(pick.id));
      })
      .catch(() => {});
  }, [simId, repeatOf]);
  const repeat = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await fetchJson<{ sim: { id: number } }>(`/api/sims/${simId}/repeat`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ games }) });
      window.location.href = `/sims/${r.sim.id}`;
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };
  return (
    <section className={`${panel} p-4 space-y-3`}>
      <h2 className="font-semibold">Test a change</h2>
      <p className="text-sm text-[var(--muted)] max-w-3xl">
        To find out whether changes to <span className="text-[var(--ink)]">{deckName}</span> helped: change the deck (accept swaps in Tune),
        then repeat this run. The repeat uses the same opponents, seats and seed, so each game starts from the same shuffles and the
        two versions are compared game by game.
      </p>
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <button disabled={busy || !hasSeed} onClick={() => void repeat()} className="rounded bg-[var(--accent)] px-3 py-1 text-[var(--on-accent)] disabled:opacity-50">
          {busy ? "Starting…" : "Repeat this run with the current decks"}
        </button>
        <label>
          Games{" "}
          <select value={games} onChange={(e) => setGames(Number(e.target.value))} className="rounded border border-[var(--line)] bg-[var(--panel)] px-1 py-0.5">
            {[...new Set([defaultGames, 8, 16, 32])].sort((a, b) => a - b).map((n) => <option key={n} value={n}>{n}</option>)}
          </select>
        </label>
        {!hasSeed && <span className="text-xs text-[var(--muted)]">This run was made before seeds were saved; start a new run to test changes.</span>}
        {games > defaultGames && hasSeed && <span className="text-xs text-[var(--muted)]">The first {defaultGames} games still pair with this run.</span>}
      </div>
      {runs.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span>Compare with</span>
          <select value={other} onChange={(e) => setOther(e.target.value)} className="max-w-md rounded border border-[var(--line)] bg-[var(--panel)] px-1 py-0.5">
            <option value="">choose a run…</option>
            {runs.map((r) => (
              <option key={r.id} value={r.id}>
                #{r.id} · {new Date(r.startedAt).toLocaleDateString()} · {r.games} games{r.sameSeed ? " · same seed (paired)" : ""}
              </option>
            ))}
          </select>
          <Link
            href={other ? `/sims/compare?a=${other}&b=${simId}` : "#"}
            aria-disabled={!other}
            className={`rounded border px-3 py-1 ${other ? "border-[var(--accent)] text-[var(--accent)]" : "pointer-events-none border-[var(--line)] text-[var(--muted)]"}`}
          >
            Compare
          </Link>
        </div>
      )}
      {error && <p className="text-sm text-[var(--bad)]">{error}</p>}
    </section>
  );
}

// ------------------------------------------------------------------ insights


function CardList({ cards, max = 12 }: { cards: string[]; max?: number }) {
  const [all, setAll] = useState(false);
  const shown = all ? cards : cards.slice(0, max);
  return (
    <span>
      {shown.map((c, i) => (
        <span key={c + i}>
          {i > 0 && ", "}
          <CardName name={c} />
        </span>
      ))}
      {cards.length > max && (
        <button onClick={() => setAll(!all)} className="ml-1 text-xs text-[var(--accent)] hover:underline">
          {all ? "less" : `+${cards.length - max} more`}
        </button>
      )}
    </span>
  );
}

function InsightsView({ ins, why, unrecorded, seatView, simId, name }: { ins: SeatInsights; why?: GameExplanation[]; unrecorded?: boolean; seatView: SimReport["seats"][number]; simId: number; name: (s: number) => string }) {
  const [lands, setLands] = useState(false);
  const g = groupFindings(ins.findings.filter((f) => f.id !== "winning" && f.id !== "losing" && f.id !== "win-cards" && f.id !== "threats"));
  const verdict = ins.findings.find((f) => f.id === "winning" || f.id === "losing");
  const rows = ins.cards.filter((c) => lands || !c.land);
  const stats: Array<[string, string | number | undefined]> = [
    ["Lands by round 3", ins.avgLandsRound3],
    ["Lands by round 5", ins.avgLandsRound5],
    ["Missed land drops (rounds 1–5)", ins.avgMissedLandDrops],
    ["First spell, round", ins.avgFirstSpellRound],
    ["Commander first cast, round", ins.avgCommanderFirstCast],
    ["Commander casts per game", ins.avgCommanderCasts],
    ["Spells cast per game", ins.avgSpellsPerGame],
    ["Cards discarded per game", ins.avgDiscards],
    ["Damage dealt per game", ins.avgDamageDealt],
    ["Damage taken per game", ins.avgDamageTaken],
    ["Mulligans per game", ins.avgMulligans],
  ];
  const h3 = "font-display text-sm font-bold uppercase tracking-wide text-[var(--muted)]";
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="font-display text-2xl font-bold">
            Won {ins.wins} of {ins.games} <span className="text-[var(--muted)]">({pct(ins.winRate.rate)})</span>
          </p>
          <p className="text-sm text-[var(--muted)]">
            A fair share at this table is {pct(ins.baseline)}.{" "}
            {verdict ? (
              <span style={{ color: verdict.severity === "good" ? "var(--ok)" : "var(--bad)" }}>{verdict.id === "winning" ? "It clearly wins more than that." : "It clearly wins less than that."}</span>
            ) : (
              `Too few games to say whether it's above or below that (likely ${pct(ins.winRate.low)}–${pct(ins.winRate.high)}).`
            )}
            {ins.eliminatedBy.length > 0 && ` Knocked out most by ${name(ins.eliminatedBy[0]!.seat)}.`}
          </p>
        </div>
        {seatView.exists && !seatView.gauntlet && (
          <Link href={`/decks/${seatView.deckId}?sim=${simId}#tuning`} className="shrink-0 rounded-md bg-[var(--accent)] px-3 py-1.5 text-sm font-medium text-[var(--on-accent)]">
            Get swaps that fix these →
          </Link>
        )}
        {seatView.gauntlet && <span className="text-xs text-[var(--muted)]">Gauntlet decks are reference opponents and aren&apos;t tuned.</span>}
      </div>
      {unrecorded && (
        <p className="rounded-lg border-l-4 border-[var(--warn)] bg-[var(--panel-2)] px-3 py-2 text-sm">
          <span className="font-semibold">This deck&apos;s moves weren&apos;t recorded in this run.</span> An older version of the app
          couldn&apos;t match its name in Forge&apos;s log, so its turns, spells and damage are missing and the numbers below are wrong. That&apos;s
          fixed now: run the games again for a correct report.
        </p>
      )}
      <SampleNote games={ins.games} />

      {why && why.length > 0 && !unrecorded && <WhyItWon why={why} name={name} simId={simId} />}

      <section className="space-y-2">
        <h3 className={h3}>Worth fixing ({g.fix.length})</h3>
        {g.fix.length ? (
          <ul className="space-y-2">{g.fix.map((f) => <FindingCard key={f.id} f={f} />)}</ul>
        ) : (
          <p className="text-sm text-[var(--muted)]">The games don&apos;t point to a clear problem{ins.games < RELIABLE_GAMES ? " yet" : ""}.</p>
        )}
      </section>

      {g.early.length > 0 && (
        <section className="space-y-1">
          <h3 className={h3}>Too early to tell ({g.early.length})</h3>
          <p className="text-xs text-[var(--muted)]">Seen once or twice. Tuning ignores these unless more games confirm them.</p>
          <ul className="space-y-1 text-sm">
            {g.early.map((f) => (
              <li key={f.id} className="flex flex-wrap items-baseline gap-x-2">
                <span className="font-medium">{f.title}</span>
                <span className="text-[var(--muted)]">{f.detail.replace(/ \(few games so far: treat as a hint\)/, "")}</span>
                <HowSure f={f} />
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="grid gap-4 md:grid-cols-2">
        <div>
          <h3 className={h3}>Did the damage</h3>
          <p className="mb-1 text-xs text-[var(--muted)]">Its cards that hit opponents hardest. Keep these.</p>
          <ul className="text-sm">
            {ins.damageSources.slice(0, 6).map((d) => (
              <li key={d.card} className="flex justify-between border-b border-[var(--line)] py-0.5"><CardName name={d.card} /><span className="tabular-nums">{d.total}</span></li>
            ))}
            {!ins.damageSources.length && <li className="text-[var(--muted)]">No damage to opponents logged.</li>}
          </ul>
        </div>
        <div>
          <h3 className={h3}>What hurt it</h3>
          <p className="mb-1 text-xs text-[var(--muted)]">Opponents&apos; cards that dealt it the most damage: what its removal should answer.</p>
          <ul className="text-sm">
            {ins.threats.slice(0, 6).map((t) => (
              <li key={t.seat + t.card} className="flex justify-between gap-2 border-b border-[var(--line)] py-0.5">
                <span className="flex min-w-0 items-center gap-1.5">{t.seat > 0 && <SeatDot seat={t.seat} />}<CardName name={t.card} /></span>
                <span className="tabular-nums">{t.total}</span>
              </li>
            ))}
            {!ins.threats.length && <li className="text-[var(--muted)]">No damage taken.</li>}
          </ul>
        </div>
      </section>

      <details className="rounded-lg border border-[var(--line)] px-3 py-2">
        <summary className="cursor-pointer text-sm font-medium">All the numbers</summary>
        <div className="mt-3 space-y-4">
          {g.background.length > 0 && <ul className="space-y-2">{g.background.map((f) => <FindingCard key={f.id} f={f} />)}</ul>}
          <dl className="grid grid-cols-2 gap-x-6 gap-y-1 text-sm sm:grid-cols-3 lg:grid-cols-4">
            {stats.map(([k, v]) => (
              <div key={k} className="flex justify-between gap-2 border-b border-[var(--line)] py-0.5">
                <dt className="text-[var(--muted)]">{k}</dt>
                <dd className="tabular-nums">{v ?? "–"}</dd>
              </div>
            ))}
          </dl>
          {ins.lossReasons.length > 0 && <p className="text-sm text-[var(--muted)]">Losses: {ins.lossReasons.map((l) => `${l.reason} (${l.count})`).join(", ")}.</p>}
          <div>
            <div className="flex items-center justify-between">
              <h4 className="text-sm font-medium">Card by card ({rows.length})</h4>
              <label className="flex items-center gap-1 text-xs text-[var(--muted)]">
                <input type="checkbox" checked={lands} onChange={(e) => setLands(e.target.checked)} /> include lands
              </label>
            </div>
            <p className="text-xs text-[var(--muted)]">Forge doesn&apos;t log draws, so a card that was never cast may never have been drawn.</p>
            <table className="mt-1 w-full text-sm tabular-nums">
              <thead className="text-left text-[var(--muted)]">
                <tr className="border-b border-[var(--line)]">
                  <th className="py-1">Card</th>
                  <th className="py-1">Cast in</th>
                  <th className="py-1">Won when cast</th>
                  <th className="py-1">Avg round</th>
                  <th className="py-1">Discarded</th>
                  <th className="py-1">Damage</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((c) => (
                  <tr key={c.card} className="border-b border-[var(--line)] last:border-0">
                    <td className="py-0.5"><CardName name={c.card} /></td>
                    <td className="py-0.5">{c.land ? "–" : `${c.gamesCast} of ${ins.games}`}</td>
                    <td className="py-0.5">{c.gamesCast ? `${c.winsWhenCast} of ${c.gamesCast}` : "–"}</td>
                    <td className="py-0.5">{c.avgRound ?? "–"}</td>
                    <td className="py-0.5">{c.timesDiscarded || "–"}</td>
                    <td className="py-0.5">{c.damage || "–"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </details>
    </div>
  );
}

// ------------------------------------------------------------------ one game

interface TurnGroup {
  turn: number;
  round: number;
  seat: number;
  events: SimEvent[];
}

function groupTurns(events: SimEvent[]): { pre: SimEvent[]; turns: TurnGroup[] } {
  const pre: SimEvent[] = [];
  const turns: TurnGroup[] = [];
  for (const e of events) {
    if (e.t === "turn") turns.push({ turn: e.turn, round: e.round, seat: e.seat, events: [] });
    else if (turns.length) turns[turns.length - 1]!.events.push(e);
    else pre.push(e);
  }
  return { pre, turns };
}

function LifeChart({ log, name }: { log: GameLog; name: (s: number) => string }) {
  const W = 640;
  const H = 180;
  const pad = { l: 32, r: 8, t: 8, b: 22 };
  const rounds = Math.max(1, log.rounds);
  const maxLife = Math.max(40, ...log.stats.flatMap((s) => s.lifeByRound));
  const x = (r: number) => pad.l + ((r - 1) / Math.max(1, rounds - 1)) * (W - pad.l - pad.r);
  const y = (v: number) => pad.t + (1 - Math.max(0, v) / maxLife) * (H - pad.t - pad.b);
  return (
    <figure>
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full max-w-2xl" role="img" aria-label="Life totals by round">
        {[0, 20, 40].filter((v) => v <= maxLife).map((v) => (
          <g key={v}>
            <line x1={pad.l} x2={W - pad.r} y1={y(v)} y2={y(v)} stroke="var(--line)" />
            <text x={pad.l - 4} y={y(v) + 3} textAnchor="end" fontSize="10" fill="var(--muted)">{v}</text>
          </g>
        ))}
        {Array.from({ length: rounds }, (_, i) => i + 1)
          .filter((r) => r === 1 || r === rounds || r % 5 === 0)
          .map((r) => <text key={r} x={x(r)} y={H - 6} textAnchor="middle" fontSize="10" fill="var(--muted)">{r}</text>)}
        {log.stats.map((s) => (
          <polyline
            key={s.seat}
            fill="none"
            stroke={SEAT_COLORS[(s.seat - 1) % 4]}
            strokeWidth="2"
            points={s.lifeByRound.map((v, i) => `${x(i + 1)},${y(v)}`).join(" ")}
          >
            <title>{name(s.seat)}</title>
          </polyline>
        ))}
      </svg>
      <figcaption className="flex flex-wrap gap-x-4 text-xs text-[var(--muted)]">
        <span>Life at the end of each round</span>
        {log.stats.map((s) => (
          <span key={s.seat} className="flex items-center gap-1"><SeatDot seat={s.seat} />{name(s.seat)}</span>
        ))}
      </figcaption>
    </figure>
  );
}

function TurnLine({ g, name, detailed }: { g: TurnGroup; name: (s: number) => string; detailed: boolean }) {
  const ev = g.events;
  const lands = ev.filter((e): e is Extract<SimEvent, { t: "land" }> => e.t === "land");
  const casts = ev.filter((e): e is Extract<SimEvent, { t: "cast" }> => e.t === "cast");
  const attacks = ev.filter((e): e is Extract<SimEvent, { t: "attack" }> => e.t === "attack");
  const dmgToPlayers = new Map<number, number>();
  for (const e of ev) if (e.t === "damage" && e.toSeat) dmgToPlayers.set(e.toSeat, (dmgToPlayers.get(e.toSeat) ?? 0) + e.amount);
  const died = ev.filter((e): e is Extract<SimEvent, { t: "leave" }> => e.t === "leave" && e.to === "graveyard");
  const outs = ev.filter((e): e is Extract<SimEvent, { t: "outcome" }> => e.t === "outcome" && !e.won);
  const others = casts.filter((e) => e.seat !== g.seat);
  const parts: React.ReactNode[] = [];
  if (lands.some((l) => l.seat === g.seat)) parts.push(<span key="l">land <CardList cards={lands.filter((l) => l.seat === g.seat).map((l) => l.card)} /></span>);
  const own = casts.filter((c) => c.seat === g.seat);
  if (own.length) parts.push(<span key="c">cast <CardList cards={own.map((c) => c.card)} max={8} /></span>);
  for (const [i, a] of attacks.filter((x) => x.seat === g.seat).entries()) {
    parts.push(
      <span key={`a${i}`}>
        attacked {a.targetSeat ? name(a.targetSeat) : a.target} with <CardList cards={a.cards} max={4} />
      </span>,
    );
  }
  if (others.length) parts.push(<span key="o" className="text-[var(--muted)]">others: <CardList cards={others.map((c) => c.card)} max={4} /></span>);
  return (
    <li className="py-1 text-sm">
      <div className="flex items-start gap-2">
        <span className="mt-1"><SeatDot seat={g.seat} /></span>
        <div className="min-w-0">
          <span className="font-medium">{name(g.seat)}</span>
          <span className="text-xs text-[var(--muted)]"> · turn {g.turn}</span>
          {parts.length ? <span>: {parts.reduce<React.ReactNode[]>((acc, p, i) => (i ? [...acc, "; ", p] : [p]), [])}</span> : <span className="text-[var(--muted)]">: nothing logged</span>}
          {dmgToPlayers.size > 0 && (
            <div className="text-xs">
              {[...dmgToPlayers].map(([s, amt]) => (
                <span key={s} className="mr-3 inline-flex items-center gap-1"><SeatDot seat={s} />{name(s)} took {amt}</span>
              ))}
            </div>
          )}
          {died.length > 0 && (
            <div className="text-xs text-[var(--muted)]">To the graveyard: <CardList cards={died.map((d) => d.card)} max={6} /></div>
          )}
          {outs.map((o) => (
            <div key={o.seat} className="text-xs font-semibold text-[var(--bad)]">{name(o.seat)} lost: {o.reason}</div>
          ))}
          {detailed && (
            <ul className="mt-1 space-y-0.5 border-l border-[var(--line)] pl-2 text-xs text-[var(--muted)]">
              {ev.map((e, i) => <li key={i}>{describe(e, name)}</li>)}
            </ul>
          )}
        </div>
      </div>
    </li>
  );
}

function describe(e: SimEvent, name: (s: number) => string): React.ReactNode {
  switch (e.t) {
    case "land": return <>{name(e.seat)} played <CardName name={e.card} /></>;
    case "cast": return <>{name(e.seat)} cast <CardName name={e.card} />{e.target ? ` targeting ${e.target}` : ""}</>;
    case "activate": return <>{name(e.seat)} activated <CardName name={e.card} />{e.target ? ` targeting ${e.target}` : ""}</>;
    case "trigger": return <>{name(e.seat)}&apos;s <CardName name={e.card} /> triggered{e.target ? ` targeting ${e.target}` : ""}</>;
    case "leave": return <><CardName name={e.card} /> went to the {e.to}</>;
    case "life": return <>{name(e.seat)}: life {e.from} → {e.to}</>;
    case "damage": return <><CardName name={e.source} /> dealt {e.amount}{e.combat ? " combat" : ""} damage to {e.toSeat ? name(e.toSeat) : e.toCard}</>;
    case "attack": return <>{name(e.seat)} attacked {e.targetSeat ? name(e.targetSeat) : e.target} with {e.cards.join(", ")}</>;
    case "block": return <>{name(e.seat)} blocked {e.attacker} with {e.blockers.join(", ")}</>;
    case "discard": return <>{name(e.seat)} discarded <CardName name={e.card} /></>;
    case "mulligan": return <>{name(e.seat)} {e.text}</>;
    case "outcome": return <>{name(e.seat)} {e.won ? "won" : "lost"}: {e.reason}</>;
    default: return null;
  }
}

function GameView({ simId, game, name }: { simId: number; game: number; name: (s: number) => string }) {
  const [log, setLog] = useState<GameLog | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [detailed, setDetailed] = useState(false);
  const [round, setRound] = useState<number | "all">("all");
  useEffect(() => {
    setLog(null);
    fetchJson<{ game: GameLog }>(`/api/sims/${simId}/games/${game}`).then((j) => setLog(j.game)).catch((e: Error) => setError(e.message));
  }, [simId, game]);
  if (error) return <p className="text-sm text-[var(--bad)]">{error}</p>;
  if (!log) return <p className="text-sm text-[var(--muted)]">Loading game {game}…</p>;
  const { pre, turns } = groupTurns(log.events);
  const rounds = [...new Set(turns.map((t) => t.round))];
  const shown = round === "all" ? rounds : [round];
  return (
    <section className={`${panel} p-4 space-y-3`} id="game">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="font-semibold">
          Game {log.game}: {log.winnerSeat ? `${name(log.winnerSeat)} won` : log.timedOut ? "draw (time limit)" : "draw"} in round {log.rounds}
        </h2>
        <div className="flex items-center gap-3 text-sm">
          <label>
            Round{" "}
            <select value={round} onChange={(e) => setRound(e.target.value === "all" ? "all" : Number(e.target.value))} className="rounded border border-[var(--line)] bg-[var(--panel)] px-1 py-0.5">
              <option value="all">all</option>
              {rounds.map((r) => <option key={r} value={r}>{r}</option>)}
            </select>
          </label>
          <label className="flex items-center gap-1"><input type="checkbox" checked={detailed} onChange={(e) => setDetailed(e.target.checked)} /> every event</label>
        </div>
      </div>
      <LifeChart log={log} name={name} />
      <ul className="text-sm">
        {log.stats.map((s) => (
          <li key={s.seat} className="flex flex-wrap items-center gap-x-2">
            <SeatDot seat={s.seat} />
            <span className="font-medium">{name(s.seat)}</span>
            <span className="text-[var(--muted)]">
              {s.result === "won" ? "won" : s.result === "draw" ? "draw" : `lost in round ${s.eliminatedRound}: ${s.reason}`}
              {s.eliminatedBy?.card ? ` (last hit: ${s.eliminatedBy.card}${s.eliminatedBy.seat ? `, ${name(s.eliminatedBy.seat)}` : ""})` : ""}
              {` · ${s.landsByRound.at(-1) ?? 0} lands · ${s.casts.length} spells · commander cast ${s.commanderCasts.length}×`}
              {s.mulligans ? ` · ${s.mulligans} mulligan${s.mulligans === 1 ? "" : "s"}` : ""}
            </span>
          </li>
        ))}
      </ul>
      {pre.length > 0 && round === "all" && (
        <p className="text-xs text-[var(--muted)]">{pre.filter((e) => e.t === "mulligan").map((e, i) => <span key={i}>{i > 0 && " · "}{describe(e, name)}</span>)}</p>
      )}
      {shown.map((r) => (
        <div key={r}>
          <h3 className="mt-2 border-b border-[var(--line)] text-xs font-semibold uppercase tracking-wide text-[var(--muted)]">Round {r}</h3>
          <ul className="divide-y divide-[var(--line)]">
            {turns.filter((t) => t.round === r).map((t) => <TurnLine key={t.turn} g={t} name={name} detailed={detailed} />)}
          </ul>
        </div>
      ))}
    </section>
  );
}
