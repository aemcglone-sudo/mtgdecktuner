"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { type AuditReport, type Color, type ResolvedEntry, type SbAction, adviseKeep, recommendPlays, type SbCard, type SbState, type SbZone, SB_ZONE_NAMES, newSandbox, sandboxReducer } from "@commander-tuner/core";
import { CardPreviewProvider, useCardPreview } from "@/components/CardPreview";
import { AdviceBox, CoachFrame, KeepBox, adviceCards, adviceSteps, useHints } from "@/components/PlayAdvice";
import { GamePlanView, useGamePlan } from "@/components/GamePlan";

const COUNTS = [1, 2, 3, 4, 5, 7, 10];
const COUNTER_KINDS = ["+1/+1", "-1/-1", "loyalty", "charge", "shield"];
const MOVES: Array<{ to: SbZone; bottom?: boolean; label: string }> = [
  { to: "hand", label: "Hand" },
  { to: "battlefield", label: "Battlefield" },
  { to: "graveyard", label: "Graveyard" },
  { to: "exile", label: "Exile" },
  { to: "library", label: "Top of library" },
  { to: "library", bottom: true, label: "Bottom of library" },
  { to: "command", label: "Command zone" },
];

type Images = Map<string, string[]>;
type Dialog =
  | { kind: "pile"; zone: "graveyard" | "exile" | "library" }
  | { kind: "look"; n: number }
  | { kind: "arrange"; n: number; what: "Scry" | "Surveil" }
  | { kind: "token" };

/** A tabletop for your deck: you move the cards; the turn button untaps and draws. Saved in this browser. */
export default function SandboxPage() {
  const { id } = useParams<{ id: string }>();
  const [entries, setEntries] = useState<ResolvedEntry[] | null>(null);
  const [audit, setAudit] = useState<AuditReport | undefined>();
  const [identity, setIdentity] = useState<Color[]>([]);
  const [hints, setHints] = useHints();
  const [deckName, setDeckName] = useState("");
  const [version, setVersion] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [history, setHistory] = useState<SbState[]>([]);
  const state = history.at(-1);
  const [n, setN] = useState(1);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [menu, setMenu] = useState<{ uid: number; x: number; y: number } | null>(null);
  const key = `ct-sandbox-${id}`;

  const deckCards = useMemo(
    () => (entries ?? []).filter((e) => e.card).map((e) => ({ name: e.card!.name, qty: e.quantity, land: /\bLand\b/.test(e.card!.typeLine.split(" // ")[0]!), commander: e.isCommander })),
    [entries],
  );
  const images: Images = useMemo(() => {
    const m: Images = new Map();
    for (const e of entries ?? []) {
      const urls = e.card?.faceImageUris?.length ? e.card.faceImageUris : e.card?.imageUri ? [e.card.imageUri] : [];
      if (e.card && urls.length) m.set(e.card.name, urls);
    }
    return m;
  }, [entries]);

  useEffect(() => {
    fetch(`/api/decks/${id}`)
      .then((r) => r.json())
      .then((j: { deck?: { name: string; updatedAt: string }; analysis?: { entries: ResolvedEntry[]; audit: AuditReport; validation: { commanderIdentity: Color[] } }; error?: string }) => {
        if (!j.analysis || !j.deck) throw new Error(j.error ?? "Couldn't load the deck.");
        setDeckName(j.deck.name);
        setVersion(j.deck.updatedAt);
        setAudit(j.analysis.audit);
        setIdentity(j.analysis.validation.commanderIdentity);
        setEntries(j.analysis.entries);
      })
      .catch((e: Error) => setError(e.message));
  }, [id]);

  // Start (or resume a saved game of this deck version).
  useEffect(() => {
    if (!entries || history.length) return;
    try {
      const saved = JSON.parse(localStorage.getItem(key) ?? "null") as { version: string; state: SbState } | null;
      if (saved && saved.version === version && saved.state?.zones) {
        setHistory([saved.state]);
        return;
      }
    } catch {
      /* no saved game */
    }
    setHistory([newSandbox(deckCards)]);
  }, [entries, deckCards, version, key, history.length]);
  useEffect(() => {
    if (!state) return;
    try {
      localStorage.setItem(key, JSON.stringify({ version, state }));
    } catch {
      /* storage unavailable: the game just won't survive a reload */
    }
  }, [state, key, version]);

  const act = useCallback((a: SbAction) => setHistory((h) => (h.length ? [...h.slice(-80), sandboxReducer(h.at(-1)!, a)] : h)), []);
  const undo = useCallback(() => setHistory((h) => (h.length > 1 ? h.slice(0, -1) : h)), []);
  const restart = () => setHistory([newSandbox(deckCards)]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.closest("input, textarea, select")) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        undo();
      } else if (e.key === "Escape") {
        setMenu(null);
        setDialog(null);
      } else if (!e.ctrlKey && !e.metaKey && state && state.turn > 0 && !dialog) {
        if (e.key === "n") act({ t: "nextTurn" });
        else if (e.key === "d") act({ t: "draw", n: 1 });
        else if (e.key === "u") act({ t: "untapAll" });
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [undo, act, state, dialog]);

  const cards = useMemo(() => adviceCards(entries ?? [], audit), [entries, audit]);
  const advice = useMemo(() => {
    if (!state || state.turn === 0) return undefined;
    const z = state.zones;
    return recommendPlays(
      {
        turn: state.turn,
        hand: z.hand.map((c) => c.name),
        battlefield: z.battlefield.map((c) => ({ name: c.name, tapped: c.tapped, sick: c.enteredTurn === state.turn })),
        command: z.command.filter((c) => c.commander).map((c) => ({ name: c.name, casts: c.casts ?? 0 })),
        landPlayed: state.landsThisTurn > 0,
        landsPlayed: state.landsThisTurn,
      },
      cards,
      identity,
    );
  }, [state, cards, identity]);
  const opening = useMemo(() => {
    if (!state || state.turn !== 0 || !cards.size) return undefined;
    const names = (zn: SbZone) => state.zones[zn].map((c) => c.name);
    return adviseKeep({ hand: names("hand"), library: names("library"), command: names("command"), mulligans: state.mulligans, toBottom: state.toBottom }, cards, identity);
  }, [state, cards, identity]);
  /** Do the suggested plays: the land, then each spell in order. */
  const doAdvice = () => {
    if (!state || !advice) return;
    const take = (name: string, zones: SbZone[]) => {
      for (const zn of zones) {
        const c = state.zones[zn].find((x) => x.name === name && !used.has(x.uid));
        if (c) {
          used.add(c.uid);
          return c.uid;
        }
      }
      return undefined;
    };
    const used = new Set<number>();
    const steps: SbAction[] = [];
    const play = (name: string, from: SbZone[]) => {
      const uid = take(name, from);
      if (uid) steps.push({ t: "move", uid, to: "battlefield" });
    };
    for (const l of advice.lands) if (!l.afterCasts) play(l.name, ["hand"]);
    for (const c of advice.casts) play(c.name, c.fromCommand ? ["command"] : ["hand"]);
    for (const l of advice.lands) if (l.afterCasts) play(l.name, ["hand"]);
    let next = steps.reduce((s, a) => sandboxReducer(s, a), state);
    // Tap the mana the plays use.
    const tapped = new Set<number>();
    for (const name of advice.tap) {
      const c = next.zones.battlefield.find((x) => x.name === name && !x.tapped && !tapped.has(x.uid));
      if (c) {
        tapped.add(c.uid);
        next = sandboxReducer(next, { t: "tap", uid: c.uid });
      }
    }
    setHistory((h) => [...h.slice(-80), next]);
  };
  // Suggested cards by name -> their step numbers (two copies of a card can both be suggested).
  const suggested = new Map<string, number[]>();
  if (advice) adviceSteps(advice).forEach((st, i) => suggested.set(st.name, [...(suggested.get(st.name) ?? []), i + 1]));

  // Hooks before the early returns below.
  const plan = useGamePlan(Number(id), entries ?? undefined, audit);
  if (error) return <p className="text-[var(--bad)]">{error}</p>;
  if (!state || !entries) return <p className="text-[var(--muted)]">Loading your deck…</p>;
  const z = state.zones;
  const pregame = state.turn === 0;
  const btn = "rounded-md border border-[var(--line)] bg-[var(--bg)] px-2.5 py-1 text-sm hover:border-[var(--accent)] disabled:opacity-40";

  return (
    <CardPreviewProvider entries={entries}>
      <ImagesCtx.Provider value={images}>
        <div className="space-y-2" onClick={() => setMenu(null)}>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <Link href={`/decks/${id}`} className="text-sm text-[var(--muted)] hover:underline">← {deckName}</Link>
            <h1 className="text-lg font-semibold">Sandbox</h1>
            <span className="text-sm text-[var(--muted)]">You move the cards; no rules are enforced. Drag cards between zones, click to play or tap, ⋯ for more.</span>
          </div>

          {/* Controls */}
          <div className="flex flex-wrap items-center gap-2 rounded-lg border border-[var(--line)] bg-[var(--panel)] px-3 py-2">
            <span className="text-sm font-semibold tabular-nums">{pregame ? "Opening hand" : `Turn ${state.turn}`}</span>
            <span className="flex items-center gap-1 text-sm">
              <button onClick={() => act({ t: "life", delta: -1 })} className={btn} aria-label="Lose 1 life">−</button>
              <span className="w-10 text-center font-semibold tabular-nums" aria-label="Life">{state.life}</span>
              <button onClick={() => act({ t: "life", delta: 1 })} className={btn} aria-label="Gain 1 life">+</button>
            </span>
            {pregame ? (
              <>
                <button onClick={() => act({ t: "mulligan" })} className={btn}>Mulligan</button>
                <button disabled={state.toBottom > 0} onClick={() => act({ t: "keep", onPlay: true })} className="rounded-md bg-[var(--accent)] px-3 py-1 text-sm font-semibold text-[var(--on-accent)] disabled:opacity-40">Keep, on the play</button>
                <button disabled={state.toBottom > 0} onClick={() => act({ t: "keep", onPlay: false })} className={btn}>Keep, on the draw</button>
                {state.toBottom > 0 && <span className="text-sm text-[var(--warn)]">Put {state.toBottom} card{state.toBottom > 1 ? "s" : ""} from your hand on the bottom (the “Bottom” button on each card).</span>}
              </>
            ) : (
              <>
                <button onClick={() => act({ t: "nextTurn" })} className="rounded-md bg-[var(--accent)] px-3 py-1 text-sm font-semibold text-[var(--on-accent)]" title="Untap everything and draw a card (N)">Next turn</button>
                <button onClick={() => act({ t: "untapAll" })} className={btn} title="U">Untap all</button>
                <label className="flex items-center gap-1 text-xs text-[var(--muted)]">
                  Cards
                  <select value={n} onChange={(e) => setN(Number(e.target.value))} className="rounded border border-[var(--line)] bg-[var(--panel)] px-1 py-0.5 text-sm text-[var(--ink)]" aria-label="How many cards">
                    {COUNTS.map((k) => <option key={k} value={k}>{k}</option>)}
                  </select>
                </label>
                <button onClick={() => act({ t: "draw", n })} className={btn} title="D draws one">Draw {n}</button>
                <button onClick={() => setDialog({ kind: "look", n })} className={btn}>Look at top {n}</button>
                <button onClick={() => setDialog({ kind: "arrange", n, what: "Scry" })} className={btn}>Scry {n}</button>
                <button onClick={() => setDialog({ kind: "arrange", n, what: "Surveil" })} className={btn}>Surveil {n}</button>
                <button onClick={() => act({ t: "mill", n })} className={btn}>Mill {n}</button>
                <button onClick={() => setDialog({ kind: "pile", zone: "library" })} className={btn}>Search library</button>
                <button onClick={() => act({ t: "shuffle" })} className={btn}>Shuffle</button>
                <button onClick={() => setDialog({ kind: "token" })} className={btn}>Token</button>
              </>
            )}
            <span className="ml-auto flex gap-2">
              <button disabled={history.length < 2} onClick={undo} className={btn} title="Ctrl+Z">↶ Undo</button>
              <button onClick={() => confirm("Start a new game with a fresh shuffle?") && restart()} className={btn}>New game</button>
            </span>
          </div>

          <div className="grid gap-2 lg:grid-cols-[minmax(0,1fr)_260px]">
            <div className="space-y-2">
              <div className="grid gap-2 md:grid-cols-[auto_minmax(0,1fr)]">
                <Zone zone="command" title="Command zone" act={act} cards={z.command} setMenu={setMenu} suggested={hints ? suggested : undefined} />
                <Zone zone="battlefield" title={`Battlefield (${z.battlefield.length})`} act={act} cards={z.battlefield} setMenu={setMenu} battlefield />
              </div>
              <Zone zone="hand" title={`Hand (${z.hand.length})`} act={act} cards={z.hand} setMenu={setMenu} toBottom={state.toBottom > 0} suggested={hints ? suggested : undefined} />
              <div className="grid grid-cols-3 gap-2">
                <Pile label="Library" zone="library" count={z.library.length} act={act} onOpen={() => setDialog({ kind: "pile", zone: "library" })} />
                <Pile label="Graveyard" zone="graveyard" count={z.graveyard.length} top={z.graveyard.at(-1)} act={act} onOpen={() => setDialog({ kind: "pile", zone: "graveyard" })} />
                <Pile label="Exile" zone="exile" count={z.exile.length} top={z.exile.at(-1)} act={act} onOpen={() => setDialog({ kind: "pile", zone: "exile" })} />
              </div>
            </div>
            <div className="space-y-2">
            <CoachFrame right={<label className="flex items-center gap-1 text-xs text-[var(--muted)]"><input type="checkbox" checked={hints} onChange={(e) => setHints(e.target.checked)} /> Coach on</label>}>
            <section aria-label="Suggestions">
              <div className="mb-1 text-sm font-semibold">{pregame ? "Keep or mulligan?" : "Suggested play"}</div>
              {!hints ? (
                <p className="text-xs text-[var(--muted)]">The coach is off.</p>
              ) : pregame ? (
                opening ? (
                  <>
                    {state.toBottom > 0 && <p className="mb-1 text-xs text-[var(--muted)]">This judges all {state.zones.hand.length} cards; you'll keep {state.zones.hand.length - state.toBottom} after putting {state.toBottom} on the bottom.</p>}
                    <KeepBox advice={opening} />
                  </>
                ) : null
              ) : advice ? (
                <AdviceBox advice={advice} onDo={doAdvice} />
              ) : null}
            </section>
            {plan && hints && (
              <div className="mt-2 border-t border-[var(--coach)]/30 pt-2">
                <GamePlanView plan={plan} open={pregame} deckHref={`/decks/${id}`} narrow />
              </div>
            )}
            </CoachFrame>
            <aside className="flex max-h-[60vh] flex-col rounded-lg border border-[var(--line)] bg-[var(--panel)] p-2" aria-label="Game log">
              <div className="mb-1 text-sm font-semibold">Log</div>
              <ol className="min-h-0 flex-1 space-y-0.5 overflow-y-auto text-xs">
                {[...state.log].reverse().map((l, i) => <li key={state.log.length - i} className={i === 0 ? "font-medium" : "text-[var(--muted)]"}>{l}</li>)}
              </ol>
            </aside>
            </div>
          </div>
        </div>

        {menu && <CardMenu state={state} uid={menu.uid} x={menu.x} y={menu.y} act={act} close={() => setMenu(null)} />}
        {dialog && <SandboxDialog dialog={dialog} state={state} act={act} close={() => setDialog(null)} />}
      </ImagesCtx.Provider>
    </CardPreviewProvider>
  );
}

const ImagesCtx = createContext<Images>(new Map());

type SetMenu = (m: { uid: number; x: number; y: number } | null) => void;

function Zone({ zone, title, cards, act, setMenu, battlefield, toBottom, suggested }: { zone: SbZone; title: string; cards: SbCard[]; act: (a: SbAction) => void; setMenu: SetMenu; battlefield?: boolean; toBottom?: boolean; suggested?: Map<string, number[]> }) {
  const [over, setOver] = useState(false);
  const drop = {
    onDragOver: (e: React.DragEvent) => {
      e.preventDefault();
      setOver(true);
    },
    onDragLeave: () => setOver(false),
    onDrop: (e: React.DragEvent) => {
      e.preventDefault();
      setOver(false);
      const uid = Number(e.dataTransfer.getData("text/sandbox-card"));
      if (uid) act({ t: "move", uid, to: zone });
    },
  };
  const rows = battlefield ? [cards.filter((c) => !c.land), cards.filter((c) => c.land)] : [cards];
  // Hand each suggested name's step numbers to its copies in order.
  const given = new Map<string, number>();
  const stepFor = (c: SbCard) => {
    const steps = suggested?.get(c.name);
    if (!steps) return undefined;
    const k = given.get(c.name) ?? 0;
    given.set(c.name, k + 1);
    return steps[k];
  };
  return (
    <section {...drop} aria-label={SB_ZONE_NAMES[zone]} className={`min-h-[150px] rounded-lg border bg-[var(--panel)] p-2 ${over ? "border-[var(--accent)]" : "border-[var(--line)]"} ${battlefield ? "min-h-[320px]" : ""}`}>
      <div className="mb-1 text-xs font-semibold uppercase tracking-wide text-[var(--muted)]">{title}</div>
      {rows.map((row, i) => (
        <div key={i} className={`flex flex-wrap gap-2 ${i > 0 ? "mt-3 border-t border-dashed border-[var(--line)] pt-2" : ""}`}>
          {row.map((c) => (
            <Tile
              key={c.uid}
              card={c}
              step={stepFor(c)}
              onClick={() => (zone === "battlefield" ? act({ t: "tap", uid: c.uid }) : zone === "hand" || zone === "command" ? act({ t: "move", uid: c.uid, to: "battlefield" }) : undefined)}
              setMenu={setMenu}
              extra={toBottom && zone === "hand" ? <button onClick={(e) => (e.stopPropagation(), act({ t: "move", uid: c.uid, to: "library", bottom: true }))} className="absolute inset-x-1 bottom-1 rounded bg-[var(--warn)] px-1 text-[11px] font-semibold text-black">Bottom</button> : undefined}
            />
          ))}
          {!row.length && <span className="text-xs text-[var(--muted)]">{battlefield ? (i === 0 ? "Drop or click cards from your hand to play them." : "Lands") : "Empty"}</span>}
        </div>
      ))}
    </section>
  );
}

function Tile({ card, onClick, setMenu, extra, small, step }: { card: SbCard; onClick?: () => void; setMenu?: SetMenu; extra?: React.ReactNode; small?: boolean; step?: number }) {
  const glow = step !== undefined;
  const images = useContext(ImagesCtx);
  const preview = useCardPreview();
  const urls = images.get(card.name);
  const src = urls?.[card.flipped && urls.length > 1 ? 1 : 0];
  const w = small ? 64 : 92;
  const open = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setMenu?.({ uid: card.uid, x: e.clientX, y: e.clientY });
  };
  return (
    <div className="relative shrink-0 transition-transform" style={{ width: card.tapped ? w * 1.4 : w, height: w * 1.4 }}>
      <button
        draggable
        onDragStart={(e) => e.dataTransfer.setData("text/sandbox-card", String(card.uid))}
        onClick={(e) => (e.stopPropagation(), onClick?.())}
        onContextMenu={setMenu ? open : undefined}
        onMouseEnter={preview && urls ? (e) => preview.show(card.name, e.clientX, e.clientY, e.currentTarget as Element) : undefined}
        onMouseMove={preview && urls ? (e) => preview.move(e.clientX, e.clientY) : undefined}
        onMouseLeave={preview?.hide}
        aria-label={`${card.name}${card.tapped ? " (tapped)" : ""}`}
        className={`absolute left-0 top-0 overflow-hidden rounded-md border border-[var(--line)] bg-[var(--bg)] text-left shadow-sm transition-transform ${glow ? "ct-coach-glow" : ""}`}
        style={{ width: w, height: w * 1.4, transform: card.tapped ? `translate(${w * 0.2}px, ${w * 0.2}px) rotate(90deg)` : undefined, animation: glow ? "ctcoach 1.6s ease-in-out infinite" : undefined }}
        title={glow ? `Coach: play this (step ${step})` : undefined}
      >
        {src && !card.token ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={src} alt="" className="h-full w-full object-cover" draggable={false} />
        ) : (
          <span className="flex h-full flex-col justify-between p-1.5 text-[11px] font-medium">
            <span>{card.name}{card.token && <span className="block text-[10px] text-[var(--muted)]">token</span>}</span>
            {card.note && <span className="self-end text-sm font-bold">{card.note}</span>}
          </span>
        )}
      </button>
      {glow && (
        <span className="pointer-events-none absolute -right-2 -top-2 z-[2] flex h-6 w-6 items-center justify-center rounded-full bg-[var(--coach)] text-xs font-bold text-white shadow">{step}</span>
      )}
      {card.counters && Object.keys(card.counters).length > 0 && (
        <span className="pointer-events-none absolute left-1 top-1 z-10 flex flex-col gap-0.5">
          {Object.entries(card.counters).map(([k, v]) => <span key={k} className="rounded bg-black/80 px-1 text-[10px] font-bold text-white">{v}× {k}</span>)}
        </span>
      )}
      {setMenu && (
        <button onClick={open} className="absolute right-1 top-1 z-10 rounded bg-black/70 px-1 text-xs leading-4 text-white" aria-label={`More for ${card.name}`}>⋯</button>
      )}
      {extra}
    </div>
  );
}

function Pile({ label, zone, count, top, act, onOpen }: { label: string; zone: SbZone; count: number; top?: SbCard; act: (a: SbAction) => void; onOpen: () => void }) {
  const [over, setOver] = useState(false);
  return (
    <button
      onClick={onOpen}
      onDragOver={(e) => (e.preventDefault(), setOver(true))}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        const uid = Number(e.dataTransfer.getData("text/sandbox-card"));
        if (uid) act({ t: "move", uid, to: zone });
      }}
      className={`flex items-center gap-2 rounded-lg border bg-[var(--panel)] p-2 text-left text-sm ${over ? "border-[var(--accent)]" : "border-[var(--line)]"}`}
    >
      <span className="font-semibold">{label}</span>
      <span className="tabular-nums text-[var(--muted)]">{count}</span>
      {top && <span className="ml-auto truncate text-xs text-[var(--muted)]">top: {top.name}</span>}
    </button>
  );
}

function CardMenu({ state, uid, x, y, act, close }: { state: SbState; uid: number; x: number; y: number; act: (a: SbAction) => void; close: () => void }) {
  const found = SB_ZONES_LIST.map((zone) => ({ zone, card: state.zones[zone].find((c) => c.uid === uid) })).find((f) => f.card);
  const [custom, setCustom] = useState("");
  const ref = useRef<HTMLDivElement>(null);
  if (!found?.card) return null;
  const { zone, card } = found;
  const item = "block w-full rounded px-2 py-1 text-left text-sm hover:bg-[var(--accent-soft)]";
  const go = (a: SbAction) => {
    act(a);
    close();
  };
  const left = Math.min(x, (typeof window !== "undefined" ? window.innerWidth : 1200) - 230);
  const top = Math.min(y, (typeof window !== "undefined" ? window.innerHeight : 800) - 420);
  return (
    <div ref={ref} role="menu" aria-label={`Actions for ${card.name}`} onClick={(e) => e.stopPropagation()} className="fixed z-[70] w-56 rounded-lg border border-[var(--line)] bg-[var(--panel)] p-1 shadow-2xl" style={{ left, top: Math.max(8, top) }}>
      <div className="truncate px-2 py-1 text-xs font-semibold text-[var(--muted)]">{card.name}</div>
      {zone === "battlefield" && <button className={item} onClick={() => go({ t: "tap", uid })}>{card.tapped ? "Untap" : "Tap"}</button>}
      <div className="px-2 pt-1 text-[11px] uppercase tracking-wide text-[var(--muted)]">Move to</div>
      {MOVES.filter((m) => m.to !== zone || (m.to === "library" && zone === "library")).map((m) => (
        <button key={m.label} className={item} onClick={() => go({ t: "move", uid, to: m.to, bottom: m.bottom })}>{m.label}</button>
      ))}
      {zone === "battlefield" && (
        <>
          <div className="px-2 pt-1 text-[11px] uppercase tracking-wide text-[var(--muted)]">Counters</div>
          <div className="flex flex-wrap gap-1 px-2 py-1">
            {COUNTER_KINDS.map((k) => (
              <span key={k} className="flex items-center gap-0.5 rounded border border-[var(--line)] text-xs">
                <button className="px-1" onClick={() => act({ t: "counter", uid, kind: k, delta: -1 })} aria-label={`Remove ${k} counter`}>−</button>
                <span>{k}</span>
                <button className="px-1" onClick={() => act({ t: "counter", uid, kind: k, delta: 1 })} aria-label={`Add ${k} counter`}>+</button>
              </span>
            ))}
          </div>
          <form className="flex gap-1 px-2 pb-1" onSubmit={(e) => (e.preventDefault(), custom.trim() && act({ t: "counter", uid, kind: custom, delta: 1 }))}>
            <input value={custom} onChange={(e) => setCustom(e.target.value)} placeholder="Other counter" className="min-w-0 flex-1 rounded border border-[var(--line)] bg-[var(--bg)] px-1 text-xs" aria-label="Counter name" />
            <button className="rounded border border-[var(--line)] px-1 text-xs">Add</button>
          </form>
          <button className={item} onClick={() => go({ t: "copy", uid })}>Make a token copy</button>
        </>
      )}
      <button className={item} onClick={() => go({ t: "flip", uid })}>Turn over (back face)</button>
    </div>
  );
}

const SB_ZONES_LIST: SbZone[] = ["hand", "battlefield", "command", "graveyard", "exile", "library"];

function SandboxDialog({ dialog, state, act, close }: { dialog: Dialog; state: SbState; act: (a: SbAction) => void; close: () => void }) {
  const [q, setQ] = useState("");
  const [token, setToken] = useState({ name: "", note: "1/1", count: 1, tapped: false });
  const top = useMemo(() => state.zones.library.slice(0, "n" in dialog ? dialog.n : 0), [state.zones.library, dialog]);
  const [kept, setKept] = useState<number[]>(() => top.map((c) => c.uid));
  const box = "flex max-h-[85vh] w-[min(760px,100%)] flex-col rounded-xl border border-[var(--line)] bg-[var(--panel)] p-4 shadow-2xl";
  const small = "rounded border border-[var(--line)] px-2 py-0.5 text-xs hover:border-[var(--accent)]";
  let title = "";
  let body: React.ReactNode = null;
  if (dialog.kind === "pile") {
    const cards = dialog.zone === "library" ? [...state.zones.library].sort((a, b) => a.name.localeCompare(b.name)) : [...state.zones[dialog.zone]].reverse();
    const shown = cards.filter((c) => c.name.toLowerCase().includes(q.trim().toLowerCase()));
    title = dialog.zone === "library" ? `Search your library (${cards.length})` : `${SB_ZONE_NAMES[dialog.zone]} (${cards.length})`;
    body = (
      <>
        <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Card name" aria-label="Filter by name" className="mb-2 rounded border border-[var(--line)] bg-[var(--bg)] px-2 py-1" />
        {dialog.zone === "library" && <p className="mb-2 text-xs text-[var(--muted)]">Listed by name, so the order stays hidden. Shuffle afterwards if the card says so.</p>}
        <ul className="min-h-0 flex-1 space-y-1 overflow-y-auto">
          {shown.map((c) => (
            <li key={c.uid} className="flex flex-wrap items-center gap-1 rounded border border-[var(--line)] px-2 py-1 text-sm">
              <span className="mr-auto">{c.name}</span>
              {(["hand", "battlefield", "graveyard", "exile"] as SbZone[]).filter((t) => t !== dialog.zone).map((t) => (
                <button key={t} className={small} onClick={() => act({ t: "move", uid: c.uid, to: t })}>{SB_ZONE_NAMES[t]}</button>
              ))}
              {dialog.zone !== "library" && <button className={small} onClick={() => act({ t: "move", uid: c.uid, to: "library" })}>Library top</button>}
            </li>
          ))}
          {!shown.length && <li className="text-sm text-[var(--muted)]">Nothing here{q ? " by that name" : ""}.</li>}
        </ul>
      </>
    );
  } else if (dialog.kind === "look") {
    title = `Top ${top.length} of your library`;
    body = (
      <>
        <p className="mb-2 text-xs text-[var(--muted)]">Left is the top card. Nothing moved.</p>
        <div className="flex flex-wrap gap-2">{top.map((c, i) => <div key={c.uid} className="text-center text-xs text-[var(--muted)]"><Tile card={c} />{i + 1}</div>)}</div>
      </>
    );
  } else if (dialog.kind === "arrange") {
    const away = top.filter((c) => !kept.includes(c.uid));
    const awayLabel = dialog.what === "Surveil" ? "Graveyard" : "Bottom";
    const move = (uid: number, d: number) =>
      setKept((xs) => {
        const k = xs.indexOf(uid);
        const j = k + d;
        if (k < 0 || j < 0 || j >= xs.length) return xs;
        const out = [...xs];
        [out[k], out[j]] = [out[j]!, out[k]!];
        return out;
      });
    const name = (uid: number) => top.find((c) => c.uid === uid)?.name ?? "";
    title = `${dialog.what} ${top.length}`;
    body = (
      <div className="space-y-3 overflow-y-auto">
        <div>
          <div className="mb-1 text-xs font-semibold uppercase tracking-wide text-[var(--muted)]">On top (1 is drawn first)</div>
          {kept.map((u, k) => (
            <div key={u} className="mb-1 flex items-center gap-2 rounded border border-[var(--line)] px-2 py-1 text-sm">
              <span className="w-5 font-semibold text-[var(--accent)]">{k + 1}</span>
              <span className="flex-1">{name(u)}</span>
              <button className={small} disabled={k === 0} onClick={() => move(u, -1)} aria-label={`Move ${name(u)} up`}>↑</button>
              <button className={small} disabled={k === kept.length - 1} onClick={() => move(u, 1)} aria-label={`Move ${name(u)} down`}>↓</button>
              <button className={small} onClick={() => setKept((xs) => xs.filter((x) => x !== u))}>{awayLabel} →</button>
            </div>
          ))}
        </div>
        <div>
          <div className="mb-1 text-xs font-semibold uppercase tracking-wide text-[var(--muted)]">{dialog.what === "Surveil" ? "To your graveyard" : "To the bottom"}</div>
          {away.map((c) => (
            <div key={c.uid} className="mb-1 flex items-center gap-2 rounded border border-[var(--line)] px-2 py-1 text-sm">
              <span className="flex-1">{c.name}</span>
              <button className={small} onClick={() => setKept((xs) => [...xs, c.uid])}>← Top</button>
            </div>
          ))}
          {!away.length && <p className="text-sm text-[var(--muted)]">None.</p>}
        </div>
        <div className="flex justify-end">
          <button
            onClick={() => {
              act({ t: "arrange", kind: dialog.what, top: kept, away: away.map((c) => c.uid), to: dialog.what === "Surveil" ? "graveyard" : "bottom" });
              close();
            }}
            className="rounded-md bg-[var(--accent)] px-4 py-1.5 font-semibold text-[var(--on-accent)]"
          >
            Done
          </button>
        </div>
      </div>
    );
  } else {
    title = "Create tokens";
    body = (
      <form
        className="grid gap-2 sm:grid-cols-2"
        onSubmit={(e) => {
          e.preventDefault();
          act({ t: "token", name: token.name || "Token", note: token.note || undefined, count: token.count, tapped: token.tapped });
          close();
        }}
      >
        <label className="text-sm">Name <input autoFocus value={token.name} onChange={(e) => setToken({ ...token, name: e.target.value })} placeholder="Goblin, Treasure, Soldier…" className="mt-0.5 w-full rounded border border-[var(--line)] bg-[var(--bg)] px-2 py-1" /></label>
        <label className="text-sm">Power/toughness or note <input value={token.note} onChange={(e) => setToken({ ...token, note: e.target.value })} className="mt-0.5 w-full rounded border border-[var(--line)] bg-[var(--bg)] px-2 py-1" /></label>
        <label className="text-sm">How many <input type="number" min={1} max={50} value={token.count} onChange={(e) => setToken({ ...token, count: Number(e.target.value) || 1 })} className="mt-0.5 w-24 rounded border border-[var(--line)] bg-[var(--bg)] px-2 py-1" /></label>
        <label className="flex items-center gap-2 self-end text-sm"><input type="checkbox" checked={token.tapped} onChange={(e) => setToken({ ...token, tapped: e.target.checked })} /> Enters tapped</label>
        <div className="flex justify-end sm:col-span-2"><button className="rounded-md bg-[var(--accent)] px-4 py-1.5 font-semibold text-[var(--on-accent)]">Create</button></div>
      </form>
    );
  }
  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/40 p-4" onClick={close}>
      <div role="dialog" aria-modal aria-label={title} onClick={(e) => e.stopPropagation()} className={box}>
        <div className="mb-3 flex items-center gap-3">
          <h2 className="font-semibold">{title}</h2>
          <button onClick={close} className="ml-auto rounded-md border border-[var(--line)] px-3 py-1 text-sm">Close</button>
        </div>
        {body}
      </div>
    </div>
  );
}
