"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import type { Ranking } from "@/lib/rankings";
import { fetchJson } from "@/components/fetchJson";
import { panel } from "@/components/ui";
import { MiniRadar, WinRadar } from "@/components/WinRadar";

type Key = "rank" | "name" | "games" | "wins" | "losses" | "rate" | "edge";
const pct = (x: number) => `${Math.round(x * 100)}%`;
const edge = (r: Ranking) => r.rate - r.fair;

export default function RankingsPage() {
  const [rows, setRows] = useState<Ranking[] | null>(null);
  const [minGames, setMinGames] = useState(10);
  const [mine, setMine] = useState(false);
  const [sort, setSort] = useState<{ key: Key; desc: boolean }>({ key: "rank", desc: false });
  const [hover, setHover] = useState<number | null>(null);
  const [pending, setPending] = useState(0);
  // The two decks whose win shapes are overlaid (by deck id); empty picks the top two.
  const [pair, setPair] = useState<[number?, number?]>([]);

  useEffect(() => {
    let stop = false;
    let t: ReturnType<typeof setTimeout> | undefined;
    const load = () =>
      fetchJson<{ rankings: Ranking[]; minGames: number; pending: number }>("/api/rankings")
        .then((j) => {
          if (stop) return;
          setRows(j.rankings);
          setMinGames(j.minGames);
          setPending(j.pending);
          // Win shapes are still being read from the game logs: check back shortly.
          if (j.pending > 0) t = setTimeout(load, 3000);
        })
        .catch(() => !stop && setRows((r) => r ?? []));
    void load();
    return () => {
      stop = true;
      clearTimeout(t);
    };
  }, []);

  // Ranked decks (enough games) by win rate; ties go to the deck with more games.
  const { ranked, unranked } = useMemo(() => {
    const list = (rows ?? []).filter((r) => !mine || !r.gauntlet);
    const ranked = list.filter((r) => r.games >= minGames).sort((a, b) => b.rate - a.rate || b.games - a.games);
    return { ranked, unranked: list.filter((r) => r.games < minGames).sort((a, b) => b.games - a.games) };
  }, [rows, mine, minGames]);
  const rankOf = useMemo(() => new Map(ranked.map((r, i) => [r.deckId, i + 1])), [ranked]);

  const sorted = useMemo(() => {
    const val = (r: Ranking): number | string =>
      sort.key === "rank" ? rankOf.get(r.deckId)! : sort.key === "name" ? r.name.toLowerCase() : sort.key === "edge" ? edge(r) : r[sort.key];
    return [...ranked].sort((a, b) => {
      const x = val(a), y = val(b);
      const c = x < y ? -1 : x > y ? 1 : 0;
      return sort.desc ? -c : c;
    });
  }, [ranked, sort, rankOf]);

  const head = (key: Key, label: string, right = true) => (
    <th className={`px-3 py-2 font-medium ${right ? "text-right" : "text-left"}`} aria-sort={sort.key === key ? (sort.desc ? "descending" : "ascending") : "none"}>
      <button
        className="hover:text-[var(--ink)]"
        onClick={() => setSort((s) => ({ key, desc: s.key === key ? !s.desc : key !== "rank" && key !== "name" }))}
      >
        {label}
        {sort.key === key ? (sort.desc ? " ↓" : " ↑") : ""}
      </button>
    </th>
  );

  return (
    <main className="mx-auto max-w-5xl px-4 py-8">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold">Rankings</h1>
          <p className="mt-1 text-sm text-[var(--muted)]">
            Every deck&apos;s record across all its simulations (goldfish runs left out), ranked by win rate. A deck needs {minGames} games to be ranked.
          </p>
        </div>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={mine} onChange={(e) => setMine(e.target.checked)} />
          Only my decks (hide gauntlet opponents)
        </label>
      </div>

      {rows === null ? (
        <p className="mt-6 text-sm text-[var(--muted)]">Loading…</p>
      ) : !ranked.length && !unranked.length ? (
        <p className={`${panel} mt-6 p-4 text-sm`}>
          No simulations yet. Run some from the <Link className="underline" href="/sims">Simulations</Link> page and the decks will show up here.
        </p>
      ) : (
        <>
          {ranked.length > 0 && <Chart rows={ranked} hover={hover} setHover={setHover} />}

          {pending > 0 && <p className="mt-4 text-xs text-[var(--muted)]">Reading game logs for the win shapes: {pending} run{pending === 1 ? "" : "s"} to go. The shapes fill in as they finish.</p>}
          {ranked.length > 0 && <Shapes rows={ranked} pair={pair} setPair={setPair} />}

          {ranked.length > 0 && (
            <div className={`${panel} mt-6 overflow-x-auto`}>
              <table className="w-full text-sm tabular-nums">
                <thead className="text-xs text-[var(--muted)]">
                  <tr className="border-b border-[var(--line)]">
                    {head("rank", "#")}
                    {head("name", "Deck", false)}
                    {head("games", "Games")}
                    {head("wins", "Wins")}
                    {head("losses", "Losses")}
                    {head("rate", "Win %")}
                    {head("edge", "vs. chance")}
                    <th className="px-3 py-2 text-left font-medium">How it wins</th>
                  </tr>
                </thead>
                <tbody>
                  {sorted.map((r) => (
                    <tr
                      key={r.deckId}
                      className={`border-b border-[var(--line)] last:border-0 ${hover === r.deckId ? "bg-[var(--panel-2)]" : ""}`}
                      onMouseEnter={() => setHover(r.deckId)}
                      onMouseLeave={() => setHover(null)}
                    >
                      <td className="px-3 py-2 text-right text-[var(--muted)]">{rankOf.get(r.deckId)}</td>
                      <td className="min-w-[14rem] px-3 py-2">
                        <Link href={`/decks/${r.deckId}`} className="font-medium hover:underline">{r.name}</Link>
                        {r.gauntlet && <span className="ml-2 rounded-full border border-[var(--line)] px-2 py-0.5 text-[10px] text-[var(--muted)]">gauntlet</span>}
                        {r.commanders.length > 0 && <div className="text-xs text-[var(--muted)]">{r.commanders.join(" + ")}</div>}
                      </td>
                      <td className="px-3 py-2 text-right">{r.games}</td>
                      <td className="px-3 py-2 text-right">{r.wins}</td>
                      <td className="px-3 py-2 text-right">
                        {r.losses}
                        {r.draws > 0 && <span className="text-xs text-[var(--muted)]"> +{r.draws} drawn</span>}
                      </td>
                      <td className="px-3 py-2 text-right font-semibold" title={`Likely between ${pct(r.low)} and ${pct(r.high)} with more games`}>
                        {pct(r.rate)}
                        <div className="whitespace-nowrap text-[10px] font-normal text-[var(--muted)]">{pct(r.low)}–{pct(r.high)}</div>
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 text-right" title={`By chance alone it would win ${pct(r.fair)} of these games`}>
                        <Edge r={r} />
                      </td>
                      <td className="px-3 py-2">
                        <button type="button" className="rounded hover:bg-[var(--panel-2)]" onClick={() => setPair((p) => [r.deckId, p[0] === r.deckId ? p[1] : p[0]])} title="Show in the comparison chart">
                          <MiniRadar profile={r.winStyle} />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {unranked.length > 0 && (
            <section className="mt-6">
              <h2 className="text-sm font-semibold">Not ranked yet: fewer than {minGames} games</h2>
              <ul className="mt-2 grid gap-2 sm:grid-cols-2">
                {unranked.map((r) => (
                  <li key={r.deckId} className={`${panel} flex items-center justify-between px-3 py-2 text-sm`}>
                    <Link href={`/decks/${r.deckId}`} className="hover:underline">{r.name}</Link>
                    <span className="tabular-nums text-[var(--muted)]">
                      {r.wins}–{r.losses} in {r.games} game{r.games === 1 ? "" : "s"}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          )}

          <p className="mt-6 text-xs text-[var(--muted)]">
            Win % counts every version of a deck. The range under it is where the true rate likely sits (95%); overlapping ranges mean the order between those decks isn&apos;t settled yet. &quot;vs. chance&quot; compares the win rate with what a deck would get by luck alone at its pod sizes (25% in 4-player games).
          </p>
        </>
      )}
    </main>
  );
}

function Edge({ r }: { r: Ranking }) {
  const d = Math.round(edge(r) * 100);
  const sure = r.low > r.fair || r.high < r.fair;
  return (
    <span className={sure ? (d > 0 ? "text-[var(--ok)]" : "text-[var(--bad)]") : "text-[var(--muted)]"}>
      {d > 0 ? "▲ +" : d < 0 ? "▼ " : ""}
      {d} pts
    </span>
  );
}

/** Ranked horizontal bars: win rate, its 95% range as a whisker, and the chance rate as a tick. */
function Chart({ rows, hover, setHover }: { rows: Ranking[]; hover: number | null; setHover: (id: number | null) => void }) {
  const max = Math.min(1, Math.max(0.5, ...rows.map((r) => r.high)) + 0.05);
  const x = (v: number) => `${(v / max) * 100}%`;
  const ticks = [0, 0.25, 0.5, 0.75, 1].filter((t) => t <= max);
  return (
    <figure className={`${panel} mt-6 p-4`}>
      <figcaption className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-[var(--muted)]">
        <span className="font-semibold text-[var(--ink)]">Win rate, ranked</span>
        <span className="flex items-center gap-1"><span className="inline-block h-2.5 w-4 rounded-sm bg-[var(--accent)]" /> win %</span>
        <span className="flex items-center gap-1"><span className="inline-block h-px w-4 bg-[var(--ink)]" /> likely range</span>
        <span className="flex items-center gap-1"><span className="inline-block h-3 w-0.5 bg-[var(--muted)]" /> chance</span>
      </figcaption>
      <div className="grid grid-cols-[minmax(0,7rem)_1fr_2.5rem] sm:grid-cols-[minmax(0,12rem)_1fr_3rem] items-center gap-x-3 gap-y-1.5 text-sm">
        {rows.map((r, i) => (
          <div
            key={r.deckId}
            className="contents"
            onMouseEnter={() => setHover(r.deckId)}
            onMouseLeave={() => setHover(null)}
          >
            <Link href={`/decks/${r.deckId}`} className={`truncate text-right hover:underline ${hover === r.deckId ? "font-semibold" : ""}`} title={r.name}>
              <span className="text-[var(--muted)]">{i + 1}.</span> {r.name}
            </Link>
            <div
              className="relative h-6"
              title={`${r.name}: ${r.wins} wins, ${r.losses} losses${r.draws ? `, ${r.draws} drawn` : ""} in ${r.games} games (${pct(r.rate)}; likely ${pct(r.low)}–${pct(r.high)}; chance ${pct(r.fair)})`}
            >
              {ticks.map((t) => (
                <span key={t} className="absolute inset-y-0 w-px bg-[var(--line)]" style={{ left: x(t) }} />
              ))}
              <span
                className="absolute inset-y-1 left-0 rounded-r bg-[var(--accent)] transition-opacity"
                style={{ width: x(r.rate), opacity: hover === null || hover === r.deckId ? 1 : 0.45 }}
              />
              <span className="absolute top-1/2 h-px bg-[var(--ink)]" style={{ left: x(r.low), width: `calc(${x(r.high)} - ${x(r.low)})` }} />
              <span className="absolute top-1/2 h-2 w-px -translate-y-1/2 bg-[var(--ink)]" style={{ left: x(r.low) }} />
              <span className="absolute top-1/2 h-2 w-px -translate-y-1/2 bg-[var(--ink)]" style={{ left: x(r.high) }} />
              <span className="absolute inset-y-0 w-0.5 bg-[var(--muted)]" style={{ left: x(r.fair) }} />
            </div>
            <span className="text-right tabular-nums">{pct(r.rate)}</span>
          </div>
        ))}
        <span />
        <div className="relative h-4 text-[10px] text-[var(--muted)]">
          {ticks.map((t) => (
            <span key={t} className="absolute -translate-x-1/2" style={{ left: x(t) }}>{pct(t)}</span>
          ))}
        </div>
        <span />
      </div>
    </figure>
  );
}

/** Two decks' win shapes overlaid on one spider chart. */
function Shapes({ rows, pair, setPair }: { rows: Ranking[]; pair: [number?, number?]; setPair: (p: [number?, number?]) => void }) {
  const withWins = rows.filter((r) => r.winStyle.wins > 0);
  if (!withWins.length) return null;
  const aId = pair[0] ?? withWins[0]!.deckId;
  const bId = pair[1] === undefined ? withWins.find((r) => r.deckId !== aId)?.deckId : pair[1];
  const a = rows.find((r) => r.deckId === aId);
  const b = bId === undefined || bId === aId ? undefined : rows.find((r) => r.deckId === bId);
  const select = "max-w-[14rem] rounded border border-[var(--line)] bg-[var(--panel)] px-1 py-0.5";
  const short = (r: Ranking) => (r.name.length > 28 ? `${r.name.slice(0, 27)}…` : r.name);
  return (
    <section className={`${panel} mt-6 p-4 space-y-3`}>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="font-semibold">How they win</h2>
          <p className="text-xs text-[var(--muted)]">The share of each deck&apos;s wins from each route. Pick two decks, or click a shape in the table.</p>
        </div>
        <div className="flex flex-wrap gap-3 text-sm">
          <select aria-label="First deck" value={aId} onChange={(e) => setPair([Number(e.target.value), bId])} className={select}>
            {withWins.map((r) => <option key={r.deckId} value={r.deckId}>{r.name}</option>)}
          </select>
          <label>
            against{" "}
            <select aria-label="Second deck" value={b ? b.deckId : ""} onChange={(e) => setPair([aId, e.target.value ? Number(e.target.value) : -1])} className={select}>
              <option value="">nothing</option>
              {withWins.filter((r) => r.deckId !== aId).map((r) => <option key={r.deckId} value={r.deckId}>{r.name}</option>)}
            </select>
          </label>
        </div>
      </div>
      {a && <WinRadar series={[{ key: String(a.deckId), label: short(a), profile: a.winStyle }, ...(b ? [{ key: String(b.deckId), label: short(b), tag: "vs", profile: b.winStyle }] : [])]} />}
    </section>
  );
}
