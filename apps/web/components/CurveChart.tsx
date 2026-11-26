"use client";

import { useState } from "react";
import type { CardRef } from "@commander-tuner/core";

interface Bucket {
  label: string;
  count: number;
  cards: CardRef[];
}

/**
 * Mana curve: one series, so one hue and no legend (the title names it).
 * Thin bars with rounded data-ends on the baseline, recessive grid,
 * hover tooltip, click a bar to list its cards, plus a table row view.
 */
export function CurveChart({ buckets, selected, onSelect }: { buckets: Bucket[]; selected?: string; onSelect: (label: string | undefined) => void }) {
  const [hover, setHover] = useState<number | null>(null);
  const W = 560;
  const H = 200;
  const pad = { l: 28, r: 8, t: 12, b: 24 };
  const max = Math.max(4, ...buckets.map((b) => b.count));
  const step = max <= 8 ? 2 : max <= 20 ? 5 : 10;
  const top = Math.ceil(max / step) * step;
  const ticks = Array.from({ length: top / step + 1 }, (_, i) => i * step);
  const plotW = W - pad.l - pad.r;
  const plotH = H - pad.t - pad.b;
  const slot = plotW / buckets.length;
  const barW = Math.min(36, slot - 2);
  const y = (v: number) => pad.t + plotH - (v / top) * plotH;

  return (
    <div className="relative">
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto" role="img" aria-label="Mana curve of nonland cards">
        {ticks.map((t) => (
          <g key={t}>
            <line x1={pad.l} x2={W - pad.r} y1={y(t)} y2={y(t)} stroke="var(--line)" strokeWidth={1} />
            <text x={pad.l - 6} y={y(t)} dy="0.32em" textAnchor="end" fontSize={10} fill="var(--muted)">
              {t}
            </text>
          </g>
        ))}
        {buckets.map((b, i) => {
          const x = pad.l + i * slot + (slot - barW) / 2;
          const h = Math.max(0, y(0) - y(b.count));
          const r = Math.min(4, h / 2, barW / 2);
          const active = selected === b.label || hover === i;
          // Rounded top corners only; the bar stays anchored flat on the baseline.
          const path = h > 0 ? `M${x},${y(0)} V${y(b.count) + r} Q${x},${y(b.count)} ${x + r},${y(b.count)} H${x + barW - r} Q${x + barW},${y(b.count)} ${x + barW},${y(b.count) + r} V${y(0)} Z` : "";
          return (
            <g key={b.label}>
              {path && <path d={path} fill="var(--accent)" opacity={selected && selected !== b.label ? 0.35 : active ? 1 : 0.85} />}
              <text x={pad.l + i * slot + slot / 2} y={H - 8} textAnchor="middle" fontSize={11} fill="var(--muted)">
                {b.label}
              </text>
              {/* Hit target larger than the mark: the whole column. */}
              <rect
                x={pad.l + i * slot}
                y={pad.t}
                width={slot}
                height={plotH}
                fill="transparent"
                className="cursor-pointer"
                onMouseEnter={() => setHover(i)}
                onMouseLeave={() => setHover(null)}
                onClick={() => onSelect(selected === b.label ? undefined : b.label)}
              >
                <title>{`MV ${b.label}: ${b.count} card${b.count === 1 ? "" : "s"}`}</title>
              </rect>
            </g>
          );
        })}
        <line x1={pad.l} x2={W - pad.r} y1={y(0)} y2={y(0)} stroke="var(--muted)" strokeWidth={1} />
      </svg>
      {hover !== null && (
        <div
          className="pointer-events-none absolute rounded border border-[var(--line)] bg-[var(--panel)] px-2 py-1 text-xs shadow-sm"
          style={{ left: `${((pad.l + hover * slot + slot / 2) / W) * 100}%`, top: 0, transform: "translateX(-50%)" }}
        >
          <span className="font-semibold">MV {buckets[hover]!.label}</span>: {buckets[hover]!.count} card{buckets[hover]!.count === 1 ? "" : "s"}
        </div>
      )}
      {/* Table view, aligned to the bar columns. */}
      <div
        className="mt-1 grid text-xs tabular-nums"
        style={{ gridTemplateColumns: `${(pad.l / W) * 100}% repeat(${buckets.length}, minmax(0, 1fr)) ${(pad.r / W) * 100}%` }}
      >
        <span className="text-[var(--muted)]">cards</span>
        {buckets.map((b) => (
          <span key={b.label} className="text-center">{b.count}</span>
        ))}
        <span />
      </div>
    </div>
  );
}
