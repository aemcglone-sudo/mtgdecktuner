"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { BRACKET_PRESETS, DEFAULT_PRESET_ID, type PopularCommander, type TournamentDeck } from "@commander-tuner/core";
import { CardNameInput } from "@/components/CardNameInput";
import { fetchJson } from "@/components/fetchJson";
import { panel } from "@/components/ui";
import type { GauntletSource } from "@/lib/gauntlet";
import { BracketBadge, useBracketFits } from "@/components/BracketBadge";

interface DeckItem {
  id: number;
  name: string;
  updatedAt: string;
  gauntlet?: GauntletSource;
}

export default function GauntletPage() {
  const [decks, setDecks] = useState<DeckItem[]>([]);
  const [popular, setPopular] = useState<PopularCommander[]>([]);
  const [bracketId, setBracketId] = useState(DEFAULT_PRESET_ID);
  const [custom, setCustom] = useState("");
  const [tour, setTour] = useState<{ enabled: boolean; decks: TournamentDeck[]; error?: string } | null>(null);
  const [days, setDays] = useState(30);
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ tone: "ok" | "bad"; text: string } | null>(null);

  const loadDecks = () =>
    fetchJson<{ decks: DeckItem[] }>("/api/decks")
      .then((j) => setDecks(j.decks.filter((d) => d.gauntlet)))
      .catch(() => {});
  useEffect(() => {
    void loadDecks();
    fetchJson<{ commanders: PopularCommander[] }>("/api/gauntlet/popular").then((j) => setPopular(j.commanders)).catch(() => {});
  }, []);
  useEffect(() => {
    setTour(null);
    fetchJson<{ enabled: boolean; decks: TournamentDeck[]; error?: string }>(`/api/gauntlet/tournaments?days=${days}`).then(setTour).catch(() => {});
  }, [days]);

  const imp = async (key: string, body: Record<string, unknown>) => {
    setBusy(key);
    setMsg(null);
    try {
      const r = await fetchJson<{ deckId: number; name: string; unverified: string[]; note?: string }>("/api/gauntlet/import", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      setMsg({
        tone: r.unverified.length || r.note ? "bad" : "ok",
        text: `Added “${r.name}”.${r.note ? ` ${r.note}` : ""}${r.unverified.length ? ` ${r.unverified.length} card(s) could not be verified on Scryfall: ${r.unverified.slice(0, 4).join(", ")}. Fix them on the deck page before simulating.` : ""}`,
      });
      await loadDecks();
    } catch (e) {
      setMsg({ tone: "bad", text: (e as Error).message });
    } finally {
      setBusy(null);
    }
  };
  const remove = async (d: DeckItem) => {
    if (!window.confirm(`Remove “${d.name}” from the gauntlet?`)) return;
    await fetch(`/api/decks/${d.id}`, { method: "DELETE" });
    await loadDecks();
  };
  const have = new Set(decks.map((d) => d.name));
  const fits = useBracketFits(decks.map((d) => d.id));

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-lg font-semibold">Gauntlet</h1>
        <p className="text-sm text-[var(--muted)] max-w-3xl">
          Proven or representative opponents for simulated games: decks you did not build here. Every card is checked on Scryfall
          when imported. Gauntlet decks appear first when you pick opponents in a deck&apos;s “Simulated games”.
        </p>
        {msg && <p className="mt-2 text-sm" style={{ color: msg.tone === "ok" ? "var(--ok)" : "var(--bad)" }}>{msg.text}</p>}
      </div>

      <section className={`${panel} p-4 space-y-2`}>
        <h2 className="font-semibold">Your gauntlet ({decks.length})</h2>
        {decks.length > 0 && (
          <p className="text-xs text-[var(--muted)]">
            “B3 · measures B3” = the bracket it was imported as · the bracket its cards fit (Game Changers, mass land denial, extra
            turns, two-card combos). Hover a badge for the cards behind it. ⚠ means the two disagree.
          </p>
        )}
        {decks.length ? (
          <ul className="text-sm divide-y divide-[var(--line)]">
            {decks.map((d) => (
              <li key={d.id} className="flex flex-wrap items-baseline gap-x-3 py-1.5">
                <Link href={`/decks/${d.id}`} className="hover:underline font-medium">{d.name}</Link>
                <BracketBadge fit={fits[d.id]} />
                <span className="text-xs text-[var(--muted)]">
                  {d.gauntlet!.label}
                  {d.gauntlet!.record ? ` · ${d.gauntlet!.record} (W-D-L)` : ""} ·{" "}
                  <a href={d.gauntlet!.url} target="_blank" rel="noreferrer" className="underline">source</a>
                </span>
                <button onClick={() => void remove(d)} className="ml-auto text-xs text-[var(--muted)] hover:underline">Remove</button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-[var(--muted)]">Empty. Add decks below.</p>
        )}
      </section>

      <section className={`${panel} p-4 space-y-3`}>
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="font-semibold">Popular commanders: typical decks (EDHREC)</h2>
          <label className="text-sm">
            Bracket{" "}
            <select value={bracketId} onChange={(e) => setBracketId(e.target.value)} className="rounded border border-[var(--line)] bg-[var(--panel)] px-1 py-0.5">
              {BRACKET_PRESETS.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </label>
        </div>
        <p className="text-sm text-[var(--muted)]">
          EDHREC&apos;s average deck for a commander: what thousands of players run, at the chosen bracket where EDHREC has one.
          Representative rather than proven winners.
        </p>
        <div className="flex gap-2 max-w-xl">
          <CardNameInput value={custom} onChange={setCustom} placeholder="Any commander, e.g. Atraxa, Praetors' Voice" />
          <button
            disabled={!custom.trim() || !!busy}
            onClick={() => void imp(`c:${custom}`, { kind: "average", commander: custom.trim(), bracketId })}
            className="rounded bg-[var(--accent)] px-3 text-sm text-[var(--on-accent)] disabled:opacity-50 shrink-0"
          >
            {busy === `c:${custom}` ? "Adding…" : "Add"}
          </button>
        </div>
        <ul className="grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2 lg:grid-cols-3">
          {popular.map((c) => {
            // Added at this bracket (or as an all-brackets average, which is the same deck whatever bracket you pick).
            const bl = BRACKET_PRESETS.find((p) => p.id === bracketId)?.name.split(" · ")[0];
            const added = [...have].some((n) => n === `${c.name} (EDHREC average, ${bl})` || n === `${c.name} (EDHREC average, all brackets)`);
            return (
              <li key={c.slug} className="flex items-baseline gap-2">
                <span className="min-w-0 truncate">{c.name}</span>
                <span className="text-xs text-[var(--muted)] tabular-nums">{c.decks.toLocaleString()}</span>
                <button
                  disabled={!!busy || added}
                  onClick={() => void imp(`p:${c.slug}`, { kind: "average", commander: c.name, bracketId })}
                  className="ml-auto text-xs text-[var(--accent)] hover:underline disabled:text-[var(--muted)] disabled:no-underline shrink-0"
                >
                  {added ? "added" : busy === `p:${c.slug}` ? "adding…" : "add"}
                </button>
              </li>
            );
          })}
        </ul>
      </section>

      <section className={`${panel} p-4 space-y-3`}>
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="font-semibold">Tournament winners (TopDeck.gg)</h2>
          {tour?.enabled && (
            <label className="text-sm">
              Events in the last{" "}
              <select value={days} onChange={(e) => setDays(Number(e.target.value))} className="rounded border border-[var(--line)] bg-[var(--panel)] px-1 py-0.5">
                {[14, 30, 60, 90].map((d) => <option key={d} value={d}>{d} days</option>)}
              </select>
            </label>
          )}
        </div>
        <p className="text-sm text-[var(--muted)]">
          Top-4 decks from Commander events with 16+ players. Most of these events are competitive (cEDH), so expect Bracket 4–5
          power.
        </p>
        {!tour && <p className="text-sm text-[var(--muted)]">Loading…</p>}
        {tour && !tour.enabled && (
          <div className="rounded bg-[var(--bg)] p-3 text-sm">
            Needs a free TopDeck.gg API key: create one at{" "}
            <a className="underline" href="https://topdeck.gg/docs/tournaments-v2" target="_blank" rel="noreferrer">topdeck.gg (developer portal)</a>,
            then add <code>TOPDECK_API_KEY=…</code> to <code>apps/web/.env.local</code>.
          </div>
        )}
        {tour?.error && <p className="text-sm text-[var(--bad)]">{tour.error}</p>}
        {tour?.enabled && !tour.error && !tour.decks.length && <p className="text-sm text-[var(--muted)]">No events with decklists found in that period.</p>}
        {tour && tour.decks.length > 0 && (
          <table className="w-full text-sm">
            <thead className="text-left text-[var(--muted)]">
              <tr className="border-b border-[var(--line)]">
                <th className="py-1">Commander(s)</th>
                <th className="py-1">Result</th>
                <th className="py-1">Event</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {tour.decks.map((d) => {
                const key = `t:${d.tid}:${d.standing}`;
                return (
                  <tr key={key} className="border-b border-[var(--line)] last:border-0">
                    <td className="py-1">{d.commanders.join(" + ")}</td>
                    <td className="py-1 tabular-nums">#{d.standing} of {d.players} · {d.record}</td>
                    <td className="py-1">
                      <a className="hover:underline" href={d.url} target="_blank" rel="noreferrer">{d.event}</a>
                      <span className="text-xs text-[var(--muted)]"> · {d.date}</span>
                    </td>
                    <td className="py-1 text-right">
                      <button disabled={!!busy} onClick={() => void imp(key, { kind: "tournament", tid: d.tid, standing: d.standing, days })} className="text-xs text-[var(--accent)] hover:underline disabled:opacity-50">
                        {busy === key ? "adding…" : "add"}
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
        <p className="text-xs text-[var(--muted)]">
          Data provided by{" "}
          <a className="underline" href="https://topdeck.gg" target="_blank" rel="noreferrer">TopDeck.gg</a>.
        </p>
      </section>
    </div>
  );
}
