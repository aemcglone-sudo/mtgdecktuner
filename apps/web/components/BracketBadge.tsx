"use client";

import { useEffect, useState } from "react";
import type { BracketFit } from "@/lib/bracketFit";
import { fetchJson } from "./fetchJson";

/** Shared cache so several components asking about the same deck make one request. */
const cache = new Map<number, Promise<BracketFit>>();

/**
 * At most 2 measures in flight. A first measure can take ~20 s, and the browser keeps only ~6
 * connections per site: 40 at once would queue every other request (clicking to another page
 * included) behind them. Waiting ones are dropped when the page that asked goes away.
 */
const MAX_IN_FLIGHT = 2;
let inFlight = 0;
const waiting: Array<{ id: number; start: () => void; owners: Set<symbol> }> = [];
function pump() {
  while (inFlight < MAX_IN_FLIGHT && waiting.length) {
    const next = waiting.shift()!;
    inFlight++;
    next.start();
  }
}
function release(owner: symbol) {
  for (let i = waiting.length - 1; i >= 0; i--) {
    const w = waiting[i]!;
    w.owners.delete(owner);
    if (!w.owners.size) {
      waiting.splice(i, 1);
      cache.delete(w.id);
    }
  }
}

export function loadBracketFit(deckId: number, owner: symbol = Symbol("once")): Promise<BracketFit> {
  const queued = waiting.find((w) => w.id === deckId);
  if (queued) queued.owners.add(owner);
  if (!cache.has(deckId)) {
    const p = new Promise<BracketFit>((resolve, reject) => {
      waiting.push({
        id: deckId,
        owners: new Set([owner]),
        start: () =>
          fetchJson<BracketFit>(`/api/decks/${deckId}/bracket`)
            .then(resolve, reject)
            .finally(() => {
              inFlight--;
              pump();
            }),
      });
    });
    p.catch(() => cache.delete(deckId));
    cache.set(deckId, p);
    pump();
  }
  return cache.get(deckId)!;
}

export function useBracketFits(deckIds: number[]): Record<number, BracketFit | "loading" | "error"> {
  const [fits, setFits] = useState<Record<number, BracketFit | "loading" | "error">>({});
  const key = deckIds.join(",");
  useEffect(() => {
    let alive = true;
    const owner = Symbol("useBracketFits");
    for (const id of deckIds) {
      setFits((f) => (f[id] && f[id] !== "error" ? f : { ...f, [id]: "loading" }));
      loadBracketFit(id, owner)
        .then((fit) => alive && setFits((f) => ({ ...f, [id]: fit })))
        .catch(() => alive && setFits((f) => ({ ...f, [id]: "error" })));
    }
    return () => {
      alive = false;
      release(owner);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return fits;
}

export function fitTitle(fit: BracketFit): string {
  return [
    `Labeled: ${fit.labeled.name}${fit.allBrackets ? " (EDHREC average across all brackets)" : ""}`,
    `Measured from its cards: ${fit.measured.label}`,
    ...fit.measured.reasons.map((r) => `• ${r}`),
    fit.measured.spellbook ? `Commander Spellbook says: ${fit.measured.spellbook}` : "",
    fit.measured.combosUnknown ? "Combo data unavailable: the measure may be too low." : "",
  ]
    .filter(Boolean)
    .join("\n");
}

/** "B3 · measures B3", in warning color when the measure contradicts the label. Hover for the reasons. */
export function BracketBadge({ fit }: { fit: BracketFit | "loading" | "error" | undefined }) {
  if (!fit || fit === "loading") return <span className="text-xs text-[var(--muted)]">measuring…</span>;
  if (fit === "error") return <span className="text-xs text-[var(--muted)]">bracket unknown</span>;
  const color = fit.mismatch || fit.allBrackets ? "var(--warn)" : "var(--muted)";
  return (
    <span title={fitTitle(fit)} className="inline-flex items-center gap-1 whitespace-nowrap rounded border px-1.5 py-0.5 text-[11px] leading-none" style={{ color, borderColor: color }}>
      B{fit.labeled.bracket}
      {fit.allBrackets && " (all-bracket avg)"} · measures {fit.measured.label.replace("Bracket ", "B")}
      {fit.mismatch && " ⚠"}
    </span>
  );
}

/** Sentences warning that opponents don't play at your deck's power. Empty when they match. */
export function matchupWarnings(mine: BracketFit | undefined, opponents: Array<{ name: string; fit: BracketFit | undefined }>): string[] {
  const out: string[] = [];
  if (!mine) return out;
  for (const o of opponents) {
    if (!o.fit) continue;
    if (o.fit.measured.bracket !== mine.measured.bracket) {
      out.push(`${o.name} measures as ${o.fit.measured.label}; your deck measures as ${mine.measured.label}.`);
    } else if (o.fit.allBrackets) {
      out.push(`${o.name} is EDHREC's average across all brackets, so its power is a blend.`);
    }
  }
  return out;
}
