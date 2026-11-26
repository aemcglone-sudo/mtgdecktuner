"use client";

import { useState } from "react";
import type { AuditedCombo } from "@commander-tuner/core";
import { Badge, panel } from "./ui";
import { CardName } from "./CardPreview";

/** Combos Commander Spellbook found in the deck, with a per-deck "mark as OK" decision. */
export function CombosPanel({
  combos,
  spellbook,
  decide,
  onToggle,
}: {
  combos: AuditedCombo[];
  spellbook?: { bracketLabel: string; error?: string };
  /** True when the bracket leaves two-card combos to the user. */
  decide: boolean;
  onToggle: (id: string, accept: boolean) => void;
}) {
  const [open, setOpen] = useState<string | null>(null);
  const sorted = [...combos].sort((a, b) => rank(a) - rank(b));
  return (
    <section className={`${panel} p-4`}>
      <div className="flex flex-wrap items-baseline justify-between gap-2 mb-2">
        <h2 className="font-semibold">
          Combos <span className="text-[var(--muted)] font-normal tabular-nums">{combos.length}</span>
        </h2>
        <span className="text-xs text-[var(--muted)]">
          {spellbook?.error
            ? `Commander Spellbook unavailable: ${spellbook.error}`
            : `From Commander Spellbook${spellbook?.bracketLabel ? ` · its estimate for this deck: ${spellbook.bracketLabel}` : ""}`}
        </span>
      </div>
      {!combos.length && !spellbook?.error && <p className="text-sm text-[var(--muted)]">No known combos in this deck.</p>}
      {decide && combos.some((c) => c.twoCard !== "no" && !c.accepted) && (
        <p className="text-sm mb-3">
          Bracket 3 allows two-card combos unless they consistently win before turn 7. Review each one: <strong>Mark as OK</strong> to
          keep it, or cut a piece.
        </p>
      )}
      <ul className="divide-y divide-[var(--line)]">
        {sorted.map((c) => (
          <li key={c.id} className="py-2">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="text-sm font-medium">
                {c.cards.map((n, i) => (
                  <span key={n}>
                    {i > 0 && <span className="text-[var(--muted)]"> + </span>}
                    <CardName name={n} />
                  </span>
                ))}
              </span>
              {c.twoCard !== "no" && <Badge tone={c.accepted ? "ok" : "warn"}>{c.twoCard === "definitely" ? "two-card" : "arguably two-card"}</Badge>}
              <Badge tone="muted" title="Commander Spellbook's bracket tag for this combo">{c.bracketLabel}</Badge>
              {c.extraTurn && <Badge tone="bad">extra turns</Badge>}
              {c.massLandDenial && <Badge tone="bad">land denial</Badge>}
              {c.lock && <Badge tone="warn">lock</Badge>}
              {c.accepted && <Badge tone="ok">accepted by you</Badge>}
              <span className="ml-auto flex gap-3 text-xs">
                <button className="text-[var(--accent)] hover:underline" onClick={() => setOpen(open === c.id ? null : c.id)}>
                  {open === c.id ? "Hide steps" : "How it works"}
                </button>
                {c.twoCard !== "no" && (
                  <button className="text-[var(--accent)] hover:underline" onClick={() => onToggle(c.id, !c.accepted)}>
                    {c.accepted ? "Undo OK" : "Mark as OK"}
                  </button>
                )}
              </span>
            </div>
            <div className="text-xs text-[var(--muted)] mt-0.5">Result: {c.produces.slice(0, 4).join(", ")}{c.produces.length > 4 ? "…" : ""}</div>
            {open === c.id && (
              <div className="mt-2 rounded bg-[var(--bg)] p-3 text-sm space-y-2">
                {c.requires.length > 0 && <p><span className="font-medium">Also needs:</span> {c.requires.join("; ")}</p>}
                {c.prerequisites && <p className="whitespace-pre-line"><span className="font-medium">Before it works:</span> {c.prerequisites}</p>}
                {c.manaNeeded && <p><span className="font-medium">Mana:</span> {c.manaNeeded}</p>}
                <ol className="list-decimal pl-5 space-y-0.5">
                  {c.description.split("\n").filter(Boolean).map((step, i) => (
                    <li key={i}>{step}</li>
                  ))}
                </ol>
                <a className="text-xs text-[var(--accent)] hover:underline" href={c.url} target="_blank" rel="noreferrer">
                  Open on Commander Spellbook
                </a>
              </div>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

const rank = (c: AuditedCombo) => (c.twoCard === "definitely" ? 0 : c.twoCard === "arguably" ? 1 : 2) + (c.accepted ? 3 : 0);
