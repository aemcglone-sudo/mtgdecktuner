"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import type { DeckSummary as Saved, SummaryFacts } from "@/lib/deckSummary";
import { modelLabel as modelLabelOf } from "@/lib/models";
import { fetchJson } from "./fetchJson";
import { CardName } from "./CardPreview";
import { useAi } from "@/components/useAi";

type Section = "wins" | "gc" | "combos" | "sims";
const pct = (x: number) => `${Math.round(x * 100)}%`;
const when = (iso: string) => new Date(iso).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

function Cards({ names, sep = ", " }: { names: string[]; sep?: string }) {
  return (
    <>
      {names.map((n, i) => (
        <span key={n}>
          {i > 0 && sep}
          <CardName name={n} />
        </span>
      ))}
    </>
  );
}

/**
 * The deck primer at the top of the deck page: a few lines of prose (written by Claude once per deck
 * version and latest run, then saved), plus sections of facts the app counts itself.
 */
export function DeckSummary({ deckId, model, refreshKey }: { deckId: number; model: string; refreshKey: string }) {
  const ai = useAi();
  const [facts, setFacts] = useState<SummaryFacts | null>(null);
  const [saved, setSaved] = useState<Saved | null>(null);
  const [current, setCurrent] = useState(false);
  const [writing, setWriting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<Section | null>(null);
  const [expanded, setExpanded] = useState(false);
  // One automatic write per deck version and run in this tab, so a missing key doesn't loop.
  const tried = useRef(new Set<string>());

  const write = useCallback(
    async (auto: boolean) => {
      setWriting(true);
      setError(null);
      try {
        const r = await fetchJson<{ summary: Saved }>(`/api/decks/${deckId}/summary`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ model }) });
        setSaved(r.summary);
        setCurrent(true);
      } catch (e) {
        setError(auto ? `Summary not written: ${(e as Error).message}` : (e as Error).message);
      } finally {
        setWriting(false);
      }
    },
    [deckId, model],
  );

  useEffect(() => {
    let live = true;
    fetchJson<{ facts: SummaryFacts; summary?: Saved; current: boolean }>(`/api/decks/${deckId}/summary`)
      .then((r) => {
        if (!live) return;
        setFacts(r.facts);
        setSaved(r.summary ?? null);
        setCurrent(r.current);
        const key = `${r.facts.version}|${r.facts.sim?.runId ?? "-"}`;
        if (!r.current && !tried.current.has(key)) {
          tried.current.add(key);
          void write(true);
        }
      })
      .catch((e: Error) => live && setError(e.message));
    return () => {
      live = false;
    };
  }, [deckId, refreshKey, write]);

  if (!facts) return error ? <p className="text-sm text-[var(--bad)]">{error}</p> : <div className="h-24 animate-pulse rounded-xl border border-[var(--line)] bg-[var(--panel)]" />;

  const prose = saved?.prose;
  const gc = facts.gameChangers;
  const s = facts.sim;
  const savedModelLabel = saved ? modelLabelOf(saved.model) : "";
  const pills: Array<{ id: Section; label: string; tone?: string }> = [
    { id: "wins", label: `How it wins${prose?.winRoutes.length ? ` · ${prose.winRoutes.length}` : ""}` },
    { id: "gc", label: `Game Changers · ${gc.cards.length}${gc.cap !== null ? ` / ${gc.cap}` : ""}`, tone: gc.cap !== null && gc.cards.length > gc.cap ? "var(--bad)" : undefined },
    { id: "combos", label: `Infinite combos · ${facts.combos.length}` },
    { id: "sims", label: s ? `In simulations · won ${s.wins}/${s.games}` : "In simulations" },
  ];

  return (
    <section className="rounded-xl border border-[var(--line)] bg-[var(--panel)] px-4 py-3" aria-label="Deck summary">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h2 className="font-display text-sm font-bold uppercase tracking-wide text-[var(--muted)]">About this deck</h2>
        <span className="ml-auto text-xs text-[var(--muted)]">
          {writing ? (
            "Writing the summary…"
          ) : saved ? (
            <>
              {current ? "Written" : "Written for an earlier version"} {when(saved.createdAt)} · {savedModelLabel} ·{" "}
              <button type="button" onClick={() => void write(false)} className="text-[var(--accent)] hover:underline">
                {current ? "Rewrite" : "Update"}
              </button>
            </>
          ) : (
            <button type="button" onClick={() => void write(false)} className="text-[var(--accent)] hover:underline">
              Write summary
            </button>
          )}
        </span>
      </div>

      {prose ? (
        <p className={`mt-1 text-sm leading-relaxed ${expanded ? "" : "line-clamp-3"} ${current ? "" : "opacity-70"}`} onClick={() => setExpanded(!expanded)}>
          {prose.about}
        </p>
      ) : (
        <p className="mt-1 text-sm text-[var(--muted)]">
          {facts.commanders.join(" + ")}
          {facts.plan ? `: ${facts.plan}` : ""}
          {!writing && ` · ${ai.Name} writes a short summary here once per deck version.`}
        </p>
      )}
      {error && <p className="mt-1 text-xs text-[var(--warn)]">{error}</p>}

      <div className="mt-2 flex flex-wrap gap-1.5" role="tablist">
        {pills.map((p) => (
          <button
            key={p.id}
            type="button"
            role="tab"
            aria-selected={open === p.id}
            onClick={() => setOpen(open === p.id ? null : p.id)}
            className={`rounded-full border px-2.5 py-0.5 text-xs ${open === p.id ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--ink)]" : "border-[var(--line)] text-[var(--muted)] hover:text-[var(--ink)]"}`}
            style={p.tone ? { color: p.tone, borderColor: p.tone } : undefined}
          >
            {p.label} <span aria-hidden>{open === p.id ? "▴" : "▾"}</span>
          </button>
        ))}
      </div>

      {open === "wins" && (
        <div className="mt-3 space-y-2 text-sm">
          {prose?.winRoutes.length ? (
            prose.winRoutes.map((w) => (
              <div key={w.name}>
                <span className="font-semibold">{w.name}.</span> {w.how}
                {w.cards.length > 0 && (
                  <div className="text-xs text-[var(--muted)]">
                    Key cards: <Cards names={w.cards} />
                  </div>
                )}
              </div>
            ))
          ) : (
            <p className="text-[var(--muted)]">
              {facts.roles.wincons?.length ? (
                <>
                  Win conditions the app found: <Cards names={facts.roles.wincons} />.
                </>
              ) : (
                "The win routes appear once the summary is written."
              )}
            </p>
          )}
        </div>
      )}

      {open === "gc" && (
        <div className="mt-3 text-sm">
          {gc.cards.length ? (
            <p>
              <Cards names={gc.cards} />
            </p>
          ) : (
            <p className="text-[var(--muted)]">No Game Changers in this deck.</p>
          )}
          <p className="mt-1 text-xs text-[var(--muted)]">
            From the official Game Changers list. {gc.bracket} allows {gc.cap === null ? "any number" : gc.cap === 0 ? "none" : `up to ${gc.cap}`}.
            {gc.cap !== null && gc.cards.length > gc.cap && <span className="text-[var(--bad)]"> This deck is {gc.cards.length - gc.cap} over.</span>}
          </p>
        </div>
      )}

      {open === "combos" && (
        <div className="mt-3 space-y-2 text-sm">
          {facts.combos.length ? (
            facts.combos.map((c) => (
              <div key={c.id}>
                <Cards names={c.cards} sep=" + " />
                <span className="text-[var(--muted)]"> → {c.produces.join(", ") || "combo"}</span>{" "}
                <a href={c.url} target="_blank" rel="noreferrer" className="text-xs text-[var(--accent)] hover:underline">Spellbook ↗</a>
                <div className="text-xs text-[var(--muted)]">
                  {c.allInDeck ? "All pieces in the deck" : "Some pieces missing"}
                  {c.track && (
                    <>
                      {" · "}
                      {c.track.assembled
                        ? `Assembled in ${c.track.assembled} of ${c.track.games} games${c.track.avgRound ? ` (round ${c.track.avgRound} on average)` : ""}, won ${c.track.winsWhenAssembled} of those`
                        : `Never assembled in ${c.track.games} simulated games`}
                      {!c.track.exact && " (counts a spell piece once it was cast)"}
                    </>
                  )}
                </div>
              </div>
            ))
          ) : (
            <p className="text-[var(--muted)]">Commander Spellbook knows no infinite combos in this list.</p>
          )}
        </div>
      )}

      {open === "sims" && (
        <div className="mt-3 space-y-2 text-sm">
          {s ? (
            <>
              <p>
                Latest run (<Link href={`/sims/${s.runId}`} className="text-[var(--accent)] hover:underline">#{s.runId}</Link>): won {s.wins} of {s.games} ({pct(s.games ? s.wins / s.games : 0)}) vs {s.opponents.join(", ")}.
              </p>
              {s.story.methods.length > 0 && (
                <ul className="space-y-0.5">
                  {s.story.methods.map((m) => (
                    <li key={m.method} className="flex items-center gap-2">
                      <span className="h-1.5 rounded-full bg-[var(--accent)]" style={{ width: `${Math.max(6, m.share * 120)}px` }} aria-hidden />
                      <span>
                        {pct(m.share)} of wins by {m.method}
                        {m.detail && <span className="text-[var(--muted)]"> ({m.detail})</span>}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
              {(s.labels?.length ?? 0) > 0 && (
                <ul className="flex flex-wrap gap-1.5">
                  {s.labels!.map((l) => (
                    <li key={l.label} className="rounded-full border border-[var(--line)] px-2 py-0.5 text-xs">
                      {l.label}
                      {l.count > 1 && <span className="ml-1 text-[var(--muted)]">×{l.count}</span>}
                    </li>
                  ))}
                </ul>
              )}
              {(s.patterns?.length ?? 0) > 0 && (
                <ul className="space-y-1">
                  {s.patterns!.map((p) => (
                    <li key={p.id} className="flex gap-2">
                      <span aria-hidden className="mt-1.5 h-2 w-2 shrink-0 rounded-full" style={{ background: p.tone === "good" ? "var(--ok)" : p.tone === "bad" ? "var(--bad)" : "var(--accent)" }} />
                      <span>
                        <span className="font-medium">{p.title}.</span> <span className="text-[var(--muted)]">{p.detail}</span>
                      </span>
                    </li>
                  ))}
                </ul>
              )}
              {s.story.winCards.length > 0 && (
                <p className="text-xs text-[var(--muted)]">
                  Most life taken in wins: {s.story.winCards.slice(0, 4).map((w) => `${w.card} (${w.damage})`).join(", ")}
                </p>
              )}
              {s.knockedOutByNames.length > 0 && (
                <p className="text-xs text-[var(--muted)]">Knocked out most by: {s.knockedOutByNames.slice(0, 3).map((k) => `${k.name} (${k.count})`).join(", ")}</p>
              )}
              {prose?.simVsPlan && current && <p className="rounded-md bg-[var(--panel-2)] px-2 py-1">{prose.simVsPlan}</p>}
            </>
          ) : (
            <p className="text-[var(--muted)]">Run games to see how it really wins: the Simulate tab plays it against other decks.</p>
          )}
        </div>
      )}
    </section>
  );
}
