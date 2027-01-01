"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { TableState } from "@/lib/table";
import type { TableRead, TableReadResult } from "@/lib/tableRead";
import { formatUsd } from "@/lib/models";
import { useAi, useModelChoice } from "@/components/useAi";

type Note = TableRead["notes"][number] & { id: number; player: string; turn: number };

const DANGER: Record<Note["danger"], { label: string; color: string }> = {
  high: { label: "High threat", color: "var(--bad)" },
  medium: { label: "Watch it", color: "var(--warn)" },
  low: { label: "Low threat", color: "var(--muted)" },
};

/**
 * The table read: each time opponents put new nonland cards onto the battlefield, the AI explains them for this board
 * (batched once per turn: when the turn passes to another player, or 25 seconds after the first new card; one request
 * at a time; a card name already explained this game reuses its note for free), ranks the threats against your hand, and says
 * when something you hold is strong right now. A card that keeps its controller alive at 0 or less life (Georgiou,
 * Platinum Angel) raises a live alert as soon as they're at 0: removing it then knocks them out.
 */
export function useTableRead({ tableId, state, you, log, enabled, onNote }: { tableId: number; state: TableState | null; you?: number; log: string[]; enabled: boolean; onNote?: (text: string) => void }) {
  const [model] = useModelChoice();
  const seen = useRef(new Set<number>());
  const pending = useRef<number[]>([]);
  const busy = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [notes, setNotes] = useState<Note[]>([]);
  const notesRef = useRef<Note[]>([]);
  notesRef.current = notes;
  const [read, setRead] = useState<Pick<TableRead, "threats" | "useNow"> | null>(null);
  const [saves, setSaves] = useState<string[]>([]);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [cost, setCost] = useState(0);
  // Bubbles you closed (by card id); reopen one from the panel's list.
  const [closed, setClosed] = useState<Set<number>>(new Set());
  // The bubble you reopened from the list shows first.
  const [front, setFront] = useState<number | null>(null);
  // A threat's card left the battlefield: ask again for the threats only.
  const refresh = useRef(false);
  const refreshed = useRef("");
  const latest = useRef({ state, log, model, onNote });
  latest.current = { state, log, model, onNote };

  const send = async () => {
    if (busy.current || (!pending.current.length && !refresh.current)) return;
    busy.current = true;
    setWorking(true);
    const ids = pending.current.splice(0, 12);
    refresh.current = false;
    try {
      const r = await fetch(`/api/table/${tableId}/read`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ cards: ids, refresh: !ids.length, log: latest.current.log.slice(-30), model: latest.current.model }) });
      const j = (await r.json().catch(() => ({ error: `Request failed (${r.status})` }))) as TableReadResult & { error?: string };
      if (!r.ok || j.error) throw new Error(j.error ?? `Request failed (${r.status})`);
      const st = latest.current.state;
      const owner = (name: string) => {
        const p = st?.players.find((x) => x.id !== you && x.battlefield.some((c) => c.name === name && ids.includes(c.id)));
        return { player: p?.name ?? "", id: p?.battlefield.find((c) => c.name === name && ids.includes(c.id))?.id ?? -1 };
      };
      // A threats-only refresh brings no notes; a note must match a card that was sent.
      const fresh = (ids.length ? (j.data?.notes ?? []) : []).map((n) => ({ ...n, ...owner(n.card), turn: st?.turn ?? 0 })).filter((n) => n.id >= 0);
      setNotes((old) => [...fresh, ...old.filter((o) => !fresh.some((f) => f.id === o.id))].slice(0, 30));
      setRead({ threats: j.data?.threats ?? [], useNow: j.data?.useNow ?? "" });
      setSaves((old) => [...new Set([...old, ...(j.savesFromLosing ?? [])])]);
      if (j.cost) setCost((c) => c + j.cost!);
      setError(null);
      for (const n of fresh) latest.current.onNote?.(`Table read: ${n.card} (${n.player}): ${n.headline}. ${n.plain} ${n.changes}${n.answer ? ` Answer: ${n.answer}` : ""}`);
      if (j.data.useNow) latest.current.onNote?.(`Table read, use now: ${j.data.useNow}`);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      busy.current = false;
      setWorking(false);
      if (pending.current.length || refresh.current) schedule();
    }
  };

  // New nonland, non-token permanents on opponents' battlefields: read them a few seconds after the last one lands.
  useEffect(() => {
    if (!enabled || !state || you == null) return;
    const fresh: number[] = [];
    for (const p of state.players) {
      if (p.id === you) continue;
      for (const c of p.battlefield) {
        if (c.land || c.token || seen.current.has(c.id)) continue;
        seen.current.add(c.id);
        fresh.push(c.id);
      }
    }
    // A name already explained (or on its way) this game: copy its note to the new card, no AI call.
    const nameOf = (id: number) => state.players.flatMap((p) => p.battlefield).find((c) => c.id === id)?.name;
    const pendingNames = new Set(pending.current.map(nameOf));
    const asked: number[] = [];
    const copies: Note[] = [];
    for (const id of fresh) {
      const name = nameOf(id);
      const known = notesRef.current.find((n) => n.card === name);
      const owner = state.players.find((p) => p.battlefield.some((c) => c.id === id));
      if (known) copies.push({ ...known, id, player: owner?.name ?? known.player, turn: state.turn ?? known.turn });
      else if (!pendingNames.has(name)) (asked.push(id), pendingNames.add(name));
    }
    if (copies.length) setNotes((old) => [...copies, ...old].slice(0, 30));
    if (!asked.length) return;
    pending.current.push(...asked);
    schedule();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state, enabled, you]);
  // Send the batch when the turn passes to another player (one call per turn at most), or 25 s after the first card.
  const turnKey = `${state?.turn ?? 0}:${state?.activePlayer ?? ""}`;
  const lastTurnKey = useRef(turnKey);
  useEffect(() => {
    if (lastTurnKey.current === turnKey) return;
    lastTurnKey.current = turnKey;
    if (pending.current.length || refresh.current) {
      if (timer.current) clearTimeout(timer.current);
      timer.current = null;
      void send();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [turnKey]);
  function schedule() {
    if (timer.current) return;
    timer.current = setTimeout(() => {
      timer.current = null;
      void send();
    }, 25000);
  }
  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);

  // The live alert: an opponent at 0 or less life kept alive by a card on their battlefield.
  const alerts: Array<{ big: string; small: string }> = [];
  for (const p of state?.players ?? []) {
    if (p.id === you || p.lost || p.life > 0) continue;
    for (const name of saves) if (p.battlefield.some((c) => c.name === name)) alerts.push({ big: `Remove ${name.split(",")[0]} now: ${p.name} loses`, small: `${p.name} is at ${p.life} life and stays in only because of ${name}. Once it leaves the battlefield, they lose right away.` });
  }
  // Notes for cards still on the battlefield come first; gone ones stay below, dimmed.
  const onField = new Set((state?.players ?? []).flatMap((p) => p.battlefield.map((c) => c.id)));
  // Threats whose cards have all left (exiled Koma) drop out at once, and the list is asked for again.
  const oppNames = new Set((state?.players ?? []).filter((p) => p.id !== you).flatMap((p) => [...p.battlefield, ...p.command].map((c) => c.name)));
  const threats = (read?.threats ?? []).filter((t) => !t.cards?.length || t.cards.some((n) => oppNames.has(n)));
  const gone = (read?.threats.length ?? 0) - threats.length;
  useEffect(() => {
    if (!enabled || !gone) return;
    const sig = (read?.threats ?? []).map((t) => t.threat).join("|");
    if (refreshed.current === sig) return;
    refreshed.current = sig;
    refresh.current = true;
    schedule();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gone, enabled]);
  const open = notes.filter((n) => onField.has(n.id) && !closed.has(n.id));
  const first = open.find((n) => n.id === front) ?? open[0];
  return {
    notes,
    read: read ? { ...read, threats } : null,
    alerts,
    working,
    error,
    cost,
    onField,
    retry: () => void send(),
    // One bubble at a time (so they never overlap): newest first, or the one you reopened. `more` are waiting.
    bubbles: first ? [first] : [],
    more: Math.max(0, open.length - 1),
    close: (id: number) => setClosed((c) => new Set(c).add(id)),
    closeAll: () => setClosed(new Set(notes.map((n) => n.id))),
    reopen: (id: number) => {
      setFront(id);
      setClosed((c) => {
        const next = new Set(c);
        next.delete(id);
        return next;
      });
    },
  };
}

export function TableReadPanel({ r, enabled, onToggle }: { r: ReturnType<typeof useTableRead>; enabled: boolean; onToggle: (on: boolean) => void }) {
  const ai = useAi();
  const [all, setAll] = useState(false);
  const shown = [...r.notes.filter((n) => r.onField.has(n.id)), ...r.notes.filter((n) => !r.onField.has(n.id))];
  return (
    <section aria-label="Table read" className="rounded-lg border border-[var(--line)] bg-[var(--panel)] p-3 text-sm">
      <div className="mb-1 flex items-center gap-2">
        <span className="font-semibold">Table read</span>
        <span className="text-xs text-[var(--muted)]">what opponents&apos; new cards do</span>
        <label className="ml-auto flex items-center gap-1 text-xs text-[var(--muted)]">
          <input type="checkbox" checked={enabled} onChange={(e) => onToggle(e.target.checked)} /> On
        </label>
      </div>
      {!enabled ? (
        <p className="text-xs text-[var(--muted)]">Off. Turn it on to have {ai.Name || "the AI"} explain each card opponents play, rank the threats and say when to use your answers.</p>
      ) : ai.loaded && !ai.configured ? (
        <p className="text-xs text-[var(--warn)]">Needs an AI provider: {ai.problem ?? "set one up in apps/web/.env.local"}.</p>
      ) : (
        <div className="space-y-2">
          {r.alerts.map((a) => (
            <div key={a.big} role="alert" className="rounded-md border-2 border-[var(--bad)] px-2 py-1.5">
              <p className="text-base font-bold leading-tight">⚡ {a.big}</p>
              <p className="mt-0.5 text-[11px] text-[var(--muted)]">{a.small}</p>
            </div>
          ))}
          {r.read?.useNow && <p className="rounded-md border-2 border-[var(--ok)] px-2 py-1.5 text-base font-bold leading-tight">Use now: <span className="font-semibold">{r.read.useNow}</span></p>}
          {!!r.read?.threats.length && (
            <div>
              <p className="text-xs font-semibold uppercase tracking-wide text-[var(--muted)]">Biggest threats</p>
              <ol className="mt-0.5 space-y-1 text-xs">
                {r.read.threats.map((t, i) => (
                  <li key={i}>
                    <span className="font-semibold">{i + 1}. {t.player}:</span> {t.threat}
                    <span className="block text-[11px] text-[var(--muted)]">You: {t.answer}</span>
                  </li>
                ))}
              </ol>
            </div>
          )}
          {r.working && <p className="text-xs text-[var(--muted)]" role="status">Reading the new cards…</p>}
          {r.error && (
            <p className="text-xs text-[var(--bad)]">
              {r.error} <button onClick={r.retry} className="underline">Try again</button>
            </p>
          )}
          {shown.length > 0 && (
            <div>
              <p className="text-xs font-semibold uppercase tracking-wide text-[var(--muted)]">Cards read <span className="font-normal normal-case">(click one to show its bubble again)</span></p>
              <div className="mt-1 flex flex-wrap gap-1">
                {(all ? shown : shown.slice(0, 12)).map((n, k) => (
                  <button
                    key={`${n.id}-${k}`}
                    disabled={!r.onField.has(n.id)}
                    onClick={() => r.reopen(n.id)}
                    title={`${n.headline} ${n.plain} ${n.changes}`}
                    className="rounded-full border px-2 py-0.5 text-xs disabled:opacity-40"
                    style={{ borderColor: DANGER[n.danger].color }}
                  >
                    {n.card}
                  </button>
                ))}
                {shown.length > 12 && <button onClick={() => setAll(!all)} className="text-xs text-[var(--accent)] underline">{all ? "fewer" : `all ${shown.length}`}</button>}
              </div>
            </div>
          )}
          {!shown.length && !r.working && !r.error && <p className="text-xs text-[var(--muted)]">When an opponent plays a card, a bubble over it says what it means for you.</p>}
          {r.cost > 0 && <p className="text-[10px] text-[var(--muted)]">{formatUsd(r.cost)} this game · {ai.Name} can be wrong.</p>}
        </div>
      )}
    </section>
  );
}

/**
 * A bubble over each card the table read explained: what it does and what it changes, right where it was played,
 * with × to close it. Drawn on top of the page (so a board's scroll box can't clip it) and kept over its card as the
 * board moves; a card on a folded board shows no bubble until the board opens.
 */
export function CardBubbles({ r }: { r: ReturnType<typeof useTableRead> }) {
  const [pos, setPos] = useState<Map<number, { x: number; y: number }>>(new Map());
  // Each bubble's measured height, so it can be kept inside the window.
  const heights = useRef(new Map<number, number>());
  const ids = r.bubbles.map((b) => b.id).join(",");
  useEffect(() => {
    if (!ids) return;
    const place = () => {
      const next = new Map<number, { x: number; y: number }>();
      const H = window.innerHeight;
      for (const id of ids.split(",").map(Number)) {
        const el = document.querySelector(`[data-card-id="${id}"]`);
        if (!el) continue;
        const b = el.getBoundingClientRect();
        if (!b.width || b.bottom < 0 || b.top > H) continue;
        const h = heights.current.get(id) ?? 160;
        // Above the card if it fits, else below it; either way inside the window.
        const top = b.top - 8 - h >= 8 ? b.top - 8 - h : b.bottom + 8;
        next.set(id, { x: Math.min(Math.max(b.left + b.width / 2, 150), window.innerWidth - 150), y: Math.max(8, Math.min(top, H - h - 8)) });
      }
      setPos(next);
    };
    place();
    const t = setInterval(place, 400);
    window.addEventListener("scroll", place, true);
    window.addEventListener("resize", place);
    return () => {
      clearInterval(t);
      window.removeEventListener("scroll", place, true);
      window.removeEventListener("resize", place);
    };
  }, [ids]);
  if (typeof document === "undefined" || !r.bubbles.length) return null;
  return createPortal(
    <>
      {r.bubbles.map((n) => {
        const p = pos.get(n.id);
        if (!p) return null;
        return (
          <div
            key={n.id}
            ref={(el) => {
              if (el) heights.current.set(n.id, el.offsetHeight);
            }}
            role="dialog"
            aria-label={`About ${n.card}`}
            className="fixed z-[70] w-[280px] rounded-lg border-2 bg-[var(--panel)] p-2 leading-snug shadow-xl"
            style={{ left: p.x, top: p.y, transform: "translateX(-50%)", borderColor: DANGER[n.danger].color }}
          >
            {/* Small: which card, whose, how dangerous. */}
            <div className="flex items-start gap-1 text-[10px] text-[var(--muted)]">
              <span className="min-w-0 flex-1 truncate">{n.card} · {n.player}</span>
              <span className="shrink-0 font-semibold uppercase tracking-wide" style={{ color: DANGER[n.danger].color }}>{DANGER[n.danger].label}</span>
              <button onClick={() => r.close(n.id)} aria-label={`Close the note on ${n.card}`} className="-mr-1 -mt-1 shrink-0 rounded px-1 text-base leading-none hover:text-[var(--ink)]">×</button>
            </div>
            {/* Big: the one thing to remember. */}
            <p className="mt-0.5 text-base font-bold leading-tight">{n.headline || n.changes}</p>
            {/* Medium: what to do about it. */}
            {n.answer && <p className="mt-1 text-sm"><span className="font-semibold">You: </span>{n.answer}</p>}
            {r.more > 0 && (
              <div className="mt-1 flex gap-3 text-[11px]">
                <button onClick={() => r.close(n.id)} className="font-semibold text-[var(--accent)] hover:underline">Next card ({r.more} more) ›</button>
                <button onClick={r.closeAll} className="text-[var(--muted)] hover:underline">Close all</button>
              </div>
            )}
            {/* Small, on request: the full explanation. */}
            <details className="mt-1 text-[11px] text-[var(--muted)]">
              <summary className="cursor-pointer select-none">What it does</summary>
              <p className="mt-0.5">{n.plain}</p>
              <p className="mt-0.5">{n.changes}</p>
            </details>
          </div>
        );
      })}
    </>,
    document.body,
  );
}
