"use client";

import { useEffect, useState } from "react";
import { castBlocker, parseCost, type AdviceCard, type Color, type ManaSource } from "@commander-tuner/core";

const PIP: Record<string, { bg: string; fg: string; label: string }> = {
  W: { bg: "#f3ecd2", fg: "#5b4f2a", label: "White" },
  U: { bg: "#5fa8e0", fg: "#0b2940", label: "Blue" },
  B: { bg: "#6b6170", fg: "#f2edf5", label: "Black" },
  R: { bg: "#e5684f", fg: "#3a0d05", label: "Red" },
  G: { bg: "#5fb37a", fg: "#0c2e17", label: "Green" },
  C: { bg: "#b9b4ad", fg: "#2d2a26", label: "Colorless" },
};

export interface MeterCard {
  id: number;
  name: string;
  land?: boolean;
  /** Commander: earlier casts from the command zone (2 more each). */
  casts?: number;
}

function Pip({ c, n, dim }: { c: string; n?: number; dim?: boolean }) {
  const p = PIP[c] ?? PIP.C!;
  return (
    <span
      title={`${p.label}${n != null ? `: ${n}` : ""}`}
      className="inline-flex h-5 min-w-5 items-center justify-center rounded-full px-1 text-[11px] font-bold tabular-nums"
      style={{ background: p.bg, color: p.fg, opacity: dim ? 0.35 : 1 }}
    >
      {n != null ? n : c}
    </span>
  );
}

/** A cost as pips: {2}{G} → 2 G. */
function CostPips({ cost }: { cost: string }) {
  const syms = cost.match(/\{([^}]+)\}/g)?.map((s) => s.slice(1, -1)) ?? [];
  return (
    <span className="inline-flex gap-0.5">
      {syms.map((s, i) => (/^\d+$/.test(s) || s === "X" ? <span key={i} className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-[var(--line)] px-1 text-[11px] font-bold">{s}</span> : <Pip key={i} c={s.split("/")[0]!} />))}
    </span>
  );
}

/**
 * Your mana at a glance: how much is ready now (and of which colors), what's floating, and, for the card under
 * your pointer (hand or command zone), whether you can pay for it and what you'd have left.
 */
export function ManaMeter({ sources, pool, cards, advice, castable }: { sources: ManaSource[]; pool?: Record<string, number>; cards: MeterCard[]; advice: Map<string, AdviceCard>; castable: number[] }) {
  const [hover, setHover] = useState<number | null>(null);
  useEffect(() => {
    const over = (e: MouseEvent) => {
      const el = (e.target as Element | null)?.closest?.("[data-card-id]");
      setHover(el ? Number(el.getAttribute("data-card-id")) : null);
    };
    document.addEventListener("mouseover", over);
    return () => document.removeEventListener("mouseover", over);
  }, []);

  const floating = Object.entries(pool ?? {}).filter(([, v]) => v > 0);
  const ready = [...sources.filter((s) => s.ready), ...floating.map(([k, v]) => ({ colors: k === "C" ? [] : [k as Color], amount: v }))];
  const have = ready.reduce((n, s) => n + s.amount, 0);
  const tapped = sources.filter((s) => !s.ready).reduce((n, s) => n + s.amount, 0);
  const colors = (["W", "U", "B", "R", "G"] as const).map((c) => ({ c, n: ready.filter((s) => s.colors.includes(c)).reduce((k, s) => k + s.amount, 0) }));
  const colorless = ready.filter((s) => !s.colors.length).reduce((k, s) => k + s.amount, 0);

  const check = (m: MeterCard) => {
    const a = advice.get(m.name);
    if (!a || m.land) return undefined;
    const cost = m.casts ? `{${2 * m.casts}}${a.manaCost}` : a.manaCost;
    const c = parseCost(cost);
    const need = c.generic + Object.values(c.pips).reduce((x, y) => x + (y ?? 0), 0) + c.hybrid.length;
    const why = castBlocker({ ...a, manaCost: cost }, ready, { myTurn: true, main: true, stackEmpty: true, landsLeft: 1 });
    const short = !!why && /^(Needs|X=)/.test(why);
    return { cost, need, short, why: short ? why : undefined, left: have - need };
  };
  const hovered = hover != null ? cards.find((c) => c.id === hover) : undefined;
  const h = hovered ? check(hovered) : undefined;
  const canCast = cards.filter((c) => castable.includes(c.id) && !c.land && check(c) && !check(c)!.short);

  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-md border border-[var(--line)] bg-[var(--panel)] px-3 py-1.5 text-sm">
      <span className="flex items-baseline gap-1.5">
        <span className="text-xs font-semibold uppercase tracking-wide text-[var(--muted)]">Mana</span>
        <span className="text-2xl font-bold tabular-nums leading-none">{have}</span>
        <span className="text-xs text-[var(--muted)]">ready{tapped ? ` · ${tapped} tapped` : ""}</span>
      </span>
      <span className="flex items-center gap-1" title="How much of your ready mana can be each color (a source that makes several colors counts for each)">
        {colors.map(({ c, n }) => <Pip key={c} c={c} n={n} dim={!n} />)}
        {colorless > 0 && <Pip c="C" n={colorless} />}
      </span>
      {floating.length > 0 && (
        <span className="flex items-center gap-1 text-xs text-[var(--muted)]">
          floating {floating.map(([k, v]) => <Pip key={k} c={k} n={v} />)}
        </span>
      )}
      <span className="min-w-0 flex-1 text-sm">
        {hovered && h ? (
          <span className="flex flex-wrap items-center gap-1.5">
            <span className="font-semibold">{hovered.name.split(" // ")[0]}</span>
            <CostPips cost={h.cost} />
            {hovered.casts ? <span className="text-xs text-[var(--muted)]">(includes {2 * hovered.casts} commander tax)</span> : null}
            {h.short ? (
              <span className="font-semibold text-rose-400">✗ {h.why}</span>
            ) : (
              <span className="font-semibold text-emerald-400">✓ Can pay · {h.left} left after</span>
            )}
          </span>
        ) : canCast.length ? (
          <span className="text-[var(--muted)]">
            You can pay for: <span className="text-[var(--ink)]">{canCast.map((c) => c.name.split(" // ")[0]).join(", ")}</span>
          </span>
        ) : (
          <span className="text-[var(--muted)]">Point at a card in your hand or command zone to check its cost.</span>
        )}
      </span>
    </div>
  );
}
