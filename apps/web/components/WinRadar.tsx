"use client";

import { useMemo, useState } from "react";
import { WIN_AXES, type WinAxis, type WinProfile, combineProfiles } from "@commander-tuner/core";

export { combineProfiles };

export interface RadarSeries {
  key: string;
  label: string;
  /** Short name for the spoke labels (defaults to the label). */
  tag?: string;
  profile: WinProfile;
}

const pct = (x: number) => `${Math.round(x * 100)}%`;
const fmtCount = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));

/**
 * "How it wins": a spider chart of the share of wins each route took. The first series is filled
 * (the one being looked at); a second is drawn as a dashed outline to compare against.
 */
export function WinRadar({ series }: { series: RadarSeries[] }) {
  const [hover, setHover] = useState<WinAxis | null>(null);
  const shown = series.filter((s) => s.profile.wins > 0).slice(0, 2);
  const max = useMemo(() => {
    const m = Math.max(0, ...shown.flatMap((s) => WIN_AXES.map((a) => s.profile.share[a.id])));
    return Math.min(1, Math.max(0.5, Math.ceil(m * 4) / 4));
  }, [shown]);

  if (!shown.length) return <p className="text-sm text-[var(--muted)]">No wins yet, so there&apos;s no shape to show. It appears after the deck&apos;s first win.</p>;

  const W = 400, H = 320, cx = W / 2, cy = H / 2 - 4, R = 108;
  const n = WIN_AXES.length;
  const angle = (i: number) => -Math.PI / 2 + (i * 2 * Math.PI) / n;
  const pt = (i: number, v: number) => [cx + Math.cos(angle(i)) * R * (v / max), cy + Math.sin(angle(i)) * R * (v / max)] as const;
  const poly = (p: WinProfile) => WIN_AXES.map((a, i) => pt(i, p.share[a.id]).join(",")).join(" ");
  const rings = [0.25, 0.5, 0.75, 1].filter((r) => r <= max + 1e-9);
  const [a, b] = shown;
  const fewWins = a!.profile.wins < 8;

  return (
    <div className="grid items-start gap-4 md:grid-cols-[minmax(0,26rem)_1fr]">
      <figure>
        {b && (
          <figcaption className="mb-1 flex flex-wrap gap-x-4 text-xs text-[var(--muted)]">
            <span className="flex items-center gap-1.5">
              <svg width="18" height="10" aria-hidden><rect x="1" y="1" width="16" height="8" rx="2" fill="var(--accent)" fillOpacity="0.25" stroke="var(--accent)" strokeWidth="2" /></svg>
              {a!.label}
            </span>
            <span className="flex items-center gap-1.5">
              <svg width="18" height="10" aria-hidden><rect x="1" y="1" width="16" height="8" rx="2" fill="none" stroke="var(--series-2)" strokeWidth="2" strokeDasharray="3 2" /></svg>
              {b.label}
            </span>
          </figcaption>
        )}
        <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label={`How it wins: ${WIN_AXES.map((x) => `${x.label} ${pct(a!.profile.share[x.id])}`).join(", ")}`}>
          {rings.map((r) => (
            <polygon key={r} points={WIN_AXES.map((_, i) => pt(i, r).join(",")).join(" ")} fill="none" stroke="var(--line)" strokeWidth={1} />
          ))}
          {rings.map((r) => (
            // Ring values sit straight down, in the gap between two axes.
            <text key={`t${r}`} x={cx} y={cy + R * (r / max) + 11} textAnchor="middle" fontSize="9.5" fill="var(--muted)">{pct(r)}</text>
          ))}
          {WIN_AXES.map((x, i) => {
            const [ex, ey] = pt(i, max);
            return <line key={x.id} x1={cx} y1={cy} x2={ex} y2={ey} stroke={hover === x.id ? "var(--ink)" : "var(--line)"} strokeWidth={1} />;
          })}
          {b && <polygon points={poly(b.profile)} fill="var(--series-2)" fillOpacity={0.08} stroke="var(--series-2)" strokeWidth={2} strokeDasharray="6 3" strokeLinejoin="round" />}
          <polygon points={poly(a!.profile)} fill="var(--accent)" fillOpacity={0.22} stroke="var(--accent)" strokeWidth={2} strokeLinejoin="round" />
          {WIN_AXES.map((x, i) => {
            const [px, py] = pt(i, a!.profile.share[x.id]);
            return a!.profile.share[x.id] > 0 ? <circle key={x.id} cx={px} cy={py} r={hover === x.id ? 5 : 3.5} fill="var(--accent)" stroke="var(--panel)" strokeWidth={2} /> : null;
          })}
          {WIN_AXES.map((x, i) => {
            const [lx, ly] = [cx + Math.cos(angle(i)) * (R + 16), cy + Math.sin(angle(i)) * (R + 16)];
            const c = Math.cos(angle(i));
            const anchor = Math.abs(c) < 0.2 ? "middle" : c > 0 ? "start" : "end";
            const v = a!.profile.share[x.id];
            return (
              <g key={x.id} onMouseEnter={() => setHover(x.id)} onMouseLeave={() => setHover(null)} className="cursor-default">
                {/* A wide hit area along the axis, so hovering near it is enough. */}
                <line x1={cx} y1={cy} x2={lx} y2={ly} stroke="transparent" strokeWidth={22} />
                <text x={lx} y={ly + (Math.sin(angle(i)) > 0.5 ? 8 : 0)} textAnchor={anchor} fontSize="12.5" fill={v > 0 || (b?.profile.share[x.id] ?? 0) > 0 ? "var(--ink)" : "var(--muted)"} fontWeight={hover === x.id ? 700 : 500}>
                  {x.short}
                </text>
                <text x={lx} y={ly + (Math.sin(angle(i)) > 0.5 ? 21 : 13)} textAnchor={anchor} fontSize="11" fill="var(--muted)">
                  {pct(v)}
                  {b ? ` · ${b.tag ?? b.label.replace(" (now)", "")} ${pct(b.profile.share[x.id])}` : ""}
                </text>
              </g>
            );
          })}
        </svg>
      </figure>

      <div className="space-y-2">
        <table className="w-full text-sm tabular-nums">
          <thead className="text-xs text-[var(--muted)]">
            <tr className="border-b border-[var(--line)]">
              <th className="py-1 text-left font-medium">Route</th>
              <th className="py-1 text-right font-medium">{b ? a!.label : "Share of wins"}</th>
              {b && <th className="py-1 text-right font-medium">{b.label}</th>}
            </tr>
          </thead>
          <tbody>
            {WIN_AXES.map((x) => (
              <tr
                key={x.id}
                className={`border-b border-[var(--line)] last:border-0 ${hover === x.id ? "bg-[var(--panel-2)]" : ""}`}
                onMouseEnter={() => setHover(x.id)}
                onMouseLeave={() => setHover(null)}
              >
                <td className="py-1">
                  {x.label}
                  <div className="text-[11px] text-[var(--muted)]">{x.hint}</div>
                </td>
                <td className="py-1 text-right">
                  {pct(a!.profile.share[x.id])}
                  <span className="text-[11px] text-[var(--muted)]"> ({fmtCount(a!.profile.count[x.id])})</span>
                </td>
                {b && (
                  <td className="py-1 text-right text-[var(--muted)]">
                    {pct(b.profile.share[x.id])} ({fmtCount(b.profile.count[x.id])})
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
        <p className="text-xs text-[var(--muted)]">
          Share of {a!.profile.wins} win{a!.profile.wins === 1 ? "" : "s"}
          {b ? ` (${b.label}: ${b.profile.wins})` : ""}. A win from a mix of attacks and spells counts partly toward each, by the damage each did.
          {fewWins && " With this few wins the shape will still move as more games come in."}
        </p>
      </div>
    </div>
  );
}

/** A small, unlabeled spider glyph for a table row, with its main route written beside it. */
export function MiniRadar({ profile, size = 44 }: { profile: WinProfile; size?: number }) {
  if (!profile.wins) return <span className="text-xs text-[var(--muted)]">no wins</span>;
  const c = size / 2, R = size / 2 - 3, n = WIN_AXES.length;
  const at = (i: number, v: number) => [c + Math.cos(-Math.PI / 2 + (i * 2 * Math.PI) / n) * R * v, c + Math.sin(-Math.PI / 2 + (i * 2 * Math.PI) / n) * R * v].join(",");
  const top = [...WIN_AXES].sort((a, b) => profile.share[b.id] - profile.share[a.id]);
  const main = top[0]!;
  const second = top[1]!;
  const detail = top.filter((a) => profile.share[a.id] >= 0.005).map((a) => `${a.label} ${pct(profile.share[a.id])}`).join(" · ");
  return (
    <span className="flex items-center gap-2" title={`${profile.wins} win${profile.wins === 1 ? "" : "s"}: ${detail}`}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden className="shrink-0">
        <polygon points={WIN_AXES.map((_, i) => at(i, 1)).join(" ")} fill="none" stroke="var(--line)" />
        {WIN_AXES.map((_, i) => <line key={i} x1={c} y1={c} x2={at(i, 1).split(",")[0]} y2={at(i, 1).split(",")[1]} stroke="var(--line)" strokeWidth={0.75} />)}
        <polygon points={WIN_AXES.map((a, i) => at(i, profile.share[a.id])).join(" ")} fill="var(--accent)" fillOpacity={0.3} stroke="var(--accent)" strokeWidth={1.5} strokeLinejoin="round" />
      </svg>
      <span className="text-left text-xs leading-tight">
        <span className="block whitespace-nowrap">{main.short} {pct(profile.share[main.id])}</span>
        {profile.share[second.id] >= 0.1 && <span className="block whitespace-nowrap text-[var(--muted)]">{second.short} {pct(profile.share[second.id])}</span>}
      </span>
    </span>
  );
}
