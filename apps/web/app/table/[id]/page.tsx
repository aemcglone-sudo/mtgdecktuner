"use client";

import { use, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import type { TableCard, TableInfo, TableState } from "@/lib/table";
import { CardPreviewProvider, useCardPreview } from "@/components/CardPreview";

const SEAT_COLORS = ["#2563eb", "#dc2626", "#16a34a", "#a855f7"];
const SPEEDS = [
  { label: "Slow", ms: 1500 },
  { label: "Normal", ms: 700 },
  { label: "Fast", ms: 250 },
  { label: "Instant", ms: 0 },
];
const PHASES: Array<{ key: RegExp; label: string }> = [
  { key: /untap/i, label: "Untap" },
  { key: /upkeep/i, label: "Upkeep" },
  { key: /draw/i, label: "Draw" },
  { key: /main.*(1|pre)|precombat/i, label: "Main 1" },
  { key: /beginning of combat|begin combat|combat.*begin/i, label: "Combat" },
  { key: /attack/i, label: "Attack" },
  { key: /block/i, label: "Block" },
  { key: /damage/i, label: "Damage" },
  { key: /end of combat|combat.*end/i, label: "End combat" },
  { key: /main.*(2|post)|postcombat/i, label: "Main 2" },
  { key: /end of turn|^end/i, label: "End" },
  { key: /cleanup/i, label: "Cleanup" },
];

/** Live game table: Forge plays every seat; the app shows the table as it changes. */
export default function TablePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const [info, setInfo] = useState<TableInfo | null>(null);
  const [state, setState] = useState<TableState | null>(null);
  const [lost, setLost] = useState(false);

  useEffect(() => {
    const es = new EventSource(`/api/table/${id}/stream`);
    es.addEventListener("info", (e) => setInfo(JSON.parse((e as MessageEvent).data)));
    es.addEventListener("state", (e) => setState(JSON.parse((e as MessageEvent).data)));
    es.onerror = () => setLost(true);
    es.onopen = () => setLost(false);
    return () => es.close();
  }, [id]);

  const control = (body: Record<string, unknown>) =>
    fetch(`/api/table/${id}/control`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
      .then((r) => r.json())
      .then((j: { table?: TableInfo }) => j.table && setInfo(j.table));

  const extra = useMemo(() => Object.entries(info?.images ?? {}).map(([name, images]) => ({ name, images })), [info?.images]);
  const seatName = (pid: number) => info?.seats[pid]?.name ?? state?.players.find((p) => p.id === pid)?.name ?? `Player ${pid + 1}`;
  const live = info?.status === "running" || info?.status === "starting";

  return (
    <CardPreviewProvider extra={extra}>
      <div className="relative left-1/2 w-[min(1680px,calc(100vw-2rem))] -translate-x-1/2 space-y-3">
        <header className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg border border-[var(--line)] bg-[var(--panel)] px-4 py-2">
          <Link href="/play" className="text-sm text-[var(--muted)] hover:underline">← Play</Link>
          <span className="font-semibold">Robot game</span>
          {state && (
            <>
              <span className="text-sm tabular-nums">Turn {state.turn}</span>
              <PhaseStrip phase={state.phase} />
              {state.activePlayer !== null && (
                <span className="flex items-center gap-1.5 text-sm">
                  <Dot seat={state.activePlayer} /> {seatName(state.activePlayer)}&apos;s turn
                </span>
              )}
            </>
          )}
          <div className="ml-auto flex items-center gap-2 text-sm">
            {info?.status === "finished" && <span className="font-semibold text-[var(--ok)]">{info.winner ? `${info.winner} won` : "Game over (draw)"}</span>}
            {(info?.status === "failed" || info?.status === "stopped") && <span className="text-[var(--bad)]">{info.message ?? info.status}</span>}
            {info?.status === "starting" && <span className="text-[var(--muted)]">{info.message ?? "Starting…"}</span>}
            {lost && live && <span className="text-[var(--warn)]">reconnecting…</span>}
            {live && (
              <>
                <button onClick={() => void control({ action: info!.paused ? "resume" : "pause" })} className="rounded border border-[var(--line)] px-2 py-0.5">
                  {info!.paused ? "▶ Resume" : "⏸ Pause"}
                </button>
                <select value={info!.delayMs} onChange={(e) => void control({ action: "speed", delayMs: Number(e.target.value) })} className="rounded border border-[var(--line)] bg-[var(--panel)] px-1 py-0.5">
                  {SPEEDS.map((s) => <option key={s.ms} value={s.ms}>{s.label}</option>)}
                  {!SPEEDS.some((s) => s.ms === info!.delayMs) && <option value={info!.delayMs}>{info!.delayMs} ms</option>}
                </select>
                <button onClick={() => void control({ action: "stop" })} className="text-[var(--muted)] hover:underline">Stop</button>
              </>
            )}
          </div>
        </header>

        {!state && <div className="rounded-lg border border-[var(--line)] bg-[var(--panel)] p-10 text-center text-sm text-[var(--muted)]">{info?.message ?? "Connecting…"} (Forge takes 10–20 seconds to load its cards)</div>}

        {state && (
          <div className="grid gap-3 xl:grid-cols-[minmax(0,1fr)_320px]">
            <div className={`grid gap-3 ${state.players.length > 1 ? "lg:grid-cols-2" : ""}`}>
              {state.players.map((p) => (
                <Seat key={p.id} p={p} name={seatName(p.id)} active={state.activePlayer === p.id} priority={state.priorityPlayer === p.id} seatName={seatName} />
              ))}
            </div>
            <aside className="space-y-3">
              <section className="rounded-lg border border-[var(--line)] bg-[var(--panel)] p-3">
                <h2 className="mb-1 text-sm font-semibold">Stack {state.stack.length > 0 && <span className="text-[var(--muted)]">({state.stack.length})</span>}</h2>
                {state.stack.length ? (
                  <ol className="space-y-2">
                    {state.stack.map((s, i) => (
                      <li key={`${s.id}-${i}`} className="flex gap-2 text-xs">
                        {s.card && <CardTile card={{ id: s.id ?? i, name: s.card }} size="sm" />}
                        <div className="min-w-0">
                          <div className="flex items-center gap-1 font-medium">{s.player !== null && <Dot seat={s.player} />}{s.card}</div>
                          <div className="text-[var(--muted)]">{s.text}</div>
                        </div>
                      </li>
                    ))}
                  </ol>
                ) : (
                  <p className="text-xs text-[var(--muted)]">Empty</p>
                )}
              </section>
              <section className="rounded-lg border border-[var(--line)] bg-[var(--panel)] p-3">
                <h2 className="mb-1 text-sm font-semibold">Game log</h2>
                <ol className="max-h-[60vh] space-y-1 overflow-y-auto text-xs">
                  {[...state.log].reverse().map((l, i) => (
                    <li key={`${state.log.length - i}`} className={i === 0 ? "text-[var(--ink)]" : "text-[var(--muted)]"}>{l}</li>
                  ))}
                </ol>
              </section>
            </aside>
          </div>
        )}
      </div>
    </CardPreviewProvider>
  );
}

function Dot({ seat }: { seat: number }) {
  return <span aria-hidden className="inline-block h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: SEAT_COLORS[seat % 4] }} />;
}

function PhaseStrip({ phase }: { phase: string | null }) {
  const idx = phase ? PHASES.findIndex((p) => p.key.test(phase)) : -1;
  return (
    <ol className="hidden items-center gap-0.5 text-[11px] md:flex" title={phase ?? undefined}>
      {PHASES.map((p, i) => (
        <li key={p.label} className={`rounded px-1.5 py-0.5 ${i === idx ? "bg-[var(--accent)] font-medium text-white" : "text-[var(--muted)]"}`}>{p.label}</li>
      ))}
    </ol>
  );
}

type Player = TableState["players"][number];

function Seat({ p, name, active, priority, seatName }: { p: Player; name: string; active: boolean; priority: boolean; seatName: (id: number) => string }) {
  const [showHand, setShowHand] = useState(true);
  const [pile, setPile] = useState<"graveyard" | "exile" | null>(null);
  const bf = p.battlefield;
  const attached = new Map<number, TableCard[]>();
  for (const c of bf) if (c.attachedTo !== undefined) attached.set(c.attachedTo, [...(attached.get(c.attachedTo) ?? []), c]);
  const top = bf.filter((c) => c.attachedTo === undefined);
  const creatures = top.filter((c) => c.creature);
  const others = top.filter((c) => !c.creature && !c.land);
  const lands = top.filter((c) => c.land && !c.creature);
  const landGroups = [...lands.reduce((m, c) => m.set(c.name, [...(m.get(c.name) ?? []), c]), new Map<string, TableCard[]>())];
  const color = SEAT_COLORS[p.id % 4];

  return (
    <section
      className={`relative rounded-lg border bg-[var(--panel)] p-3 transition-shadow ${active ? "shadow-[0_0_0_2px_var(--accent)]" : ""}`}
      style={{
        borderLeftColor: active ? "var(--accent)" : "var(--line)",
        borderRightColor: active ? "var(--accent)" : "var(--line)",
        borderBottomColor: active ? "var(--accent)" : "var(--line)",
        borderTopColor: color,
        borderTopWidth: 4,
      }}
    >
      {p.lost && <div className="absolute inset-0 z-10 flex items-center justify-center rounded-lg bg-[var(--panel)]/80 text-lg font-semibold text-[var(--muted)]">Out</div>}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="min-w-0 truncate font-semibold">{name}</span>
        {priority && <span className="rounded bg-[var(--bg)] px-1.5 text-[11px] text-[var(--muted)]">deciding</span>}
        <span className="ml-auto flex items-baseline gap-3">
          <span className="text-2xl font-bold tabular-nums" style={{ color: p.life <= 10 ? "var(--bad)" : undefined }}>{p.life}</span>
          {p.poison > 0 && <span className="text-sm text-[var(--ok)]" title="Poison counters">☠ {p.poison}</span>}
        </span>
      </div>
      <div className="mt-1 flex flex-wrap gap-x-3 text-xs text-[var(--muted)]">
        <span title="Cards in library">Library {p.library}</span>
        <span>Hand {p.hand.length}</span>
        <button className="hover:underline" onClick={() => setPile(pile === "graveyard" ? null : "graveyard")}>Graveyard {p.graveyard.length}</button>
        <button className="hover:underline" onClick={() => setPile(pile === "exile" ? null : "exile")}>Exile {p.exile.length}</button>
        {p.commanders.map((c) => c.casts > 0 && <span key={c.name} title="Commander tax: {2} per previous cast">{c.name.split(",")[0]} cast {c.casts}×</span>)}
        {p.commanderDamage.map((d) => (
          <span key={d.from + d.fromPlayer} className="flex items-center gap-1" title={`Commander damage from ${d.from} (${seatName(d.fromPlayer)}); 21 loses`}>
            <Dot seat={d.fromPlayer} /> {d.amount}/21
          </span>
        ))}
      </div>

      {pile && (
        <div className="mt-2 rounded bg-[var(--bg)] p-2">
          <div className="mb-1 text-xs font-medium capitalize">{pile}</div>
          <CardRow cards={[...p[pile]].reverse()} size="sm" empty="Empty" />
        </div>
      )}

      <div className="mt-2 space-y-2">
        {p.command.length > 0 && (
          <Zone label="Command zone"><CardRow cards={p.command} attached={attached} /></Zone>
        )}
        <Zone label={`Creatures (${creatures.length})`}><CardRow cards={creatures} attached={attached} empty="None" /></Zone>
        {others.length > 0 && <Zone label="Other permanents"><CardRow cards={others} attached={attached} /></Zone>}
        <Zone label={`Lands (${lands.length}, ${lands.filter((l) => !l.tapped).length} untapped)`}>
          <div className="flex flex-wrap gap-1">
            {landGroups.map(([n, cs]) => (
              <LandChip key={n} name={n} total={cs.length} tapped={cs.filter((c) => c.tapped).length} />
            ))}
            {!lands.length && <span className="text-xs text-[var(--muted)]">None</span>}
          </div>
        </Zone>
        <Zone
          label={
            <>
              Hand ({p.hand.length}){" "}
              <button onClick={() => setShowHand(!showHand)} className="font-normal text-[var(--accent)] hover:underline">{showHand ? "hide" : "show"}</button>
            </>
          }
        >
          {showHand ? <CardRow cards={p.hand} size="sm" empty="Empty" /> : <div className="flex gap-1">{p.hand.map((c) => <div key={c.id} className="h-[42px] w-[30px] rounded bg-[var(--accent)] opacity-60" />)}</div>}
        </Zone>
      </div>
    </section>
  );
}

function Zone({ label, children }: { label: React.ReactNode; children: React.ReactNode }) {
  return (
    <div>
      <div className="mb-0.5 text-[11px] font-semibold uppercase tracking-wide text-[var(--muted)]">{label}</div>
      {children}
    </div>
  );
}

function CardRow({ cards, size = "md", empty, attached }: { cards: TableCard[]; size?: "sm" | "md"; empty?: string; attached?: Map<number, TableCard[]> }) {
  if (!cards.length) return empty ? <span className="text-xs text-[var(--muted)]">{empty}</span> : null;
  return (
    <div className="flex flex-wrap items-end gap-1.5">
      {cards.map((c) => (
        <div key={c.id} className="flex flex-col items-center">
          <CardTile card={c} size={size} />
          {attached?.get(c.id)?.map((a) => (
            <span key={a.id} className="mt-0.5 max-w-[88px] truncate rounded bg-[var(--bg)] px-1 text-[10px]" title={a.name}>+ {a.name}</span>
          ))}
        </div>
      ))}
    </div>
  );
}

/** One card: its image when known (tokens get a text tile), rotated when tapped, with P/T and counters. */
function CardTile({ card, size = "md" }: { card: TableCard; size?: "sm" | "md" }) {
  const preview = useCardPreview();
  const w = size === "sm" ? 46 : 64;
  const h = Math.round(w * 1.395);
  const img = preview?.images.get(card.name)?.[0];
  const box = card.tapped ? { width: h, height: w } : { width: w, height: h };
  const hover = img && preview
    ? { onMouseEnter: (e: React.MouseEvent) => preview.show(card.name, e.clientX, e.clientY), onMouseMove: (e: React.MouseEvent) => preview.move(e.clientX, e.clientY), onMouseLeave: preview.hide }
    : {};
  return (
    <div className="relative shrink-0" style={box} title={img ? undefined : card.name} {...hover}>
      <div
        className={`absolute left-1/2 top-1/2 overflow-hidden rounded-[5px] border transition-transform duration-300 ${card.attacking ? "ring-2 ring-[var(--bad)]" : ""}`}
        style={{ width: w, height: h, transform: `translate(-50%, -50%) rotate(${card.tapped ? 90 : 0}deg)`, borderColor: card.commander ? "#d4a017" : "var(--line)", opacity: card.sick ? 0.85 : 1 }}
      >
        {img ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={img} alt={card.name} width={w} height={h} className="h-full w-full object-cover" loading="lazy" />
        ) : (
          <div className="flex h-full w-full flex-col justify-between bg-[var(--bg)] p-1 text-[9px] leading-tight">
            <span className="font-medium">{card.name}</span>
            {card.token && <span className="text-[var(--muted)]">token</span>}
          </div>
        )}
      </div>
      {card.creature && (
        <span
          className="absolute -bottom-1 -right-1 z-[1] rounded bg-[var(--ink)] px-1 text-[10px] font-bold tabular-nums text-[var(--panel)]"
          style={card.damage ? { background: "var(--bad)" } : undefined}
          title={card.damage ? `${card.damage} damage marked` : undefined}
        >
          {card.power}/{card.damage ? card.toughness! - card.damage : card.toughness}
        </span>
      )}
      {card.counters && (
        <span className="absolute -left-1 -top-1 z-[1] rounded bg-[var(--accent)] px-1 text-[10px] font-semibold text-white" title={Object.entries(card.counters).map(([k, v]) => `${v} ${k}`).join(", ")}>
          {Object.entries(card.counters).map(([k, v]) => `${v}${k.startsWith("P1P1") || k === "+1/+1" ? "+" : ""}`).join(" ")}
        </span>
      )}
    </div>
  );
}

function LandChip({ name, total, tapped }: { name: string; total: number; tapped: number }) {
  const preview = useCardPreview();
  const has = preview?.images.has(name);
  return (
    <span
      className="rounded border border-[var(--line)] bg-[var(--bg)] px-1.5 py-0.5 text-[11px]"
      onMouseEnter={has ? (e) => preview!.show(name, e.clientX, e.clientY) : undefined}
      onMouseMove={has ? (e) => preview!.move(e.clientX, e.clientY) : undefined}
      onMouseLeave={has ? preview!.hide : undefined}
    >
      {name}
      {total > 1 && <span className="tabular-nums"> ×{total}</span>}
      {tapped > 0 && <span className="text-[var(--muted)]"> ({tapped} tapped)</span>}
    </span>
  );
}
