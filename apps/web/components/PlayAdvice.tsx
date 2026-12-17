"use client";

import { useEffect, useState } from "react";
import { type Advice, type AdviceCard, type AuditReport, type ResolvedEntry, castableCost } from "@commander-tuner/core";

/** The deck's cards as the play advisor reads them (cost, types, text, mana, roles). Keyed by full name and front face. */
export function adviceCards(entries: ResolvedEntry[], audit?: AuditReport): Map<string, AdviceCard> {
  const roles = new Map((audit?.cards ?? []).map((c) => [c.name, c.classification.roles]));
  const m = new Map<string, AdviceCard>();
  for (const e of entries) {
    if (!e.card) continue;
    const c = e.card;
    const a: AdviceCard = {
      name: c.name,
      manaCost: castableCost(c),
      mv: c.cmc,
      typeLine: c.faces[0]?.typeLine ?? c.typeLine,
      oracleText: c.faces[0]?.oracleText ?? c.oracleText,
      producedMana: c.producedMana,
      roles: roles.get(c.name) ?? [],
    };
    m.set(c.name, a);
    if (c.faces[0] && c.faces[0].name !== c.name) m.set(c.faces[0].name, { ...a, name: c.faces[0].name });
  }
  return m;
}

/** Hints on or off, remembered in this browser. */
export function useHints(): [boolean, (on: boolean) => void] {
  const [on, setOn] = useState(true);
  useEffect(() => {
    try {
      if (localStorage.getItem("ct-hints") === "off") setOn(false);
    } catch {
      /* default on */
    }
  }, []);
  return [
    on,
    (v: boolean) => {
      setOn(v);
      try {
        localStorage.setItem("ct-hints", v ? "on" : "off");
      } catch {
        /* not remembered */
      }
    },
  ];
}

/** "Suggested play": the advisor's plan for this turn, with the reason for each card. */
export function AdviceBox({ advice, onDo, compact }: { advice: Advice; onDo?: () => void; compact?: boolean }) {
  const [more, setMore] = useState(false);
  const has = !!advice.land || advice.casts.length > 0;
  return (
    <div className="space-y-1.5 text-sm" aria-label="Suggested play">
      <div className="flex items-start gap-2">
        <p className="min-w-0 flex-1 font-medium">{advice.summary}</p>
        {onDo && has && (
          <button onClick={onDo} className="shrink-0 rounded-md bg-[var(--accent)] px-2.5 py-0.5 text-xs font-semibold text-[var(--on-accent)]">
            Play this
          </button>
        )}
      </div>
      {!compact && (
        <ul className="space-y-1 text-xs text-[var(--muted)]">
          {advice.land && <li><span className="font-semibold text-[var(--ink)]">Land:</span> {advice.land.why}</li>}
          {advice.casts.map((c, i) => <li key={c.name + i}><span className="font-semibold text-[var(--ink)]">{i + 1}. {c.name}{c.fromCommand ? " (command zone)" : ""}:</span> {c.why}</li>)}
          {advice.hold.map((h) => <li key={h.name}><span className="font-semibold text-[var(--ink)]">Hold:</span> {h.why}</li>)}
        </ul>
      )}
      {advice.waiting.length > 0 && (
        <div className="text-xs">
          <button onClick={() => setMore(!more)} className="text-[var(--accent)] hover:underline" aria-expanded={more}>
            {more ? "Hide" : "Why not"} the other {advice.waiting.length} card{advice.waiting.length === 1 ? "" : "s"}
          </button>
          {more && (
            <ul className="mt-1 space-y-0.5 text-[var(--muted)]">
              {advice.waiting.map((w) => <li key={w.name}><span className="text-[var(--ink)]">{w.name}</span>: {w.why}</li>)}
            </ul>
          )}
        </div>
      )}
      <p className="text-[11px] text-[var(--muted)]">
        {advice.manaAvailable} mana available{advice.manaUsed ? `, ${advice.manaUsed} used` : ""}. Rules of thumb (ramp early, commander on curve, then draw and threats, hold
        interaction); it can&apos;t see opponents&apos; boards.
      </p>
    </div>
  );
}
