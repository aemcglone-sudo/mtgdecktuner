"use client";

import { useEffect, useRef, useState } from "react";

export interface VersionDot {
  /** "v1", "v2"… */
  label: string;
  /** Small text under the label (a date). */
  sub?: string;
  value: number;
  low: number;
  high: number;
  /** Lines shown in the hover tooltip. */
  tip: string[];
  /** The version you're on now (labeled "now"). */
  current?: boolean;
}

/**
 * One measurement across deck versions: a single series (one hue, so no legend: the title names
 * it), 2px line through each version's average, ≥8px dots with a surface ring, a whisker for the
 * likely range, an optional reference line (e.g. a fair share), recessive grid, hover tooltip and a
 * table view. Values are drawn as given; `format` turns them into labels.
 */
export function VersionChart({
  title,
  subtitle,
  dots,
  format,
  reference,
  floor,
  ceiling,
  height = 220,
  compact = false,
}: {
  title: string;
  subtitle?: string;
  dots: VersionDot[];
  format: (v: number) => string;
  reference?: { value: number; label: string };
  /** Smallest value the axis must show (e.g. 0). */
  floor?: number;
  /** Largest value the axis may show (e.g. 1 for a rate). */
  ceiling?: number;
  height?: number;
  compact?: boolean;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const [table, setTable] = useState(false);
  // Draw at the real width, so text and marks keep their pixel sizes at any screen size.
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(compact ? 360 : 720);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => e && setWidth(Math.max(240, Math.round(e.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, [table]);
  const W = width;
  const H = height;
  const pad = { l: compact ? 40 : 48, r: 16, t: 14, b: compact ? 30 : 40 };
  const plotW = W - pad.l - pad.r;
  const plotH = H - pad.t - pad.b;

  const vals = dots.flatMap((d) => [d.low, d.high, d.value]).concat(reference ? [reference.value] : []);
  let lo = Math.min(...vals, floor ?? Infinity);
  let hi = Math.max(...vals);
  if (ceiling !== undefined) hi = Math.min(Math.max(hi, lo + 1e-9), ceiling);
  if (hi - lo < 1e-9) {
    lo -= 1;
    hi += 1;
  }
  // Clean ticks: 4–5 steps of 1, 2 or 5 × 10^k.
  const raw = (hi - lo) / 4;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map((m) => m * mag).find((s) => s >= raw)!;
  const t0 = Math.floor(lo / step) * step;
  const t1 = Math.ceil(hi / step) * step;
  const ticks: number[] = [];
  for (let t = t0; t <= t1 + step / 2; t += step) ticks.push(Math.round(t / step) * step);
  const y = (v: number) => pad.t + plotH - ((v - t0) / (t1 - t0)) * plotH;
  // Versions sit in equal slots, but never spread wider than ~180px apart.
  const slot = Math.min(plotW / Math.max(1, dots.length), 180);
  const offset = (plotW - slot * dots.length) / 2;
  const x = (i: number) => pad.l + offset + slot * (i + 0.5);
  const path = dots.map((d, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(d.value).toFixed(1)}`).join(" ");

  return (
    <figure className="min-w-0">
      <figcaption className="mb-1 flex flex-wrap items-baseline justify-between gap-x-3">
        <span>
          <span className={compact ? "text-sm font-semibold" : "font-semibold"}>{title}</span>
          {subtitle && <span className="block text-xs text-[var(--muted)]">{subtitle}</span>}
        </span>
        <button type="button" onClick={() => setTable(!table)} className="text-xs text-[var(--accent)] hover:underline">
          {table ? "Show chart" : "Show table"}
        </button>
      </figcaption>
      {table ? (
        <table className="w-full text-sm tabular-nums">
          <thead className="text-left text-xs text-[var(--muted)]">
            <tr className="border-b border-[var(--line)]">
              <th className="py-1 font-medium">Version</th>
              <th className="py-1 font-medium">Average</th>
              <th className="py-1 font-medium">Likely range</th>
            </tr>
          </thead>
          <tbody>
            {dots.map((d) => (
              <tr key={d.label} className="border-b border-[var(--line)] last:border-0">
                <td className="py-1">{d.label}{d.current ? " (now)" : ""}</td>
                <td className="py-1">{format(d.value)}</td>
                <td className="py-1 text-[var(--muted)]">{format(d.low)}–{format(d.high)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <div className="relative" ref={box}>
          <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} className="block max-w-full" role="img" aria-label={`${title}: ${dots.map((d) => `${d.label} ${format(d.value)}`).join(", ")}`}>
            {ticks.map((t) => (
              <g key={t}>
                <line x1={pad.l} x2={W - pad.r} y1={y(t)} y2={y(t)} stroke="var(--line)" strokeWidth={1} />
                <text x={pad.l - 6} y={y(t)} dy="0.32em" textAnchor="end" fontSize={11} fill="var(--muted)">
                  {format(t)}
                </text>
              </g>
            ))}
            {reference && (
              <g>
                <line x1={pad.l} x2={W - pad.r} y1={y(reference.value)} y2={y(reference.value)} stroke="var(--muted)" strokeWidth={1} />
                <text x={W - pad.r} y={y(reference.value) - 5} textAnchor="end" fontSize={11} fill="var(--muted)">
                  {reference.label}
                </text>
              </g>
            )}
            {dots.length > 1 && <path d={path} fill="none" stroke="var(--accent)" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />}
            {dots.map((d, i) => (
              <g key={d.label}>
                <line x1={x(i)} x2={x(i)} y1={y(d.low)} y2={y(d.high)} stroke="var(--accent)" strokeWidth={2} strokeLinecap="round" opacity={0.45} />
                <line x1={x(i) - 5} x2={x(i) + 5} y1={y(d.low)} y2={y(d.low)} stroke="var(--accent)" strokeWidth={2} strokeLinecap="round" opacity={0.45} />
                <line x1={x(i) - 5} x2={x(i) + 5} y1={y(d.high)} y2={y(d.high)} stroke="var(--accent)" strokeWidth={2} strokeLinecap="round" opacity={0.45} />
                <circle cx={x(i)} cy={y(d.value)} r={hover === i ? 6 : 5} fill="var(--accent)" stroke="var(--panel)" strokeWidth={2} />
                <text x={x(i)} y={H - pad.b + 16} textAnchor="middle" fontSize={compact ? 11 : 12} fill="var(--ink)" fontWeight={d.current ? 600 : 400}>
                  {d.label}
                  {d.current ? " (now)" : ""}
                </text>
                {!compact && d.sub && (
                  <text x={x(i)} y={H - pad.b + 30} textAnchor="middle" fontSize={10} fill="var(--muted)">
                    {d.sub}
                  </text>
                )}
                {/* Hit target: the whole column, much bigger than the dot. */}
                <rect
                  x={x(i) - slot / 2}
                  y={pad.t}
                  width={slot}
                  height={plotH}
                  fill="transparent"
                  onMouseEnter={() => setHover(i)}
                  onMouseLeave={() => setHover(null)}
                  onFocus={() => setHover(i)}
                  onBlur={() => setHover(null)}
                  tabIndex={0}
                  aria-label={`${d.label}: ${d.tip.join(", ")}`}
                />
              </g>
            ))}
          </svg>
          {hover !== null && dots[hover] && (
            <div
              className="pointer-events-none absolute z-10 w-max max-w-[240px] -translate-x-1/2 -translate-y-full rounded-md border border-[var(--line)] bg-[var(--panel)] px-2 py-1.5 text-xs shadow-lg"
              style={{ left: `${(x(hover) / W) * 100}%`, top: `${(Math.min(y(dots[hover].high), y(dots[hover].value)) / H) * 100}%`, marginTop: -8 }}
            >
              <div className="font-semibold">{dots[hover].label}{dots[hover].current ? " (now)" : ""}</div>
              {dots[hover].tip.map((t) => (
                <div key={t} className="text-[var(--muted)]">{t}</div>
              ))}
            </div>
          )}
        </div>
      )}
    </figure>
  );
}
