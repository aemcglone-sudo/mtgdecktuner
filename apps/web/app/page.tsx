"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { BRACKET_PRESETS } from "@commander-tuner/core";
import { fetchJson } from "@/components/fetchJson";
import { deckNameProblem } from "@/components/DeckNameInput";
import { panel } from "@/components/ui";

interface DeckItem {
  id: number;
  name: string;
  updatedAt: string;
  commanders?: string[];
  bracketId?: string;
  gauntlet?: unknown;
  lastSim?: { id: number; games: number; wins: number; players: number; at: string };
}

const bracketName = (id?: string) => (BRACKET_PRESETS.find((p) => p.id === id) ?? BRACKET_PRESETS.find((p) => p.id === "bracket-3"))?.name.split(" · ")[0];

/** Your decks: open, rename, delete. Gauntlet decks live on the Gauntlet page. */
export default function DecksPage() {
  const [all, setAll] = useState<DeckItem[] | null>(null);
  const [q, setQ] = useState("");
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [renaming, setRenaming] = useState<{ id: number; value: string; error?: string } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = () =>
    fetchJson<{ decks: DeckItem[] }>("/api/decks")
      .then((j) => setAll(j.decks))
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

  const allShownSelected = shown.length > 0 && shown.every((d) => selected.has(d.id));
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-lg font-semibold mr-auto">My decks</h1>
        <Link href="/import" className="rounded-md border border-[var(--accent)] px-3 py-1.5 text-sm font-medium text-[var(--accent)]">Import a list</Link>
        <Link href="/build" className="rounded-md bg-[var(--accent)] px-3 py-1.5 text-sm font-medium text-[var(--on-accent)]">Build from a commander</Link>
      </div>
      {error && <p className="text-sm text-[var(--bad)]">{error}</p>}

      {all && !mine.length && (
        <section className={`${panel} p-8 text-center space-y-2`}>
          <p className="font-medium">No decks yet.</p>
          <p className="text-sm text-[var(--muted)]">Import a list you already have, or let the app build one from a commander.</p>
        </section>
      )}

      {mine.length > 0 && (
        <section className={`${panel}`}>
          <div className="flex flex-wrap items-center gap-3 border-b border-[var(--line)] px-4 py-2">
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search name or commander"
              className="w-64 max-w-full rounded border border-[var(--line)] bg-[var(--panel)] px-2 py-1 text-sm"
            />
            <span className="text-sm text-[var(--muted)]">{shown.length} deck{shown.length === 1 ? "" : "s"}</span>
            {selected.size > 0 && (
              <button onClick={() => void remove([...selected])} className="ml-auto rounded border border-[var(--bad)] px-2 py-1 text-sm text-[var(--bad)]">
                Delete selected ({selected.size})
              </button>
            )}
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-[var(--muted)]">
                <tr className="border-b border-[var(--line)]">
                  <th className="w-8 px-4 py-2">
                    <input
                      type="checkbox"
                      aria-label="Select all"
                      checked={allShownSelected}
                      onChange={(e) => setSelected(e.target.checked ? new Set(shown.map((d) => d.id)) : new Set())}
                    />
                  </th>
                  <th className="py-2">Name</th>
                  <th className="py-2">Commander</th>
                  <th className="py-2">Bracket</th>
                  <th className="py-2">Last simulation</th>
                  <th className="py-2">Updated</th>
                  <th className="px-4 py-2" />
                </tr>
              </thead>
              <tbody>
                {shown.map((d) => (
                  <tr key={d.id} className="border-b border-[var(--line)] last:border-0 hover:bg-[var(--bg)]">
                    <td className="px-4 py-2">
                      <input
                        type="checkbox"
                        aria-label={`Select ${d.name}`}
                        checked={selected.has(d.id)}
                        onChange={(e) => {
                          const next = new Set(selected);
                          if (e.target.checked) next.add(d.id);
                          else next.delete(d.id);
                          setSelected(next);
                        }}
                      />
                    </td>
                    <td className="py-2 pr-3">
                      {renaming?.id === d.id ? (
                        <div className="space-y-1">
                          <div className="flex gap-2">
                            <input
                              autoFocus
                              value={renaming.value}
                              maxLength={80}
                              onChange={(e) => setRenaming({ id: d.id, value: e.target.value })}
                              onKeyDown={(e) => {
                                if (e.key === "Enter") void saveName();
                                if (e.key === "Escape") setRenaming(null);
                              }}
                              className="w-64 rounded border border-[var(--accent)] bg-[var(--panel)] px-2 py-0.5"
                            />
                            <button onClick={() => void saveName()} className="text-[var(--accent)] hover:underline">Save</button>
                            <button onClick={() => setRenaming(null)} className="text-[var(--muted)] hover:underline">Cancel</button>
                          </div>
                          {renaming.error && <p className="text-xs text-[var(--bad)]">{renaming.error}</p>}
                        </div>
                      ) : (
                        <Link href={`/decks/${d.id}`} className="font-medium hover:underline">{d.name}</Link>
                      )}
                    </td>
                    <td className="py-2 pr-3 text-[var(--muted)]">{d.commanders?.join(" + ") ?? "–"}</td>
                    <td className="py-2 pr-3 text-[var(--muted)] whitespace-nowrap">{bracketName(d.bracketId)}</td>
                    <td className="py-2 pr-3 whitespace-nowrap tabular-nums">
                      {d.lastSim ? (
                        <Link href={`/sims/${d.lastSim.id}`} className="hover:underline">won {d.lastSim.wins} of {d.lastSim.games}</Link>
                      ) : (
                        <span className="text-[var(--muted)]">–</span>
                      )}
                    </td>
                    <td className="py-2 pr-3 text-[var(--muted)] whitespace-nowrap">{new Date(d.updatedAt).toLocaleDateString()}</td>
                    <td className="px-4 py-2 text-right whitespace-nowrap space-x-3">
                      <button onClick={() => setRenaming({ id: d.id, value: d.name })} className="text-[var(--muted)] hover:underline">Rename</button>
                      <button onClick={() => void remove([d.id])} className="text-[var(--bad)] hover:underline">Delete</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {gauntletCount > 0 && (
        <p className="text-sm text-[var(--muted)]">
          {gauntletCount} gauntlet deck{gauntletCount === 1 ? "" : "s"} (opponents you didn&apos;t build) are on the <Link className="underline" href="/gauntlet">Gauntlet</Link> page.
        </p>
      )}
    </div>
  );
}
