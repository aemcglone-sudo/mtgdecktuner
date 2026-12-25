"use client";

import { useState } from "react";
import type { ResolvedEntry } from "@commander-tuner/core";
import { CardName } from "./CardPreview";

export type GroupBy = "role" | "mv" | "type";
export type CardView = "stacks" | "images" | "text";
export interface CardGroup {
  key: string;
  label: string;
  entries: ResolvedEntry[];
}

const nameOf = (e: ResolvedEntry) => e.card?.name ?? e.inputName;
const total = (es: ResolvedEntry[]) => es.reduce((s, e) => s + e.quantity, 0);
const isLand = (e: ResolvedEntry) => /\bLand\b/.test(e.card?.typeLine.split("//")[0] ?? "");

const TYPES: Array<[string, string]> = [
  ["Creature", "Creatures"],
  ["Land", "Lands"],
  ["Planeswalker", "Planeswalkers"],
  ["Battle", "Battles"],
  ["Instant", "Instants"],
  ["Sorcery", "Sorceries"],
  ["Artifact", "Artifacts"],
  ["Enchantment", "Enchantments"],
];

const byName = (a: ResolvedEntry, b: ResolvedEntry) => nameOf(a).localeCompare(nameOf(b));

/** Commander first, then the 99 by card type (a creature land counts as a creature) or by mana value (lands apart). */
export function groupCards(entries: ResolvedEntry[], by: "mv" | "type"): CardGroup[] {
  const cmd = entries.filter((e) => e.isCommander);
  const rest = entries.filter((e) => !e.isCommander);
  const out: CardGroup[] = cmd.length ? [{ key: "commander", label: "Commander", entries: cmd }] : [];
  const buckets = new Map<string, CardGroup>();
  const put = (key: string, label: string, e: ResolvedEntry) => {
    if (!buckets.has(key)) buckets.set(key, { key, label, entries: [] });
    buckets.get(key)!.entries.push(e);
  };
  for (const e of rest) {
    if (!e.card) put("zz-unverified", "Unverified", e);
    else if (by === "type") {
      const front = e.card.typeLine.split("//")[0]!;
      const t = TYPES.findIndex(([w]) => new RegExp(`\\b${w}\\b`).test(front));
      if (t < 0) put("y-other", "Other", e);
      else put(`t${t}`, TYPES[t]![1], e);
    } else if (isLand(e)) put("zy-land", "Lands", e);
    else {
      const mv = Math.min(7, Math.floor(e.card.cmc));
      put(`m${mv}`, mv === 7 ? "7+ mana" : `${mv} mana`, e);
    }
  }
  return [...out, ...[...buckets.values()].sort((a, b) => a.key.localeCompare(b.key)).map((g) => ({ ...g, entries: [...g.entries].sort(byName) }))];
}

const imageOf = (e: ResolvedEntry) => e.card?.imageUri ?? e.card?.faceImageUris?.[0];

/** A card picture with its count and a remove button on hover. */
function CardImage({ e, onRemove, busy }: { e: ResolvedEntry; onRemove?: (name: string) => void; busy: boolean }) {
  const img = imageOf(e);
  return (
    <div className="group relative aspect-[488/680] w-full overflow-hidden rounded-[4.5%] bg-[var(--bg)] shadow-[0_1px_3px_rgba(0,0,0,.35)]">
      {img ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={img} alt={nameOf(e)} loading="lazy" className="h-full w-full object-cover" />
      ) : (
        <div className="flex h-full items-start border border-[var(--line)] p-2 text-xs">{nameOf(e)}</div>
      )}
      {e.quantity > 1 && <span className="absolute right-1.5 top-[16%] rounded bg-black/80 px-1.5 text-xs font-bold text-white">×{e.quantity}</span>}
      {onRemove && !e.isCommander && (
        <button
          disabled={busy}
          onClick={() => onRemove(nameOf(e))}
          aria-label={`Remove ${nameOf(e)}`}
          title={e.quantity > 1 ? `Remove one ${nameOf(e)}` : `Remove ${nameOf(e)} from the deck`}
          className="absolute left-1.5 top-[16%] hidden h-6 w-6 items-center justify-center rounded-full bg-black/80 text-xs text-white hover:bg-[var(--bad)] group-hover:flex"
        >
          ✕
        </button>
      )}
    </div>
  );
}

/**
 * Stacked: each card shows its name bar, the last one shows whole; hover a card to open it up in place.
 * The name bar of a normal frame is about 11% of the card's height.
 */
function Stack({ entries, onRemove, busy }: { entries: ResolvedEntry[]; onRemove?: (name: string) => void; busy: boolean }) {
  const [open, setOpen] = useState<number | null>(null);
  return (
    <div onMouseLeave={() => setOpen(null)}>
      {entries.map((e, i) => {
        const last = i === entries.length - 1;
        return (
          <div
            key={nameOf(e) + i}
            onMouseEnter={() => setOpen(i)}
            className="relative transition-[margin] duration-200"
            // Overlap: pull the next card up so only this card's top 11% shows (width-relative: 680/488 × 89%).
            style={{ marginBottom: last || open === i ? 0 : "-124%", zIndex: i }}
          >
            <CardImage e={e} onRemove={onRemove} busy={busy} />
          </div>
        );
      })}
    </div>
  );
}

function GroupHead({ g }: { g: CardGroup }) {
  return (
    <h3 className="mb-2 text-sm font-semibold">
      {g.label} <span className="font-normal tabular-nums text-[var(--muted)]">({total(g.entries)})</span>
    </h3>
  );
}

/** The deck's cards grouped, as stacks, full images or a text list. */
export function DeckCards({ groups, view, onRemove, busy }: { groups: CardGroup[]; view: CardView; onRemove?: (name: string) => void; busy: boolean }) {
  if (view === "stacks")
    return (
      // Columns that pack: a short group sits under another instead of leaving a gap.
      <div className="gap-4" style={{ columnWidth: 170 }}>
        {groups.map((g) => (
          <div key={g.key} className="mb-6 break-inside-avoid">
            <GroupHead g={g} />
            <Stack entries={g.entries} onRemove={onRemove} busy={busy} />
          </div>
        ))}
      </div>
    );
  if (view === "images")
    return (
      <div className="space-y-6">
        {groups.map((g) => (
          <div key={g.key}>
            <GroupHead g={g} />
            <div className="grid gap-2" style={{ gridTemplateColumns: "repeat(auto-fill, minmax(150px, 1fr))" }}>
              {g.entries.map((e, i) => (
                <CardImage key={nameOf(e) + i} e={e} onRemove={onRemove} busy={busy} />
              ))}
            </div>
          </div>
        ))}
      </div>
    );
  return (
    <div className="columns-1 gap-6 sm:columns-2 lg:columns-3">
      {groups.map((g) => (
        <div key={g.key} className="mb-4 break-inside-avoid">
          <h3 className="mb-1 border-b border-[var(--line)] pb-1 text-sm font-semibold">
            {g.label} <span className="font-normal tabular-nums text-[var(--muted)]">{total(g.entries)}</span>
          </h3>
          <ul className="space-y-0.5 text-sm">
            {g.entries.map((e, i) => (
              <li key={nameOf(e) + i} className="flex items-baseline gap-2">
                <span className="w-5 shrink-0 text-right tabular-nums text-[var(--muted)]">{e.quantity}</span>
                <span className="min-w-0 flex-1 truncate">
                  <CardName name={nameOf(e)} />
                </span>
                <span className="shrink-0 text-xs text-[var(--muted)]">{e.card?.manaCost.replace(/[{}]/g, "")}</span>
                {onRemove && !e.isCommander && (
                  <button disabled={busy} onClick={() => onRemove(nameOf(e))} aria-label={`Remove ${nameOf(e)}`} className="shrink-0 text-xs text-[var(--muted)] hover:text-[var(--bad)]">
                    ✕
                  </button>
                )}
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}
