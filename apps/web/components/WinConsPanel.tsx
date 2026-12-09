"use client";

import { useEffect, useState } from "react";
import { type WinCon, cardsNamedIn } from "@commander-tuner/core";
import { TUNING_MODELS } from "@/lib/models";
import { fetchJson } from "./fetchJson";
import { CardName } from "./CardPreview";
import { Badge, panel } from "./ui";

const TONE = { strong: "ok", some: "accent", "a little": "muted" } as const;
const LABEL = { strong: "built for this", some: "partly", "a little": "a little" } as const;
const SOURCE = { app: "found by the app", claude: "Claude's idea", you: "written by you" } as const;

function KeyCards({ names }: { names: string[] }) {
  const [all, setAll] = useState(false);
  if (!names.length) return null;
  const shown = all ? names : names.slice(0, 8);
  return (
    <div className="mt-1 text-xs text-[var(--muted)]">
      Key cards (never cut):{" "}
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

function WinConCard({ w, chosen, onToggle }: { w: WinCon; chosen: boolean; onToggle: () => void }) {
  return (
    <li className={`rounded-md border p-3 ${chosen ? "border-[var(--accent)] bg-[var(--accent-soft)]" : "border-[var(--line)]"}`}>
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-semibold">{w.title}</span>
            <Badge tone={TONE[w.strength]}>{LABEL[w.strength]}</Badge>
            <span className="text-[11px] text-[var(--muted)]">{SOURCE[w.source]}</span>
          </div>
          <p className="mt-0.5 text-sm">{w.how}</p>
          <KeyCards names={w.keyCards} />
        </div>
        <button
          onClick={onToggle}
          className={`shrink-0 rounded-md px-3 py-1 text-sm ${chosen ? "border border-[var(--line)] bg-[var(--panel)]" : "bg-[var(--accent)] font-medium text-[var(--on-accent)]"}`}
        >
          {chosen ? "Remove" : "Use this"}
        </button>
      </div>
    </li>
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
  const [suggestions, setSuggestions] = useState<WinCon[] | null>(null);
  const [ideas, setIdeas] = useState<WinCon[]>([]);
  const [open, setOpen] = useState(chosen.length === 0);
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [how, setHow] = useState("");

  useEffect(() => {
    if (!open || suggestions) return;
    fetchJson<{ suggestions: WinCon[] }>(`/api/decks/${deckId}/wincons`)
      .then((r) => setSuggestions(r.suggestions))
      .catch((e: Error) => setError(e.message));
  }, [open, suggestions, deckId]);

  const isChosen = (w: WinCon) => chosen.some((c) => c.id === w.id);
  const toggle = (w: WinCon) => onSave(isChosen(w) ? chosen.filter((c) => c.id !== w.id) : [...chosen, w]);
  const named = cardsNamedIn(`${title} ${how}`, deckNames);
  const modelLabel = TUNING_MODELS.find((m) => m.id === model)?.label ?? "Claude";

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
          {open ? "Hide suggestions" : chosen.length ? "Change or add" : "Choose"}
        </button>
      </div>
      <p className="text-sm text-[var(--muted)]">
        Tuning, the deck summary and the primer aim for these, and their key cards are never cut. Forge&apos;s AI may not play your plan well, so simulated results are judged against it too.
      </p>

      {chosen.length > 0 ? (
        <ul className="mt-3 space-y-2">
          {chosen.map((w) => <WinConCard key={w.id} w={w} chosen onToggle={() => toggle(w)} />)}
        </ul>
      ) : (
        <p className="mt-3 rounded bg-[var(--bg)] p-2 text-sm">No win condition chosen yet. Until you choose, tuning guesses the plan from the cards (and simulations tend to read every deck as a combat deck).</p>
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
            <ul className="space-y-2">
              {others.map((w) => <WinConCard key={w.id} w={w} chosen={false} onToggle={() => toggle(w)} />)}
            </ul>
          </div>

          <form
            className="space-y-2 rounded-md border border-dashed border-[var(--line)] p-3"
            onSubmit={(e) => {
              e.preventDefault();
              if (!title.trim()) return;
              onSave([...chosen, { id: `you:${Date.now()}`, title: title.trim(), how: how.trim(), keyCards: named, strength: "strong", source: "you" }]);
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
    </section>
  );
}
