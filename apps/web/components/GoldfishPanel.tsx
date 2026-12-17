"use client";

import { useCallback, useEffect, useState } from "react";
import type { GoldfishGame, GoldfishReport } from "@commander-tuner/core";
import type { GoldfishSummary } from "@/lib/goldfish";
import { panel } from "./ui";
import { fetchJson } from "./fetchJson";

const pct = (x: number) => `${Math.round(x * 100)}%`;
const turnOr = (t?: number) => (t === undefined ? "—" : `turn ${t}`);
const VERDICT = { better: "var(--ok)", worse: "var(--bad)", same: "var(--muted)" } as const;

/** Goldfish speed: Forge's AI plays this deck against a land-only opponent, turn by turn, per deck version. */
export function GoldfishPanel({ deckId }: { deckId: string }) {
  const [data, setData] = useState<GoldfishSummary | null>(null);
  const [games, setGames] = useState(20);
  const [error, setError] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const load = useCallback(() => fetchJson<GoldfishSummary>(`/api/decks/${deckId}/goldfish`).then(setData).catch((e: Error) => setError(e.message)), [deckId]);
  useEffect(() => {
    void load();
  }, [load]);
  useEffect(() => {
    if (!data?.running) return;
    const t = setInterval(() => void load(), 4000);
    return () => clearInterval(t);
  }, [data?.running, load]);

  const start = async () => {
    setStarting(true);
    setError(null);
    try {
      await fetchJson(`/api/decks/${deckId}/goldfish`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ games }) });
      await load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setStarting(false);
    }
  };

  const cur = data?.current?.report;
  // Under 20 games a side, a goldfish difference is a hint, not a finding.
  const few = !!cur && !!data?.previous && Math.min(cur.games, data.previous.report.games) < 20;
  return (
    <section className={`${panel} space-y-4 p-4`} aria-label="Goldfish turn log">
      <div className="flex flex-wrap items-start gap-3">
        <div className="min-w-0 flex-1">
          <h2 className="font-semibold">Goldfish turn log</h2>
          <p className="text-sm text-[var(--muted)]">
            Forge&apos;s AI plays this deck alone against an opponent that only plays lands: how fast it develops and kills, turn by turn,
            with nothing in the way. Turn numbers are <i>your</i> turns. Each deck version keeps its own results, so you can see what a
            change did.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <select value={games} onChange={(e) => setGames(Number(e.target.value))} className="rounded border border-[var(--line)] bg-[var(--panel)] px-1 py-1 text-sm" aria-label="Goldfish games">
            {[10, 20, 40].map((n) => <option key={n} value={n}>{n} games</option>)}
          </select>
          <button disabled={starting || !!data?.running} onClick={() => void start()} className="rounded-md bg-[var(--accent)] px-3 py-1.5 text-sm font-semibold text-[var(--on-accent)] disabled:opacity-50">
            {data?.running ? `Goldfishing… ${data.running.games}/${data.running.of}` : starting ? "Starting…" : data?.current ? "Run more games" : "Goldfish this version"}
          </button>
        </div>
      </div>
      {error && <p className="text-sm text-[var(--bad)]">{error}</p>}
      {data && !cur && !data.running && (
        <p className="text-sm text-[var(--muted)]">
          {data.previous ? `No goldfish games for this version yet (the last tested version has ${data.previous.report.games}). Run some to compare.` : "No goldfish games yet."}
        </p>
      )}
      {cur && <Headline r={cur} />}
      {data?.changes && data.previous && cur && (
        <div className="rounded bg-[var(--bg)] p-3 text-sm">
          <div className="mb-1 font-medium">
            Compared with the version tested before ({data.previous.report.games} games) <span className="font-normal text-[var(--muted)]">· this version: {cur.games} games</span>
          </div>
          {data.diff && (data.diff.added.length > 0 || data.diff.removed.length > 0) && (
            <p className="mb-2 text-xs text-[var(--muted)]">
              {data.diff.added.length > 0 && <>Added {data.diff.added.join(", ")}. </>}
              {data.diff.removed.length > 0 && <>Removed {data.diff.removed.join(", ")}.</>}
            </p>
          )}
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-[var(--muted)]">
              <tr><th className="font-normal">Measure</th><th className="font-normal">Before</th><th className="font-normal">Now</th><th /></tr>
            </thead>
            <tbody>
              {data.changes.map((c) => (
                <tr key={c.metric}>
                  <td className="py-0.5">{c.metric}</td>
                  <td className="tabular-nums">{c.before}</td>
                  <td className="tabular-nums">{c.after}</td>
                  <td className="text-xs font-semibold" style={{ color: few ? "var(--muted)" : VERDICT[c.verdict] }}>{c.verdict === "same" ? "about the same" : few ? `${c.verdict}?` : c.verdict}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {few && <p className="mt-1 text-xs text-[var(--muted)]">Fewer than 20 games on a side: treat these as hints (marked “?”). Run more games to firm them up.</p>}
        </div>
      )}
      {cur && <ByTurn r={cur} />}
      {cur && <Games games={cur.perGame} />}
    </section>
  );
}

function Headline({ r }: { r: GoldfishReport }) {
  const stat = (label: string, value: string, sub?: string) => (
    <div className="rounded bg-[var(--bg)] px-3 py-2">
      <div className="text-xs text-[var(--muted)]">{label}</div>
      <div className="text-lg font-semibold tabular-nums">{value}</div>
      {sub && <div className="text-xs text-[var(--muted)]">{sub}</div>}
    </div>
  );
  const by8 = r.killBy.find((k) => k.turn === 8)?.share ?? 0;
  return (
    <>
      <div className="grid gap-2 sm:grid-cols-4">
        {stat("Median kill", turnOr(r.medianKill), `killed in ${r.kills} of ${r.games} games`)}
        {stat("Dead by turn 8", pct(by8))}
        {stat("Commander out", turnOr(r.medianCommander), `cast in ${r.commanderCast} of ${r.games}`)}
        {stat("Missed land drops", String(r.missedDrops), `turns 1–5, avg · ${r.mulligans} mulligans`)}
      </div>
      <div>
        <div className="mb-1 text-xs text-[var(--muted)]">Goldfish dead by your turn…</div>
        <div className="flex items-end gap-1">
          {r.killBy.map((k) => (
            <div key={k.turn} className="flex w-10 flex-col items-center gap-0.5 text-[11px] tabular-nums">
              <span>{pct(k.share)}</span>
              <div className="w-6 rounded-t bg-[var(--accent)]" style={{ height: `${Math.max(2, k.share * 56)}px` }} />
              <span className="text-[var(--muted)]">T{k.turn}</span>
            </div>
          ))}
        </div>
      </div>
      {r.damageBy.length > 0 && (
        <p className="text-sm">
          <span className="text-[var(--muted)]">Damage dealers: </span>
          {r.damageBy.map((d) => `${d.card} (${d.damage})`).join(", ")}
        </p>
      )}
    </>
  );
}

function ByTurn({ r }: { r: GoldfishReport }) {
  return (
    <div className="overflow-x-auto">
      <div className="mb-1 text-sm font-medium">Average game, turn by turn</div>
      <table className="w-full min-w-[520px] text-sm">
        <thead className="text-left text-xs text-[var(--muted)]">
          <tr>
            <th className="font-normal">Your turn</th>
            <th className="font-normal" title="Lands you played so far (a land fetched by a fetch land isn't counted)">Lands played</th>
            <th className="font-normal">Mana spent</th>
            <th className="font-normal">Spells</th>
            <th className="font-normal">Damage so far</th>
            <th className="font-normal">Most common plays</th>
          </tr>
        </thead>
        <tbody>
          {r.byTurn.map((t) => (
            <tr key={t.turn} className="border-t border-[var(--line)]">
              <td className="py-1 tabular-nums">
                {t.turn}
                {t.games < r.games && <span className="ml-1 text-xs text-[var(--muted)]" title="Lands, mana and spells on this row average only the games still going">({t.games} of {r.games} games)</span>}
              </td>
              <td className="tabular-nums">{t.lands}</td>
              <td className="tabular-nums">{t.manaSpent}</td>
              <td className="tabular-nums">{t.spells}</td>
              <td className="tabular-nums">{t.damage} / 40</td>
              <td className="text-xs text-[var(--muted)]">{r.commonPlays.find((c) => c.turn === t.turn)?.cards.map((c) => `${c.card} ${pct(c.share)}`).join(", ") ?? ""}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Games({ games }: { games: GoldfishGame[] }) {
  const [open, setOpen] = useState<number | null>(null);
  return (
    <div>
      <div className="mb-1 text-sm font-medium">Each game</div>
      <ul className="space-y-1">
        {games.map((g) => (
          <li key={g.game} className="rounded border border-[var(--line)]">
            <button onClick={() => setOpen(open === g.game ? null : g.game)} className="flex w-full flex-wrap items-center gap-x-3 px-3 py-1.5 text-left text-sm" aria-expanded={open === g.game}>
              <span className="font-medium">Game {g.game}</span>
              <span className="text-[var(--muted)]">{g.onPlay ? "on the play" : "on the draw"}{g.mulligans ? ` · ${g.mulligans} mulligan${g.mulligans > 1 ? "s" : ""}` : ""}</span>
              <span>{g.killTurn !== undefined ? `killed on turn ${g.killTurn}` : "no kill"}</span>
              <span className="text-[var(--muted)]">{g.commanderTurn === undefined ? "commander not cast" : `commander on turn ${g.commanderTurn}`}</span>
              <span className="ml-auto text-xs text-[var(--accent)]">{open === g.game ? "Hide" : "Turn log"}</span>
            </button>
            {open === g.game && (
              <ol className="space-y-1 border-t border-[var(--line)] px-3 py-2 text-sm">
                {g.turns.map((t) => (
                  <li key={t.turn} className="grid grid-cols-[4.5rem_minmax(0,1fr)_auto] gap-2">
                    <span className="tabular-nums text-[var(--muted)]">Turn {t.turn}</span>
                    <span>
                      {t.lands.length > 0 && <>Land: {t.lands.join(", ")}. </>}
                      {t.casts.length > 0 && <>Cast: {t.casts.map((c) => `${c.card} (${c.mv})`).join(", ")}. </>}
                      {t.activations.length > 0 && <>Activated: {[...new Set(t.activations)].join(", ")}. </>}
                      {t.attackers.length > 0 && <>Attacked with {t.attackers.length}. </>}
                      {!t.lands.length && !t.casts.length && !t.activations.length && !t.attackers.length && <span className="text-[var(--muted)]">Nothing.</span>}
                    </span>
                    <span className="text-right text-xs tabular-nums text-[var(--muted)]">
                      {t.landsInPlay} land{t.landsInPlay === 1 ? "" : "s"} played · {t.manaSpent} mana{t.damage ? ` · ${t.damage} damage` : ""} · goldfish at {Math.max(0, t.goldfishLife)}
                    </span>
                  </li>
                ))}
              </ol>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
