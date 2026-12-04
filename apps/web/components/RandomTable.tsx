"use client";

import { useCallback, useEffect, useState } from "react";
import type { PoolDeck } from "@/lib/randomTable";
import { fetchJson } from "./fetchJson";
import { readNdjson } from "./ndjson";
import { ProgressBar } from "./ProgressBar";

interface TableResponse {
  pending: number;
  total: number;
  table: PoolDeck[];
  mine: number;
  same: number;
  near: number;
  skipped: number;
}

const bracketName = (b: number) => (b <= 2 ? "Bracket 1–2" : b === 3 ? "Bracket 3" : "Bracket 4+");

/**
 * "Walk into a game store": the app seats three random opponents from the Gauntlet whose measured
 * power is near this deck's. Shuffle for another table; fill the pool with popular decks when it's thin.
 */
export function RandomTable({ deckId, onTable }: { deckId: string; onTable: (ids: number[]) => void }) {
  const [data, setData] = useState<TableResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filling, setFilling] = useState<{ pct: number; stage: string } | null>(null);
  const [filled, setFilled] = useState<{ added: string[]; skipped: Array<{ name: string; reason: string }> } | null>(null);

  const deal = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const r = await fetchJson<TableResponse>(`/api/decks/${deckId}/random-table`);
      setData(r);
      onTable(r.table.map((d) => d.id));
    } catch (e) {
      setError((e as Error).message);
      onTable([]);
    } finally {
      setLoading(false);
    }
  }, [deckId, onTable]);

  useEffect(() => {
    void deal();
  }, [deal]);
  // Opponents not measured yet are measured in the background: deal again until they're all done.
  useEffect(() => {
    if (!data?.pending) return;
    const t = setTimeout(() => void deal(), 3000);
    return () => clearTimeout(t);
  }, [data, deal]);

  const fill = async () => {
    setFilling({ pct: 0, stage: "Starting" });
    setFilled(null);
    setError(null);
    try {
      const res = await fetch(`/api/decks/${deckId}/random-table/fill`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ count: 12 }) });
      const out = await readNdjson<{ added: string[]; skipped: Array<{ name: string; reason: string }> }>(res, setFilling);
      if (out.error) throw new Error(out.error);
      setFilled(out);
      await deal();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setFilling(null);
    }
  };

  const available = data ? data.same + data.near : 0;
  return (
    <div className="space-y-2 rounded-lg border border-[var(--line)] p-3">
      {loading && !data && <p className="text-[var(--muted)]">Checking the opponents&apos; power…</p>}
      {data && data.pending > 0 && (
        <ProgressBar pct={((data.total - data.pending) / Math.max(1, data.total)) * 100} stage={`Measuring opponents' power: ${data.total - data.pending} of ${data.total} done (only the first time; it's saved)`} />
      )}
      {data && (
        <>
          <p className="text-xs text-[var(--muted)]">
            Your deck measures as <span className="font-medium text-[var(--ink)]">{bracketName(data.mine)}</span>. The pool has {data.same} opponent
            {data.same === 1 ? "" : "s"} at that power and {data.near} one bracket away
            {data.skipped ? ` (${data.skipped} more ${data.skipped === 1 ? "is" : "are"} too far in power or ${data.skipped === 1 ? "has" : "have"} unverified cards)` : ""}.
          </p>
          {data.table.length ? (
            <ul className="space-y-1">
              {data.table.map((d, i) => (
                <li key={d.id} className="flex flex-wrap items-baseline gap-x-2">
                  <span className="text-xs text-[var(--muted)]">Seat {i + 2}</span>
                  <a href={`/decks/${d.id}`} className="font-medium hover:underline">{d.name}</a>
                  <span className="text-xs text-[var(--muted)]">
                    {bracketName(d.measured)} · {d.source === "topdeck" ? "tournament deck" : "EDHREC average"}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-[var(--warn)]">No opponents near your deck&apos;s power yet. Fill the pool to add some.</p>
          )}
          {data.table.length > 0 && data.table.length < 3 && <p className="text-xs text-[var(--warn)]">Only {data.table.length} found, so this table has fewer than four players.</p>}
          <div className="flex flex-wrap items-center gap-3">
            <button type="button" onClick={() => void deal()} disabled={loading || !!filling || available === 0} className="rounded border border-[var(--line)] px-3 py-1 hover:border-[var(--accent)] disabled:opacity-50">
              {loading ? "Shuffling…" : "Shuffle: a different table"}
            </button>
            <button type="button" onClick={() => void fill()} disabled={!!filling} className="text-[var(--accent)] hover:underline disabled:opacity-50">
              {available < 8 ? "Fill the pool" : "Add more opponents"} (12 popular decks at your bracket)
            </button>
          </div>
        </>
      )}
      {filling && (
        <div className="space-y-1">
          <ProgressBar pct={filling.pct} stage={filling.stage} />
          <p className="text-xs text-[var(--muted)]">Each deck is imported from EDHREC and its cards checked on Scryfall: a few minutes in all.</p>
        </div>
      )}
      {filled && (
        <p className="text-xs text-[var(--muted)]">
          Added {filled.added.length} to the Gauntlet{filled.added.length ? `: ${filled.added.slice(0, 4).join(", ")}${filled.added.length > 4 ? "…" : ""}` : ""}.
          {filled.skipped.length > 0 && ` Skipped ${filled.skipped.length} (${filled.skipped.slice(0, 2).map((x) => `${x.name}: ${x.reason}`).join("; ")}).`}
        </p>
      )}
      {error && <p className="text-[var(--bad)]">{error}</p>}
    </div>
  );
}
