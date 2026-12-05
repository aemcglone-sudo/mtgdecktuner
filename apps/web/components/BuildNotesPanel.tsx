"use client";

import { useEffect, useState } from "react";
import type { BuildNotes } from "@/lib/build";
import { TUNING_MODELS, formatUsd, runCost } from "@/lib/models";
import { Badge, panel } from "./ui";
import { CardName } from "./CardPreview";
import { fetchJson } from "./fetchJson";

const SLOT_TITLES: Record<string, string> = {
  theme: "Theme & win cards",
  ramp: "Ramp",
  draw: "Card draw",
  removal: "Removal",
  wipes: "Board wipes",
  protection: "Protection",
  lands: "Nonbasic lands",
};

/** For decks built here: why each card is in the list, where it came from, and EDHREC's numbers. */
export function BuildNotesPanel({ deckId }: { deckId: string }) {
  const [b, setB] = useState<(BuildNotes & { createdAt: string }) | null>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    fetchJson<{ build: (BuildNotes & { createdAt: string }) | null }>(`/api/decks/${deckId}/build`)
      .then((j) => setB(j.build))
      .catch(() => {});
  }, [deckId]);
  if (!b) return null;
  const cost = b.model && b.usage ? runCost(b.model, b.usage) : undefined;
  const bySlot = Object.keys(SLOT_TITLES).map((slot) => ({ slot, cards: b.chosen.filter((c) => c.slot === slot) }));
  return (
    <section className={`${panel} p-4 space-y-3`}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="font-semibold">How this deck was built</h2>
        <button className="text-sm text-[var(--accent)] hover:underline" onClick={() => setOpen(!open)}>
          {open ? "Hide card reasons" : "Show card reasons"}
        </button>
      </div>
      <p className="text-sm text-[var(--muted)]">
        {b.model ? `Picks by ${TUNING_MODELS.find((m) => b.model!.startsWith(m.id))?.label ?? b.model}` : "Basic build (no AI): picks by EDHREC popularity and synergy"}
        {cost !== undefined && ` (cost about ${formatUsd(cost)})`} from {b.poolSize} verified candidates
        {b.edhrec && (
          <>
            {" "}· EDHREC:{" "}
            <a className="underline" href={b.edhrec.url} target="_blank" rel="noreferrer">
              {b.edhrec.label}, {b.edhrec.decks.toLocaleString()} decks
            </a>
          </>
        )}
        {b.splash?.length ? ` · splash ${b.splash.join("")} via basic lands` : ""}
        {b.request.arenaOnly ? " · MTG Arena cards only" : ""}
        {b.request.maxPrice ? ` · max $${b.request.maxPrice} per card` : ""} · basics: {b.basics.map((x) => `${x.qty} ${x.name}`).join(", ")}
      </p>
      {b.plan && (
        <p className="text-sm rounded bg-[var(--bg)] p-2">
          <span className="font-medium">Plan: </span>
          {b.plan}
        </p>
      )}
      {b.notes.length > 0 && <ul className="text-sm text-[var(--warn)] list-disc pl-5">{b.notes.map((n, i) => <li key={i}>{n}</li>)}</ul>}
      {open && (
        <div className="grid gap-4 md:grid-cols-2">
          {bySlot.filter((g) => g.cards.length).map((g) => (
            <div key={g.slot}>
              <h3 className="text-sm font-semibold border-b border-[var(--line)] pb-1 mb-1">
                {SLOT_TITLES[g.slot]} <span className="font-normal text-[var(--muted)]">{g.cards.length}</span>
              </h3>
              <ul className="text-sm space-y-1">
                {g.cards.map((c) => (
                  <li key={c.name}>
                    <span className="flex flex-wrap items-baseline gap-x-2">
                      <CardName name={c.name} />
                      {c.inclusion > 0 && <span className="text-xs text-[var(--muted)] tabular-nums">in {Math.round(c.inclusion * 100)}% of decks</span>}
                      {c.source === "filled" && <Badge tone="muted">filled by app</Badge>}
                    </span>
                    {c.reason && <span className="block text-xs text-[var(--muted)]">{c.reason}</span>}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      )}
      {open && b.ignored.length > 0 && (
        <details className="text-xs text-[var(--muted)]">
          <summary className="cursor-pointer">{b.ignored.length} pick(s) not used</summary>
          <ul className="mt-1">{b.ignored.map((i, k) => <li key={k}>{i.name}: {i.reason}</li>)}</ul>
        </details>
      )}
    </section>
  );
}
