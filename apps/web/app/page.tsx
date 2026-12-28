"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { BRACKET_PRESETS } from "@commander-tuner/core";
import { fetchJson } from "@/components/fetchJson";
import { deckNameProblem } from "@/components/DeckNameInput";
import { ColorDots } from "@/components/DeckOverview";

interface DeckItem {
  id: number;
  name: string;
  updatedAt: string;
  commanders?: string[];
  bracketId?: string;
  gauntlet?: unknown;
  art?: string;
  colors?: string[];
  pendingSwaps?: number;
  lastSim?: { id: number; games: number; wins: number; players: number; at: string };
  /** Measured from the list: bracket 2 (1–2), 3 or 4 (4+), and the play style. */
  measured?: { bracket: number; style?: { label: string; cards: string[] } };
}

const target = (id?: string) => (BRACKET_PRESETS.find((p) => p.id === id) ?? BRACKET_PRESETS.find((p) => p.id === "bracket-3"))!.bracket;
const measuredLabel = (b: number) => (b >= 4 ? "Bracket 4+" : b === 3 ? "Bracket 3" : "Bracket 1–2");
/** The bracket chip: what the list measures, with your target in the tooltip (and the chip, when they differ). */
function bracketChip(d: DeckItem): { text: string; title: string; off: boolean } {
  const t = target(d.bracketId);
  if (!d.measured) return { text: `Bracket ${t}`, title: `Your target: Bracket ${t}. Measuring the list…`, off: false };
  const b = d.measured.bracket;
  const fits = b >= 4 ? t >= 4 : b === 3 ? t === 3 : t <= 2;
  return {
    text: fits ? measuredLabel(b) : `${measuredLabel(b)} (target ${t})`,
    title: `The list measures ${measuredLabel(b)} by Game Changers, combos, extra turns and land denial. Your target: Bracket ${t}.`,
    off: !fits,
  };
}
const pct = (x: number) => `${Math.round(x * 100)}%`;

/** Your decks as tiles with commander art, latest result and next step. Gauntlet decks live on the Gauntlet page. */
export default function DecksPage() {
  const [all, setAll] = useState<DeckItem[] | null>(null);
  const [q, setQ] = useState("");
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [renaming, setRenaming] = useState<{ id: number; value: string; error?: string } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const tries = useRef(0);
  const load = () =>
    fetchJson<{ decks: DeckItem[]; measuring?: number }>("/api/decks")
      .then((j) => {
        setAll(j.decks);
        // Decks still being measured (bracket and style): look again in a few seconds, for a few minutes at most.
        if (j.measuring && tries.current++ < 60) setTimeout(() => void load(), 5000);
      })
      .catch((e: Error) => setError(e.message));
  useEffect(() => {
    void load();
  }, []);

  const mine = (all ?? []).filter((d) => !d.gauntlet);
  const gauntletCount = (all ?? []).length - mine.length;
  const needle = q.trim().toLowerCase();
  const shown = needle ? mine.filter((d) => [d.name, ...(d.commanders ?? [])].some((s) => s.toLowerCase().includes(needle))) : mine;

  const remove = async (ids: number[]) => {
    const names = mine.filter((d) => ids.includes(d.id)).map((d) => `• ${d.name}`);
    const msg = `Delete ${ids.length === 1 ? "this deck" : `these ${ids.length} decks`}?\n\n${names.join("\n")}\n\nThis also deletes their versions, suggestions and the simulation runs they started. It can't be undone.`;
    if (!window.confirm(msg)) return;
    setError(null);
    for (const id of ids) {
      const res = await fetch(`/api/decks/${id}`, { method: "DELETE" });
      if (!res.ok && res.status !== 204) setError(`Could not delete deck ${id}.`);
    }
    setSelected(new Set());
    setSelecting(false);
    await load();
  };

  const saveName = async () => {
    if (!renaming) return;
    const taken = (all ?? []).filter((d) => d.id !== renaming.id).map((d) => d.name);
    const problem = deckNameProblem(renaming.value, taken);
    if (problem) return setRenaming({ ...renaming, error: problem });
    try {
      await fetchJson(`/api/decks/${renaming.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: renaming.value.trim() }) });
      setRenaming(null);
      await load();
    } catch (e) {
      setRenaming({ ...renaming, error: (e as Error).message });
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end gap-x-6 gap-y-3">
        <div>
          <h1 className="text-3xl font-bold">My decks</h1>
          <p className="mt-1 text-sm text-[var(--muted)]">
            {mine.length} deck{mine.length === 1 ? "" : "s"}
            {gauntletCount > 0 && (
              <>
                {" · "}
                <Link className="underline" href="/gauntlet">{gauntletCount} gauntlet opponent{gauntletCount === 1 ? "" : "s"}</Link>
              </>
            )}
          </p>
        </div>
        {mine.length > 0 && (
          <div className="ml-auto flex flex-wrap items-end gap-3">
            <label className="flex flex-col gap-1 text-xs text-[var(--muted)]">
              Search
              <input
                type="search"
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="Name or commander"
                className="w-64 max-w-full rounded-lg border border-[var(--line)] bg-[var(--panel)] px-3 py-2 text-sm text-[var(--ink)]"
              />
            </label>
            {selecting ? (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={!selected.size}
                  onClick={() => void remove([...selected])}
                  className="rounded-lg border border-[var(--bad)] px-3 py-2 text-sm text-[var(--bad)] disabled:opacity-40"
                >
                  Delete {selected.size || ""} selected
                </button>
                <button type="button" onClick={() => { setSelecting(false); setSelected(new Set()); }} className="px-2 py-2 text-sm text-[var(--muted)] hover:underline">
                  Done
                </button>
              </div>
            ) : (
              <button type="button" onClick={() => setSelecting(true)} className="rounded-lg border border-[var(--line)] px-3 py-2 text-sm text-[var(--muted)] hover:text-[var(--ink)]">
                Select
              </button>
            )}
          </div>
        )}
      </div>
      {error && <p className="text-sm text-[var(--bad)]">{error}</p>}

      <ul className="grid gap-4 [grid-template-columns:repeat(auto-fill,minmax(270px,1fr))]">
        {!all && [0, 1, 2].map((i) => <li key={i} className="h-[300px] animate-pulse rounded-2xl border border-[var(--line)] bg-[var(--panel)]" />)}
        {shown.map((d) => {
          const rate = d.lastSim ? d.lastSim.wins / d.lastSim.games : undefined;
          const next = !d.lastSim ? "Next: run games" : d.pendingSwaps ? `Next: review ${d.pendingSwaps} swap${d.pendingSwaps === 1 ? "" : "s"}` : "Next: get swaps";
          const isSel = selected.has(d.id);
          return (
            <li key={d.id} className="relative">
              {selecting && (
                <label className="absolute left-3 top-3 z-10 flex items-center gap-2 rounded-md bg-[var(--panel)] px-2 py-1 text-xs shadow">
                  <input
                    type="checkbox"
                    checked={isSel}
                    onChange={(e) => {
                      const nx = new Set(selected);
                      if (e.target.checked) nx.add(d.id);
                      else nx.delete(d.id);
                      setSelected(nx);
                    }}
                  />
                  Select
                </label>
              )}
              <div className={`flex h-full flex-col overflow-hidden rounded-2xl border bg-[var(--panel)] transition-colors ${isSel ? "border-[var(--bad)]" : "border-[var(--line)] hover:border-[var(--accent)]"}`}>
                <Link href={`/decks/${d.id}`} className="block" tabIndex={-1} aria-hidden>
                  <div className="relative h-36 bg-[var(--panel-2)]">
                    {d.art && (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={d.art} alt="" className="h-full w-full object-cover object-[center_25%]" loading="lazy" />
                    )}
                    <div className="absolute inset-0" style={{ background: "linear-gradient(180deg, transparent 45%, color-mix(in srgb, var(--panel) 90%, transparent) 100%)" }} />
                  </div>
                </Link>
                <div className="flex flex-1 flex-col gap-2 px-4 pb-4 pt-3">
                  {renaming?.id === d.id ? (
                    <div className="space-y-1">
                      <div className="flex gap-2">
                        <input
                          autoFocus
                          aria-label="New name"
                          value={renaming.value}
                          maxLength={80}
                          onChange={(e) => setRenaming({ id: d.id, value: e.target.value })}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") void saveName();
                            if (e.key === "Escape") setRenaming(null);
                          }}
                          className="min-w-0 flex-1 rounded border border-[var(--accent)] bg-[var(--panel)] px-2 py-1 text-sm"
                        />
                        <button type="button" onClick={() => void saveName()} className="text-sm text-[var(--accent)] hover:underline">Save</button>
                      </div>
                      {renaming.error && <p className="text-xs text-[var(--bad)]">{renaming.error}</p>}
                    </div>
                  ) : (
                    <div className="flex items-start gap-2">
                      <Link href={`/decks/${d.id}`} className="font-display min-w-0 flex-1 text-lg font-bold leading-snug hover:underline">{d.name}</Link>
                      {(() => {
                        const chip = bracketChip(d);
                        return <span title={chip.title} className={`mt-1 shrink-0 rounded border px-1.5 text-xs ${chip.off ? "border-[var(--warn)] text-[var(--warn)]" : "border-[var(--line)] text-[var(--muted)]"}`}>{chip.text}</span>;
                      })()}
                    </div>
                  )}
                  {d.measured?.style && (
                    <div>
                      <span title={`Play style, from the cards: ${d.measured.style.cards.join(", ")}`} className="rounded-full bg-[var(--accent-soft)] px-2.5 py-0.5 text-xs font-semibold text-[var(--ink)]">{d.measured.style.label}</span>
                    </div>
                  )}
                  <div className="flex items-center gap-2 text-sm text-[var(--muted)]">
                    <ColorDots colors={d.colors ?? []} />
                    <span className="min-w-0 truncate">{d.commanders?.join(" + ") ?? "No commander set"}</span>
                  </div>
                  <div className="mt-auto flex items-baseline gap-2 pt-1">
                    {rate !== undefined ? (
                      <>
                        <Link href={`/sims/${d.lastSim!.id}`} className="font-display text-2xl font-bold hover:underline" style={{ color: rate > 0.3 ? "var(--ok)" : rate < 0.15 ? "var(--bad)" : "var(--ink)" }}>
                          {pct(rate)}
                        </Link>
                        <span className="text-xs text-[var(--muted)]">won {d.lastSim!.wins} of {d.lastSim!.games}</span>
                      </>
                    ) : (
                      <span className="text-sm text-[var(--muted)]">Not tested yet</span>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Link href={`/decks/${d.id}`} className="rounded-md bg-[var(--accent-soft)] px-2 py-0.5 text-xs font-semibold text-[var(--ink)] hover:underline">{next}</Link>
                    <span className="ml-auto flex gap-3 text-xs">
                      <button type="button" onClick={() => setRenaming({ id: d.id, value: d.name })} className="text-[var(--muted)] hover:underline">Rename</button>
                      <button type="button" onClick={() => void remove([d.id])} className="text-[var(--bad)] hover:underline">Delete</button>
                    </span>
                  </div>
                </div>
              </div>
            </li>
          );
        })}
        {all && (
          <li>
            <Link
              href="/build"
              className="flex h-full min-h-[300px] flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-[var(--line)] p-6 text-center text-[var(--muted)] hover:border-[var(--accent)] hover:text-[var(--ink)]"
            >
              <svg aria-hidden width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M12 5v14M5 12h14" /></svg>
              <span className="font-semibold text-[var(--ink)]">New deck</span>
              <span className="text-sm">Build from a commander, or <span className="underline">import a list</span> from the New deck menu</span>
            </Link>
          </li>
        )}
      </ul>
    </div>
  );
}
