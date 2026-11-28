"use client";

import { createContext, use, useContext, useEffect, useMemo, useRef, useState } from "react";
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
/** How long a change stays highlighted. */
const FRESH_MS = 2500;
/** How long a life-change pop stays on screen. */
const POP_MS = 3500;

interface LifeEvent {
  pid: number;
  from: number;
  to: number;
  cause?: string;
  turn: number;
  at: number;
}

const LIFE_LINE = /^Life: (.+) (-?\d+) > (-?\d+)\.?$/;

/** The log line that most likely changed this player's life: damage to them, or them losing/gaining/paying life. */
function findCause(log: string[], name: string): string | undefined {
  const recent = log.slice(-14).reverse().filter((l) => !LIFE_LINE.test(l));
  const mentions = (l: string) => l.includes(name);
  return (
    recent.find((l) => /damage to/i.test(l) && mentions(l)) ??
    recent.find((l) => mentions(l) && /\b(lose|loses|gain|gains|pay|pays|drain)\b/i.test(l)) ??
    // Otherwise the most recent spell or ability (e.g. Swords to Plowshares gives life to the exiled creature's controller).
    recent.find((l) => /\b(cast|activated|triggered)\b/.test(l)) ??
    recent[0]
  );
}

/** A log line with life changes in bold color and damage emphasized. */
function LogText({ line }: { line: string }) {
  const m = LIFE_LINE.exec(line);
  if (m) {
    const d = Number(m[3]) - Number(m[2]);
    return (
      <span className="font-bold" style={{ color: d < 0 ? "var(--bad)" : "var(--ok)" }}>
        ♥ {m[1]}: {m[2]} → {m[3]} ({d > 0 ? `+${d}` : d})
      </span>
    );
  }
  if (/deals \d+ .*damage/i.test(line)) return <span className="font-semibold">{line}</span>;
  return <>{line}</>;
}

function GameLog({ log, highlight, onClear }: { log: string[]; highlight: string | null; onClear: () => void }) {
  const ref = useRef<HTMLOListElement>(null);
  useEffect(() => {
    if (!highlight) return;
    ref.current?.querySelector("[data-hl='1']")?.scrollIntoView({ block: "center", behavior: "smooth" });
  }, [highlight]);
  let marked = false;
  return (
    <>
      <div className="mb-1 flex items-baseline justify-between">
        <h2 className="text-sm font-semibold">Game log</h2>
        {highlight && <button onClick={onClear} className="text-xs text-[var(--muted)] hover:underline">clear highlight</button>}
      </div>
      <ol ref={ref} className="min-h-0 flex-1 space-y-1 overflow-y-auto text-xs">
        {[...log].reverse().map((l, i) => {
          const hl = !marked && highlight === l;
          if (hl) marked = true;
          return (
            <li
              key={`${log.length - i}`}
              data-hl={hl ? "1" : undefined}
              className={`${i === 0 ? "text-[var(--ink)]" : "text-[var(--muted)]"} ${hl ? "rounded bg-yellow-200 px-1 text-black" : ""}`}
            >
              <LogText line={l} />
            </li>
          );
        })}
      </ol>
    </>
  );
}

/** Card ids that just arrived on the battlefield, so they can glow briefly. */
const FreshCtx = createContext<Set<number>>(new Set());

/** Live game table: Forge plays every seat; the app shows the table as it changes, all on one screen. */
export default function TablePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const [info, setInfo] = useState<TableInfo | null>(null);
  const [state, setState] = useState<TableState | null>(null);
  const [lost, setLost] = useState(false);
  const [top, setTop] = useState(48);
  const [now, setNow] = useState(() => Date.now());
  const seen = useRef(new Map<number, number>()); // card id -> when it arrived on the battlefield
  const lifeFx = useRef(new Map<number, { delta: number; at: number; last: number; cause?: string }>());
  /** Every life change seen, with the log line that most likely caused it. */
  const lifeEvents = useRef<LifeEvent[]>([]);
  const [pauseOnLife, setPauseOnLife] = useState(false);
  const pauseOnLifeRef = useRef(false);
  pauseOnLifeRef.current = pauseOnLife;
  const [highlight, setHighlight] = useState<string | null>(null);
  const [logOpen, setLogOpen] = useState(false);

  useEffect(() => {
    const h = document.querySelector("body > header")?.getBoundingClientRect().bottom;
    if (h) setTop(Math.round(h));
    const t = setInterval(() => setNow(Date.now()), 400);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    const es = new EventSource(`/api/table/${id}/stream`);
    es.addEventListener("info", (e) => setInfo(JSON.parse((e as MessageEvent).data)));
    es.addEventListener("state", (e) => {
      const s = JSON.parse((e as MessageEvent).data) as TableState;
      const t = Date.now();
      const first = seen.current.size === 0;
      const onField = new Set<number>();
      for (const p of s.players) {
        for (const c of p.battlefield) {
          onField.add(c.id);
          if (!seen.current.has(c.id)) seen.current.set(c.id, first ? 0 : t);
        }
        const fx = lifeFx.current.get(p.id);
        if (!fx) lifeFx.current.set(p.id, { delta: 0, at: 0, last: p.life });
        else if (fx.last !== p.life) {
          const keep = t - fx.at < POP_MS ? fx.delta : 0;
          const cause = findCause(s.log, p.name);
          lifeFx.current.set(p.id, { delta: keep + p.life - fx.last, at: t, last: p.life, cause });
          lifeEvents.current = [...lifeEvents.current, { pid: p.id, from: fx.last, to: p.life, cause, turn: s.turn, at: t }].slice(-200);
          if (pauseOnLifeRef.current) pauseNow();
        }
      }
      for (const cid of [...seen.current.keys()]) if (!onField.has(cid)) seen.current.delete(cid);
      setState(s);
    });
    es.onerror = () => setLost(true);
    es.onopen = () => setLost(false);
    return () => es.close();
  }, [id]);

  // Pause from inside the stream handler (the "pause on life change" option).
  function pauseNow() {
    void fetch(`/api/table/${id}/control`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "pause" }) })
      .then((r) => r.json())
      .then((j: { table?: TableInfo }) => j.table && setInfo(j.table));
  }
  const control = (body: Record<string, unknown>) =>
    fetch(`/api/table/${id}/control`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
      .then((r) => r.json())
      .then((j: { table?: TableInfo }) => j.table && setInfo(j.table));

  const extra = useMemo(() => Object.entries(info?.images ?? {}).map(([name, images]) => ({ name, images })), [info?.images]);
  const fresh = useMemo(() => new Set([...seen.current].filter(([, at]) => at && now - at < FRESH_MS).map(([cid]) => cid)), [now, state]);
  const seatName = (pid: number) => info?.seats[pid]?.name ?? state?.players.find((p) => p.id === pid)?.name ?? `Player ${pid + 1}`;
  const live = info?.status === "running" || info?.status === "starting";
  const n = state?.players.length ?? 0;
  const recent = state ? state.log.slice(-3).reverse() : [];
  // While paused, the latest life change stays on screen so you can look at it.
  const lastLifeAt = lifeEvents.current.at(-1)?.at;

  return (
    <CardPreviewProvider extra={extra}>
      <FreshCtx.Provider value={fresh}>
        <div className="fixed inset-x-0 bottom-0 z-20 grid grid-rows-[auto_auto_minmax(0,1fr)] gap-2 bg-[var(--bg)] p-2 sm:p-3" style={{ top }}>
          {/* Top bar: turn, phase, whose turn, controls */}
          <header className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-lg border border-[var(--line)] bg-[var(--panel)] px-3 py-1.5">
            <Link href="/play" className="text-sm text-[var(--muted)] hover:underline">← Play</Link>
            {state ? (
              <>
                <span className="text-sm font-semibold tabular-nums">Turn {state.turn}</span>
                <PhaseStrip phase={state.phase} />
                {state.activePlayer !== null && (
                  <span className="flex min-w-0 items-center gap-1.5 text-sm">
                    <Dot seat={state.activePlayer} /> <span className="truncate">{seatName(state.activePlayer)}&apos;s turn</span>
                  </span>
                )}
              </>
            ) : (
              <span className="text-sm text-[var(--muted)]">{info?.message ?? "Connecting…"}</span>
            )}
            <div className="ml-auto flex items-center gap-2 text-sm">
              {info?.status === "finished" && <span className="font-semibold text-[var(--ok)]">{info.winner ? `${info.winner} won` : "Game over (draw)"}</span>}
              {(info?.status === "failed" || info?.status === "stopped") && <span className="text-[var(--bad)]">{info.message ?? info.status}</span>}
              {lost && live && <span className="text-[var(--warn)]">reconnecting…</span>}
              {live && info && (
                <>
                  <button onClick={() => void control({ action: info.paused ? "resume" : "pause" })} className="rounded border border-[var(--line)] px-2 py-0.5">
                    {info.paused ? "▶ Resume" : "⏸ Pause"}
                  </button>
                  <select value={info.delayMs} onChange={(e) => void control({ action: "speed", delayMs: Number(e.target.value) })} className="rounded border border-[var(--line)] bg-[var(--panel)] px-1 py-0.5" aria-label="Speed">
                    {SPEEDS.map((s) => <option key={s.ms} value={s.ms}>{s.label}</option>)}
                    {!SPEEDS.some((s) => s.ms === info.delayMs) && <option value={info.delayMs}>{info.delayMs} ms</option>}
                  </select>
                  <label className="flex items-center gap-1 text-xs text-[var(--muted)]" title="Stop the game each time a life total changes, so you can see why">
                    <input type="checkbox" checked={pauseOnLife} onChange={(e) => setPauseOnLife(e.target.checked)} /> Pause on life change
                  </label>
                  <button onClick={() => void control({ action: "stop" })} className="text-[var(--muted)] hover:underline">Stop</button>
                </>
              )}
            </div>
          </header>

          {/* What just happened, right above the board */}
          <div className="flex min-h-[2.75rem] items-center gap-3 rounded-lg border border-[var(--line)] bg-[var(--panel)] px-3 py-1.5">
            <span className="text-[11px] font-semibold uppercase tracking-wide text-[var(--muted)]">Now</span>
            <div className="min-w-0 flex-1">
              {recent.length ? (
                <>
                  <div key={state!.log.length} className="truncate text-sm font-medium animate-[ctfade_0.4s_ease-out]"><LogText line={recent[0]!} /></div>
                  <div className="truncate text-xs text-[var(--muted)]">{recent.slice(1).map((l, i) => <span key={i}>{i > 0 && "  ·  "}<LogText line={l} /></span>)}</div>
                </>
              ) : (
                <span className="text-sm text-[var(--muted)]">{state ? "Mulligans…" : "Forge takes 10–20 seconds to load its cards."}</span>
              )}
            </div>
          </div>

          {/* Board + log */}
          <div className="grid min-h-0 gap-2 lg:grid-cols-[minmax(0,1fr)_260px]">
            <div className="relative grid min-h-0 gap-2" style={{ gridTemplateColumns: n > 2 ? "repeat(2, minmax(0, 1fr))" : "minmax(0,1fr)", gridTemplateRows: `repeat(${n > 2 ? 2 : Math.max(1, n)}, minmax(0, 1fr))` }}>
              {state?.players.map((p) => {
                const fx = lifeFx.current.get(p.id);
                return (
                  <Seat
                    key={p.id}
                    p={p}
                    name={seatName(p.id)}
                    active={state.activePlayer === p.id}
                    priority={state.priorityPlayer === p.id}
                    seatName={seatName}
                    pop={
                      fx && fx.at && (now - fx.at < POP_MS || (info?.paused && fx.at === lastLifeAt))
                        ? { delta: fx.delta, cause: fx.cause, key: fx.at }
                        : undefined
                    }
                    history={lifeEvents.current.filter((e) => e.pid === p.id)}
                    onCause={(c) => {
                      setHighlight(c);
                      setLogOpen(true);
                    }}
                  />
                );
              })}
              {state && state.stack.length > 0 && (
                <div className="pointer-events-auto absolute left-1/2 top-1/2 z-10 w-[min(420px,90%)] -translate-x-1/2 -translate-y-1/2 rounded-lg border-2 border-[var(--accent)] bg-[var(--panel)] p-2 shadow-2xl">
                  <div className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-[var(--accent)]">On the stack (top first)</div>
                  <ol className="max-h-56 space-y-1.5 overflow-y-auto">
                    {state.stack.map((s, i) => (
                      <li key={`${s.id}-${i}`} className="flex gap-2 text-xs">
                        {s.card && <CardTile card={{ id: s.id ?? -i, name: s.card }} size="sm" />}
                        <div className="min-w-0">
                          <div className="flex items-center gap-1 font-medium">{s.player !== null && <Dot seat={s.player} />}{s.card}</div>
                          <div className="line-clamp-3 text-[var(--muted)]">{s.text}</div>
                        </div>
                      </li>
                    ))}
                  </ol>
                </div>
              )}
            </div>
            <aside className="hidden min-h-0 flex-col rounded-lg border border-[var(--line)] bg-[var(--panel)] p-2 lg:flex">
              <GameLog log={state?.log ?? []} highlight={highlight} onClear={() => setHighlight(null)} />
            </aside>
          </div>

          {/* On smaller screens the log floats: a button in the corner opens it over the table. */}
          <div className="lg:hidden">
            <button onClick={() => setLogOpen(!logOpen)} className="fixed bottom-4 right-4 z-30 rounded-full bg-[var(--accent)] px-4 py-2 text-sm font-medium text-[var(--on-accent)] shadow-lg">
              {logOpen ? "Close log" : "Game log"}
            </button>
            {logOpen && (
              <div className="fixed bottom-16 right-4 z-30 flex h-[60vh] w-[min(360px,calc(100vw-2rem))] flex-col rounded-lg border border-[var(--line)] bg-[var(--panel)] p-2 shadow-2xl">
                <GameLog log={state?.log ?? []} highlight={highlight} onClear={() => setHighlight(null)} />
              </div>
            )}
          </div>
        </div>
        <style>{`@keyframes ctfade { from { opacity: 0; transform: translateY(-4px) } to { opacity: 1; transform: none } }
@keyframes ctglow { 0% { box-shadow: 0 0 0 3px #facc15, 0 0 14px #facc15 } 100% { box-shadow: 0 0 0 0 transparent } }
@keyframes ctpop { 0% { opacity: 0; transform: translate(-50%, -50%) scale(0.4) } 50% { opacity: 1; transform: translate(-50%, -50%) scale(1.2) } 100% { opacity: 1; transform: translate(-50%, -50%) scale(1) } }
@keyframes ctflash { 0%, 100% { box-shadow: none } 20% { box-shadow: 0 0 0 3px var(--flash), 0 0 24px var(--flash) } }`}</style>
      </FreshCtx.Provider>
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
        <li key={p.label} className={`rounded px-1.5 py-0.5 ${i === idx ? "bg-[var(--accent)] font-medium text-[var(--on-accent)]" : "text-[var(--muted)]"}`}>{p.label}</li>
      ))}
    </ol>
  );
}

type Player = TableState["players"][number];

function Seat({
  p,
  name,
  active,
  priority,
  seatName,
  pop,
  history,
  onCause,
}: {
  p: Player;
  name: string;
  active: boolean;
  priority: boolean;
  seatName: (id: number) => string;
  pop?: { delta: number; cause?: string; key: number };
  history: LifeEvent[];
  onCause: (cause: string) => void;
}) {
  const [showHand, setShowHand] = useState(false);
  const [showLife, setShowLife] = useState(false);
  const lifeDelta = pop?.delta ?? 0;
  const [pile, setPile] = useState<"graveyard" | "exile" | null>(null);
  const bf = p.battlefield;
  const attached = new Map<number, TableCard[]>();
  for (const c of bf) if (c.attachedTo !== undefined) attached.set(c.attachedTo, [...(attached.get(c.attachedTo) ?? []), c]);
  const topLevel = bf.filter((c) => c.attachedTo === undefined);
  const creatures = topLevel.filter((c) => c.creature);
  const others = topLevel.filter((c) => !c.creature && !c.land);
  const lands = topLevel.filter((c) => c.land && !c.creature);
  const landGroups = [...lands.reduce((m, c) => m.set(c.name, [...(m.get(c.name) ?? []), c]), new Map<string, TableCard[]>())];
  const color = SEAT_COLORS[p.id % 4];

  return (
    <section
      className="relative flex min-h-0 flex-col overflow-hidden rounded-lg border bg-[var(--panel)]"
      style={{
        borderLeftColor: active ? "var(--accent)" : "var(--line)",
        borderRightColor: active ? "var(--accent)" : "var(--line)",
        borderBottomColor: active ? "var(--accent)" : "var(--line)",
        borderTopColor: color,
        borderTopWidth: 4,
        boxShadow: active ? "0 0 0 1px var(--accent)" : undefined,
        ...(pop && pop.delta !== 0 ? { ["--flash" as string]: pop.delta < 0 ? "var(--bad)" : "var(--ok)", animation: "ctflash 1.2s ease-out 2" } : {}),
      }}
    >
      {pop && pop.delta !== 0 && (
        <button
          key={pop.key}
          onClick={() => pop.cause && onCause(pop.cause)}
          className="absolute left-1/2 top-1/2 z-20 flex max-w-[85%] flex-col items-center rounded-xl border-2 bg-[var(--panel)] px-4 py-2 shadow-2xl"
          style={{ borderColor: pop.delta < 0 ? "var(--bad)" : "var(--ok)", animation: "ctpop 450ms ease-out forwards" }}
          title={pop.cause ? "Show this in the game log" : undefined}
        >
          <span className="text-4xl font-black tabular-nums" style={{ color: pop.delta < 0 ? "var(--bad)" : "var(--ok)" }}>
            {pop.delta > 0 ? `+${pop.delta}` : pop.delta}
          </span>
          <span className="text-xs font-medium">{name}: {p.life} life</span>
          {pop.cause && <span className="mt-0.5 line-clamp-2 text-center text-[11px] text-[var(--muted)]">{pop.cause}</span>}
        </button>
      )}
      {p.lost && <div className="absolute inset-0 z-10 flex items-center justify-center bg-[var(--panel)]/80 text-lg font-semibold text-[var(--muted)]">Out</div>}

      {/* Header: name, life, counts */}
      <div className="flex items-center gap-2 border-b border-[var(--line)] px-2.5 py-1">
        <span className="min-w-0 truncate text-sm font-semibold">{name}</span>
        {priority && <span className="shrink-0 rounded bg-[var(--bg)] px-1.5 text-[10px] text-[var(--muted)]">deciding</span>}
        <span className="ml-auto flex shrink-0 items-baseline gap-2">
          {lifeDelta !== 0 && (
            <span className="text-sm font-bold tabular-nums" style={{ color: lifeDelta < 0 ? "var(--bad)" : "var(--ok)" }}>
              {lifeDelta > 0 ? `+${lifeDelta}` : lifeDelta}
            </span>
          )}
          <button
            onClick={() => setShowLife(!showLife)}
            title="Life history"
            className="text-2xl font-bold leading-none tabular-nums hover:underline"
            style={{ color: p.life <= 10 ? "var(--bad)" : undefined }}
          >
            {p.life}
          </button>
          {p.poison > 0 && <span className="text-xs text-[var(--ok)]" title="Poison counters">☠{p.poison}</span>}
        </span>
      </div>
      <div className="flex flex-wrap gap-x-2.5 px-2.5 pt-0.5 text-[11px] text-[var(--muted)]">
        <span>Library {p.library}</span>
        <button className="hover:underline" onClick={() => setShowHand(!showHand)}>Hand {p.hand.length} {showHand ? "▾" : "▸"}</button>
        <button className="hover:underline" onClick={() => setPile(pile === "graveyard" ? null : "graveyard")}>Graveyard {p.graveyard.length}</button>
        <button className="hover:underline" onClick={() => setPile(pile === "exile" ? null : "exile")}>Exile {p.exile.length}</button>
        {p.commanders.map((c) => c.casts > 0 && <span key={c.name} title="Commander tax: {2} per previous cast">{c.name.split(",")[0]} cast {c.casts}×</span>)}
        {p.commanderDamage.map((d) => (
          <span key={d.from + d.fromPlayer} className="flex items-center gap-1" title={`Commander damage from ${d.from} (${seatName(d.fromPlayer)}); 21 loses`}>
            <Dot seat={d.fromPlayer} /> {d.amount}/21
          </span>
        ))}
      </div>

      {showLife && (
        <div className="absolute right-2 top-10 z-20 max-h-[70%] w-72 overflow-y-auto rounded-lg border border-[var(--line)] bg-[var(--panel)] p-2 text-xs shadow-2xl">
          <div className="mb-1 flex justify-between font-semibold">
            Life changes <button onClick={() => setShowLife(false)} className="font-normal text-[var(--muted)] hover:underline">close</button>
          </div>
          {history.length ? (
            <ol className="space-y-1">
              {[...history].reverse().map((e) => (
                <li key={e.at}>
                  <button onClick={() => e.cause && onCause(e.cause)} className="text-left hover:underline">
                    <span className="font-bold" style={{ color: e.to < e.from ? "var(--bad)" : "var(--ok)" }}>
                      {e.from} → {e.to} ({e.to - e.from > 0 ? "+" : ""}{e.to - e.from})
                    </span>{" "}
                    <span className="text-[var(--muted)]">turn {e.turn}</span>
                    {e.cause && <span className="block text-[var(--muted)]">{e.cause}</span>}
                  </button>
                </li>
              ))}
            </ol>
          ) : (
            <p className="text-[var(--muted)]">No changes yet.</p>
          )}
        </div>
      )}

      {/* Zones: each is one row that scrolls sideways when crowded, so the seat keeps its size */}
      <div className="min-h-0 flex-1 space-y-1 overflow-y-auto px-2.5 py-1">
        {(showHand || pile) && (
          <div className="rounded bg-[var(--bg)] p-1.5">
            {showHand && <Zone label={`Hand (${p.hand.length})`}><CardRow cards={p.hand} size="sm" empty="Empty" /></Zone>}
            {pile && <Zone label={pile === "graveyard" ? "Graveyard (newest first)" : "Exile"}><CardRow cards={[...p[pile]].reverse()} size="sm" empty="Empty" /></Zone>}
          </div>
        )}
        <div className="flex gap-3">
          {p.command.length > 0 && (
            <Zone label="Command"><CardRow cards={p.command} attached={attached} /></Zone>
          )}
          <div className="min-w-0 flex-1">
            <Zone label={`Creatures ${creatures.length}`}><CardRow cards={creatures} attached={attached} empty="—" /></Zone>
          </div>
        </div>
        {others.length > 0 && <Zone label="Other permanents"><CardRow cards={others} attached={attached} /></Zone>}
        <Zone label={`Lands ${lands.length} (${lands.filter((l) => !l.tapped).length} untapped)`}>
          <div className="flex flex-wrap gap-1">
            {landGroups.map(([nm, cs]) => (
              <LandChip key={nm} name={nm} total={cs.length} tapped={cs.filter((c) => c.tapped).length} ids={cs.map((c) => c.id)} />
            ))}
            {!lands.length && <span className="text-xs text-[var(--muted)]">—</span>}
          </div>
        </Zone>
      </div>
    </section>
  );
}

function Zone({ label, children }: { label: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <div className="text-[10px] font-semibold uppercase tracking-wide text-[var(--muted)]">{label}</div>
      {children}
    </div>
  );
}

function CardRow({ cards, size = "md", empty, attached }: { cards: TableCard[]; size?: "sm" | "md"; empty?: string; attached?: Map<number, TableCard[]> }) {
  if (!cards.length) return empty ? <span className="text-xs text-[var(--muted)]">{empty}</span> : null;
  return (
    <div className="flex items-end gap-1.5 overflow-x-auto pb-1.5 pt-1">
      {cards.map((c) => (
        <div key={c.id} className="flex shrink-0 flex-col items-center">
          <CardTile card={c} size={size} />
          {attached?.get(c.id)?.map((a) => (
            <span key={a.id} className="mt-0.5 max-w-[80px] truncate rounded bg-[var(--bg)] px-1 text-[10px]" title={a.name}>+ {a.name}</span>
          ))}
        </div>
      ))}
    </div>
  );
}

/** One card: its image when known (tokens get a text tile), sideways when tapped, with P/T and counters. */
function CardTile({ card, size = "md" }: { card: TableCard; size?: "sm" | "md" }) {
  const preview = useCardPreview();
  const fresh = useContext(FreshCtx).has(card.id);
  const w = size === "sm" ? 40 : 54;
  const h = Math.round(w * 1.395);
  const img = preview?.images.get(card.name)?.[0];
  const box = card.tapped ? { width: h, height: w } : { width: w, height: h };
  const hover = img && preview
    ? { onMouseEnter: (e: React.MouseEvent) => preview.show(card.name, e.clientX, e.clientY), onMouseMove: (e: React.MouseEvent) => preview.move(e.clientX, e.clientY), onMouseLeave: preview.hide }
    : {};
  return (
    <div className="relative shrink-0" style={box} title={img ? undefined : card.name} {...hover}>
      <div
        className={`absolute left-1/2 top-1/2 overflow-hidden rounded-[4px] border transition-transform duration-300 ${card.attacking ? "ring-2 ring-[var(--bad)]" : ""}`}
        style={{
          width: w,
          height: h,
          transform: `translate(-50%, -50%) rotate(${card.tapped ? 90 : 0}deg)`,
          borderColor: card.commander ? "#d4a017" : "var(--line)",
          animation: fresh ? `ctglow ${FRESH_MS}ms ease-out` : undefined,
        }}
      >
        {img ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={img} alt={card.name} width={w} height={h} className="h-full w-full object-cover" loading="lazy" />
        ) : (
          <div className="flex h-full w-full flex-col justify-between bg-[var(--bg)] p-0.5 text-[8px] leading-tight">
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
        <span className="absolute -left-1 -top-1 z-[1] rounded bg-[var(--accent)] px-1 text-[10px] font-semibold text-[var(--on-accent)]" title={Object.entries(card.counters).map(([k, v]) => `${v} ${k}`).join(", ")}>
          {Object.values(card.counters).reduce((a, b) => a + b, 0)}
        </span>
      )}
    </div>
  );
}

function LandChip({ name, total, tapped, ids }: { name: string; total: number; tapped: number; ids: number[] }) {
  const preview = useCardPreview();
  const freshSet = useContext(FreshCtx);
  const isFresh = ids.some((i) => freshSet.has(i));
  const has = preview?.images.has(name);
  return (
    <span
      className="rounded border border-[var(--line)] bg-[var(--bg)] px-1.5 py-0.5 text-[11px]"
      style={{ animation: isFresh ? `ctglow ${FRESH_MS}ms ease-out` : undefined }}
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
