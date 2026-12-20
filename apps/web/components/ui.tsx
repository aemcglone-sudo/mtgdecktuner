"use client";

import type { CardRef, CheckStatus } from "@commander-tuner/core";
import { CardName } from "./CardPreview";

export const scryfallUrl = (name: string) => `https://scryfall.com/search?q=${encodeURIComponent(`!"${name}"`)}`;

export function Badge({ tone, children, title }: { tone: "ok" | "bad" | "warn" | "muted" | "accent"; children: React.ReactNode; title?: string }) {
  const color = { ok: "var(--ok)", bad: "var(--bad)", warn: "var(--warn)", muted: "var(--muted)", accent: "var(--accent)" }[tone];
  return (
    <span title={title} className="inline-block rounded px-1.5 py-0.5 text-[11px] font-medium leading-none border whitespace-nowrap" style={{ color, borderColor: color }}>
      {children}
    </span>
  );
}

const STATUS: Record<CheckStatus, { icon: string; label: string; color: string }> = {
  pass: { icon: "✓", label: "Pass", color: "var(--ok)" },
  fail: { icon: "✕", label: "Fail", color: "var(--bad)" },
  warn: { icon: "!", label: "Check", color: "var(--warn)" },
  info: { icon: "i", label: "Info", color: "var(--muted)" },
};

/**
 * Status is never color alone: icon + word + color. Range checks say which side they miss on:
 * ↓ Below (a gap, red) or ↑ Above (more than suggested, amber); ✕ Fail is kept for hard rules.
 */
export function StatusPill({ status, direction, range }: { status: CheckStatus; direction?: "below" | "above"; range?: boolean }) {
  const s =
    status === "pass"
      ? { icon: "✓", label: range ? "On target" : "Pass", color: "var(--ok)" }
      : direction === "below"
        ? { icon: "↓", label: "Below", color: status === "fail" ? "var(--bad)" : "var(--warn)" }
        : direction === "above"
          ? { icon: "↑", label: "Above", color: "var(--warn)" }
          : STATUS[status];
  return (
    <span className="inline-flex items-center gap-1 text-xs font-semibold" style={{ color: s.color }}>
      <span aria-hidden className="inline-flex h-4 w-4 items-center justify-center rounded-full border text-[10px]" style={{ borderColor: s.color }}>
        {s.icon}
      </span>
      {s.label}
    </span>
  );
}

export function CardRefList({ cards, empty = "No cards." }: { cards: CardRef[]; empty?: string }) {
  if (!cards.length) return <p className="text-sm text-[var(--muted)]">{empty}</p>;
  return (
    <ul className="grid gap-x-6 gap-y-0.5 text-sm sm:grid-cols-2">
      {cards.map((c, i) => (
        <li key={`${c.name}-${i}`} className="min-w-0">
          <a target="_blank" rel="noreferrer" href={scryfallUrl(c.name)}>
            <CardName name={c.name} />
          </a>
          {c.qty > 1 && <span className="text-[var(--muted)] tabular-nums"> ×{c.qty}</span>}
          {c.detail && <span className="text-[var(--muted)]"> · {c.detail}</span>}
        </li>
      ))}
    </ul>
  );
}

export const panel = "rounded-md border border-[var(--line)] bg-[var(--panel)]";
