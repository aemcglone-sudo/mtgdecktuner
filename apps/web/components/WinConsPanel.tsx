"use client";

import { useEffect, useState } from "react";
import { type WinCon, cardsNamedIn, protectedByWinCon } from "@commander-tuner/core";
import { fetchJson } from "./fetchJson";
import type { NearComboView } from "@/lib/nearCombos";
import { CardName } from "./CardPreview";
import { Badge, panel } from "./ui";
import { useAi } from "@/components/useAi";

const TONE = { strong: "ok", some: "accent", "a little": "muted" } as const;
const LABEL = { strong: "built for this", some: "partly", "a little": "a little" } as const;
const SOURCE = { app: "found by the app", claude: "the AI's idea", you: "written by you" } as const;

function KeyCards({ names, label = "Key cards (never cut)" }: { names: string[]; label?: string }) {
  const [all, setAll] = useState(false);
  if (!names.length) return null;
  const shown = all ? names : names.slice(0, 8);
  return (
    <div className="mt-1 text-xs text-[var(--muted)]">
      {label}:{" "}
      {shown.map((n, i) => (
        <span key={n}>
          {i > 0 && ", "}
          <CardName name={n} />
        </span>
      ))}
      {names.length > shown.length && (
        <button className="ml-1 underline" onClick={() => setAll(true)}>
          +{names.length - shown.length} more
        </button>
      )}
    </div>
  );
}

function WinConCard({ w, chosen, rank, isFirst, onToggle, onPrimary }: { w: WinCon; chosen: boolean; rank?: "primary" | "backup"; isFirst?: boolean; onToggle: () => void; onPrimary?: () => void }) {
  const kept = rank === "backup" ? protectedByWinCon(w, false) : w.keyCards;
  const trimmable = w.keyCards.filter((n) => !kept.includes(n));
  return (
    <li className={`rounded-md border p-3 ${rank === "primary" ? "border-2 border-[var(--accent)] bg-[var(--accent-soft)]" : chosen ? "border-[var(--accent)]" : "border-[var(--line)]"}`}>
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            {rank && (
              <span className={`rounded px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide ${rank === "primary" ? "bg-[var(--accent)] text-[var(--on-accent)]" : "bg-[var(--bg)] text-[var(--muted)]"}`}>
                {rank === "primary" ? "Primary" : "Backup"}
              </span>
            )}
            {rank && <span className="text-[11px] text-[var(--muted)]">{w.kind === "strategy" ? "strategy" : "way to close"}</span>}
            <span className="font-semibold">{w.title}</span>
            <Badge tone={TONE[w.strength]}>{LABEL[w.strength]}</Badge>
            <span className="text-[11px] text-[var(--muted)]">{SOURCE[w.source]}</span>
          </div>
          <p className="mt-0.5 text-sm">
            {w.how}
            {w.url && (
              <>
                {" "}
                <a href={w.url} target="_blank" rel="noreferrer" className="whitespace-nowrap text-[var(--accent)] hover:underline">
                  How it works on Commander Spellbook ↗
                </a>
              </>
            )}
          </p>
          <KeyCards names={kept} />
          {trimmable.length > 0 && <KeyCards names={trimmable} label="Supporting cards (a backup's may be trimmed to make room for the primary)" />}
        </div>
        {onPrimary && (
          <button onClick={onPrimary} className="shrink-0 rounded-md border border-[var(--line)] bg-[var(--panel)] px-3 py-1 text-sm">
            Make primary
          </button>
        )}
        <button
          onClick={onToggle}
          className={`shrink-0 rounded-md px-3 py-1 text-sm ${chosen ? "border border-[var(--line)] bg-[var(--panel)]" : "bg-[var(--accent)] font-medium text-[var(--on-accent)]"}`}
        >
          {chosen ? "Remove" : isFirst ? "Use as primary" : "Add as backup"}
        </button>
      </div>
    </li>
  );
}

/** Combos the deck is one card away from (Commander Spellbook), loaded when opened. */
function NearCombos({ deckId }: { deckId: number }) {
  const [open, setOpen] = useState(false);
  const [list, setList] = useState<NearComboView[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!open || list) return;
    fetchJson<{ nearCombos: NearComboView[] }>(`/api/decks/${deckId}/near-combos`)
      .then((r) => setList(r.nearCombos))
      .catch((e: Error) => setError(e.message));
  }, [open, list, deckId]);
  return (
    <details className="mt-4 rounded-md border border-[var(--line)] p-3" onToggle={(e) => setOpen((e.target as HTMLDetailsElement).open)}>
      <summary className="cursor-pointer text-sm font-semibold">
        One card away <span className="font-normal text-[var(--muted)]">· combos from Commander Spellbook that one more card would complete</span>
      </summary>
      <p className="mt-2 text-xs text-[var(--muted)]">
        Ranked by how much of your deck (and your primary plan) each one uses. When you tune, the cards that fit your bracket and colors are offered to Claude, which adds one only if it fits the plan.
      </p>
      {error && <p className="mt-2 text-sm text-[var(--bad)]">{error}</p>}
      {open && !list && !error && <p className="mt-2 text-sm text-[var(--muted)]">Asking Commander Spellbook…</p>}
      {list && list.length === 0 && <p className="mt-2 text-sm text-[var(--muted)]">No combos one card away.</p>}
      {list && list.length > 0 && (
        <ul className="mt-2 space-y-2">
          {list.map(({ combo, add, problem }) => (
            <li key={combo.id} className="rounded-md border border-[var(--line)] p-2.5 text-sm">
              <div className="flex flex-wrap items-baseline gap-x-2">
                <span className="font-medium">
                  {combo.cards.map((n, i) => (
                    <span key={n}>
                      {i > 0 && " + "}
                      {n === add ? <b className="text-[var(--accent)]">{n}</b> : <CardName name={n} />}
                    </span>
                  ))}
                </span>
                <a href={combo.url} target="_blank" rel="noreferrer" className="text-xs text-[var(--accent)] hover:underline">
                  Commander Spellbook ↗
                </a>
              </div>
              <div className="text-xs text-[var(--muted)]">
                {combo.produces.slice(0, 3).join(", ")}
                {combo.requires.length ? ` · also needs ${combo.requires.join(", ")}` : ""}
                {combo.popularity ? ` · in ${combo.popularity.toLocaleString()} decks on EDHREC` : ""}
              </div>
              <div className="mt-1 text-xs">
                Missing: <CardName name={add} />
                {problem ? <span className="ml-2 text-[var(--bad)]">can&apos;t add here: {problem}</span> : <span className="ml-2 text-[var(--ok)]">fits this deck&apos;s rules</span>}
              </div>
            </li>
          ))}
        </ul>
      )}
    </details>
  );
}

/**
 * How the deck wins: the app reads the cards and suggests win conditions (Claude can add more); you
 * pick one or more, or write your own. Tuning, the deck summary and the primer follow your choice,
 * and the key cards are never cut.
 */
export function WinConsPanel({
  deckId,
  chosen,
  deckNames,
  model,
  onSave,
}: {
  deckId: number;
  chosen: WinCon[];
  deckNames: string[];
  model: string;
  onSave: (winCons: WinCon[]) => void;
}) {
  const ai = useAi();
  const [suggestions, setSuggestions] = useState<WinCon[] | null>(null);
  const [ideas, setIdeas] = useState<WinCon[]>([]);
  const [open, setOpen] = useState(chosen.length === 0);
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [how, setHow] = useState("");

  useEffect(() => {
    if (suggestions) return;
    fetchJson<{ suggestions: WinCon[] }>(`/api/decks/${deckId}/wincons`)
      .then((r) => setSuggestions(r.suggestions))
      .catch((e: Error) => setError(e.message));
  }, [suggestions, deckId]);

  const isChosen = (w: WinCon) => chosen.some((c) => c.id === w.id);
  const toggle = (w: WinCon) => onSave(isChosen(w) ? chosen.filter((c) => c.id !== w.id) : [...chosen, w]);
  const named = cardsNamedIn(`${title} ${how}`, deckNames);
  const modelLabel = ai.models.find((m) => m.id === model)?.label ?? ai.Name;

  const askClaude = async () => {
    setAsking(true);
    setError(null);
    try {
      const r = await fetchJson<{ suggestions: WinCon[] }>(`/api/decks/${deckId}/wincons`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ model }) });
      setIdeas(r.suggestions);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setAsking(false);
    }
  };

  const others = [...(suggestions ?? []), ...ideas].filter((w) => !isChosen(w));

  return (
    <section className={`${panel} p-4`} id="wincons">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-lg font-semibold">How this deck wins</h2>
        <button onClick={() => setOpen(!open)} className="text-sm text-[var(--accent)] hover:underline">
          {open ? "Hide suggestions" : chosen.length ? "Change the strategy or write your own" : "Choose"}
        </button>
      </div>
      <p className="text-sm text-[var(--muted)]">
        Pick one <b>primary</b> plan, usually the deck&apos;s strategy, plus backups if you like (a combo or another way to close). Tuning builds toward the primary and never cuts its key cards; backups stay possible (their finishers are kept) but get no new cards. Forge&apos;s AI may not play your plan well, so simulation evidence never counts these cards against the deck.
      </p>

      {chosen.length > 0 ? (
        <ul className="mt-3 space-y-2">
          {chosen.map((w, i) => (
            <WinConCard
              key={w.id}
              w={w.url ? w : { ...w, url: suggestions?.find((x) => x.id === w.id)?.url }}
              chosen
              rank={i === 0 ? "primary" : "backup"}
              onToggle={() => toggle(w)}
              onPrimary={i > 0 ? () => onSave([w, ...chosen.filter((c) => c.id !== w.id)]) : undefined}
            />
          ))}
        </ul>
      ) : (
        <p className="mt-3 rounded bg-[var(--bg)] p-2 text-sm">No win condition chosen yet. Until you choose, tuning guesses the plan from the cards (and simulations tend to read every deck as a combat deck).</p>
      )}

      {chosen.length > 0 && !open && suggestions && others.some((w) => w.kind !== "strategy") && (
        <div className="mt-4">
          <h4 className="mb-1 text-xs font-semibold uppercase tracking-wide text-[var(--muted)]">
            Ways to close the game <span className="font-normal normal-case tracking-normal">· combos, alternate wins and combat: add any as a backup</span>
          </h4>
          <ul className="space-y-2">
            {others.filter((w) => w.kind !== "strategy").map((w) => <WinConCard key={w.id} w={w} chosen={false} onToggle={() => toggle(w)} />)}
          </ul>
        </div>
      )}

      {open && (
        <div className="mt-4 space-y-4">
          <div>
            <div className="mb-1 flex flex-wrap items-center gap-3">
              <h3 className="text-sm font-semibold">Suggestions from your cards</h3>
              <button onClick={() => void askClaude()} disabled={asking} className="rounded-md border border-[var(--line)] px-2.5 py-1 text-xs disabled:opacity-50">
                {asking ? `${modelLabel} is reading the list…` : `Ask ${modelLabel} for more ideas`}
              </button>
            </div>
            {error && <p className="text-sm text-[var(--bad)]">{error}</p>}
            {!suggestions && !error && <p className="text-sm text-[var(--muted)]">Reading the cards…</p>}
            {suggestions && others.length === 0 && <p className="text-sm text-[var(--muted)]">{chosen.length ? "You've chosen every suggestion." : "The app found no clear win condition in the card text. Ask Claude, or write your own below."}</p>}
            {[
              { label: "The deck's strategy", note: "what it's built to do every game, and how that wins", items: others.filter((w) => w.kind === "strategy") },
              { label: "Ways to close the game", note: "combos, alternate wins and combat: good backups", items: others.filter((w) => w.kind !== "strategy") },
            ]
              .filter((g) => g.items.length)
              .map((g) => (
                <div key={g.label} className="mt-3">
                  <h4 className="mb-1 text-xs font-semibold uppercase tracking-wide text-[var(--muted)]">
                    {g.label} <span className="font-normal normal-case tracking-normal">· {g.note}</span>
                  </h4>
                  <ul className="space-y-2">
                    {g.items.map((w) => <WinConCard key={w.id} w={w} chosen={false} isFirst={chosen.length === 0} onToggle={() => toggle(w)} />)}
                  </ul>
                </div>
              ))}
          </div>

          <form
            className="space-y-2 rounded-md border border-dashed border-[var(--line)] p-3"
            onSubmit={(e) => {
              e.preventDefault();
              if (!title.trim()) return;
              onSave([...chosen, { id: `you:${Date.now()}`, title: title.trim(), how: how.trim(), keyCards: named, finishers: named, strength: "strong", source: "you" }]);
              setTitle("");
              setHow("");
            }}
          >
            <h3 className="text-sm font-semibold">Write your own</h3>
            <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Name, e.g. Approach chain into Thassa's Oracle" className="w-full rounded border border-[var(--line)] bg-[var(--bg)] px-2 py-1 text-sm" />
            <textarea
              value={how}
              onChange={(e) => setHow(e.target.value)}
              rows={3}
              placeholder="How it works. Name the cards it needs and they'll be protected, e.g. Cast Sphinx's Approach to fill the graveyard, exile four to fetch Sphinxes; Unesh mills me; win with Thassa's Oracle."
              className="w-full rounded border border-[var(--line)] bg-[var(--bg)] px-2 py-1 text-sm"
            />
            <div className="flex flex-wrap items-center gap-3">
              <button disabled={!title.trim()} className="rounded-md bg-[var(--accent)] px-3 py-1 text-sm font-medium text-[var(--on-accent)] disabled:opacity-40">Add</button>
              <span className="text-xs text-[var(--muted)]">{named.length ? `Protects: ${named.join(", ")}` : "Name cards from the deck to protect them."}</span>
            </div>
          </form>
        </div>
      )}
      <NearCombos deckId={deckId} />
    </section>
  );
}
