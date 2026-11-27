"use client";

import { useEffect, useState } from "react";
import type { BracketFit } from "@/lib/bracketFit";
import { fetchJson } from "./fetchJson";

/** Shared cache so several components asking about the same deck make one request. */
const cache = new Map<number, Promise<BracketFit>>();
export function loadBracketFit(deckId: number): Promise<BracketFit> {
  if (!cache.has(deckId)) {
    const p = fetchJson<BracketFit>(`/api/decks/${deckId}/bracket`);
    p.catch(() => cache.delete(deckId));
    cache.set(deckId, p);
  }
  return cache.get(deckId)!;
}

export function useBracketFits(deckIds: number[]): Record<number, BracketFit | "loading" | "error"> {
  const [fits, setFits] = useState<Record<number, BracketFit | "loading" | "error">>({});
  const key = deckIds.join(",");
  useEffect(() => {
    let alive = true;
    for (const id of deckIds) {
      setFits((f) => (f[id] && f[id] !== "error" ? f : { ...f, [id]: "loading" }));
      loadBracketFit(id)
        .then((fit) => alive && setFits((f) => ({ ...f, [id]: fit })))
        .catch(() => alive && setFits((f) => ({ ...f, [id]: "error" })));
    }
    return () => {
      alive = false;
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
