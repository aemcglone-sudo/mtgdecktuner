"use client";

import { CardBubble, visibleCard } from "@/components/Bubble";
import { castRestriction } from "@/lib/castRestrictions";
import { explainLeave } from "@/lib/leaveCause";
import { createContext, use, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import type { TableAction, TableAsk, TableCard, TableInfo, TablePrompt, TableState } from "@/lib/table";
import { groupTokens, idleTrigger } from "@/lib/stackRules";
import { type AttackTax, newLines, parseAttackTax } from "@/lib/logLines";
import { CardPreviewProvider, useCardPreview } from "@/components/CardPreview";
import { useSecretLairPref } from "@/components/secretLair";
import { AskClaudeWhy, ClaudeGameReview, AskWinPlan } from "@/components/AskClaude";
import { CardBubbles, TableReadPanel, useTableRead } from "@/components/TableRead";
import { GamePlanView, useGamePlan } from "@/components/GamePlan";
import { GameReviewView, useGameRecorder } from "@/components/GameReview";
import { type CheckItem, TurnChecklist } from "@/components/TurnChecklist";
import { AdviceBox, ArrangeBox, AttackBox, BlockBox, CoachFrame, KeepBox, MillBox, ShockBox, SylvanBox, type SylvanStep, adviceCards, adviceSteps, useHints } from "@/components/PlayAdvice";
import { isRitual, type ArrangeAdvice, type AttackAdvice, type AuditReport, type BlockAdvice, type Color, type Fighter, type MillAdvice, type ResolvedEntry, adviseArrange, adviseAttack, adviseBlock, adviseKeep, adviseMill, adviseShock, adviseSylvan, adviseSylvanDraw, castBlocker, detectLoop, type SylvanAdvice, isLandfall, manaSources, recommendPlays, reviewGame, type ManaSource } from "@commander-tuner/core";
import { AnimatePresence, LayoutGroup, motion } from "motion/react";
import { SendToClaude } from "@/components/SendToClaude";
import { ManaMeter } from "@/components/ManaMeter";
import { blockProblem, explainForge } from "@/lib/forgeMessages";

const SEAT_COLORS = ["#2563eb", "#dc2626", "#16a34a", "#a855f7"];
const SPEEDS = [
  { label: "Slow", ms: 1500 },
  { label: "Normal", ms: 700 },
  { label: "Fast", ms: 250 },
  { label: "Instant", ms: 0 },
];
const PHASES: Array<{ key: RegExp; label: string; type?: string }> = [
  { key: /untap/i, label: "Untap" },
  { key: /upkeep/i, label: "Upkeep", type: "UPKEEP" },
  { key: /draw/i, label: "Draw", type: "DRAW" },
  { key: /main.*(1|pre)|precombat/i, label: "Main 1", type: "MAIN1" },
  { key: /beginning of combat|begin combat|combat.*begin/i, label: "Combat", type: "COMBAT_BEGIN" },
  { key: /attack/i, label: "Attack", type: "COMBAT_DECLARE_ATTACKERS" },
  { key: /block/i, label: "Block", type: "COMBAT_DECLARE_BLOCKERS" },
  { key: /damage/i, label: "Damage", type: "COMBAT_DAMAGE" },
  { key: /end of combat|combat.*end/i, label: "End combat", type: "COMBAT_END" },
  { key: /main.*(2|post)|postcombat/i, label: "Main 2", type: "MAIN2" },
  { key: /end of turn|^end/i, label: "End", type: "END_OF_TURN" },
  { key: /cleanup/i, label: "Cleanup" },
];
/** Where Forge stops for you to act, per side (the same defaults as the bridge). */
type Stops = { mine: string[]; theirs: string[] };
const DEFAULT_STOPS: Stops = { mine: ["MAIN1", "MAIN2"], theirs: ["COMBAT_DECLARE_ATTACKERS", "END_OF_TURN"] };
/** Focus mode (on unless turned off): opponents' boards fold to one line until they matter; less text around. */
/** An on/off setting kept in this browser (default on). */
function usePref(key: string): [boolean, (on: boolean) => void] {
  const [on, setOn] = useState(true);
  useEffect(() => {
    try {
      if (localStorage.getItem(key) === "off") setOn(false);
    } catch {
      /* default */
    }
  }, [key]);
  return [
    on,
    (v: boolean) => {
      setOn(v);
      try {
        localStorage.setItem(key, v ? "on" : "off");
      } catch {
        /* this session only */
      }
    },
  ];
}

/** A permanent that just left the battlefield: it stays in its spot for a moment, faded, saying where it went. */
interface Ghost {
  key: string;
  card: TableCard;
  owner: number;
  label: "Died" | "Destroyed" | "Exiled" | "Bounced" | "To command zone" | "To library" | "Gone";
  row: "creatures" | "others";
  index: number;
  at: number;
}
const GHOST_MS = 5000;

/** Several creatures leaving at once (a board wipe, a big fight): summed up until the turn ends. */
interface Sweep {
  id: number;
  turn: number;
  cause?: string;
  items: Ghost[];
  last: number;
}

function useFocus(): [boolean, (on: boolean) => void] {
  const [on, setOn] = useState(true);
  useEffect(() => {
    try {
      if (localStorage.getItem("ct-focus") === "off") setOn(false);
    } catch {
      /* default */
    }
  }, []);
  return [
    on,
    (v: boolean) => {
      setOn(v);
      try {
        localStorage.setItem("ct-focus", v ? "on" : "off");
      } catch {
        /* this session only */
      }
    },
  ];
}

function useStops(): [Stops, (s: Stops) => void, boolean, (on: boolean) => void] {
  const [stops, setStops] = useState<Stops>(DEFAULT_STOPS);
  const [smart, setSmart] = useState(true);
  useEffect(() => {
    try {
      const v = JSON.parse(localStorage.getItem("ct-stops") ?? "null") as Stops | null;
      if (v && Array.isArray(v.mine) && Array.isArray(v.theirs)) setStops(v);
      if (localStorage.getItem("ct-smart-pass") === "off") setSmart(false);
    } catch {
      /* defaults */
    }
  }, []);
  return [
    stops,
    (v) => {
      setStops(v);
      try {
        localStorage.setItem("ct-stops", JSON.stringify(v));
      } catch {
        /* not remembered */
      }
    },
    smart,
    (on) => {
      setSmart(on);
      try {
        localStorage.setItem("ct-smart-pass", on ? "on" : "off");
      } catch {
        /* not remembered */
      }
    },
  ];
}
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

/** "Krenko, Mob Boss (EDHREC average, Bracket 3)" -> "Krenko, Mob Boss": the label after the name is for picking decks, not playing. */
function shortName(name: string): string {
  return name.replace(/\s*\([^)]*\)\s*$/, "").trim() || name;
}

const YOU_VERBS: Record<string, string> = {
  has: "have", gets: "get", searches: "search", puts: "put", shuffles: "shuffle", draws: "draw", discards: "discard", gains: "gain",
  loses: "lose", pays: "pay", sacrifices: "sacrifice", reveals: "reveal", mills: "mill", chooses: "choose", taps: "tap",
  untaps: "untap", returns: "return", exiles: "exile", creates: "create", controls: "control", is: "are", was: "were",
  deals: "deal", scries: "scry", looks: "look", casts: "cast", activates: "activate", attacks: "attack", blocks: "block",
};

/** Forge's log, easier to read: short player names, "You have" instead of "You has", no empty target lists. */
function tidyLine(line: string, names: string[]): string {
  let out = line;
  for (const n of names) {
    const sh = shortName(n);
    if (sh !== n) out = out.split(n).join(sh);
  }
  out = out
    .replace(/\bYou (\w+)\b/g, (m, v: string) => (YOU_VERBS[v] ? `You ${YOU_VERBS[v]}` : m))
    .replace(/(\bYou \w+(?: \w+)?) their\b/g, "$1 your")
    .replace(/ __ /g, " // ")
    .replace(/\bYou, you\b/g, "You")
    .replace(/ targeting \[\]/g, "")
    .replace(/ targeting \[([^\]]+)\]/g, " → $1");
  return out;
}

/** The log line that most likely changed this player's life: damage to them, or them losing/gaining/paying life. */
function findCause(log: string[], name: string): string | undefined {
  const recent = log.slice(-14).reverse().filter((l) => !LIFE_LINE.test(l));
  const mentions = (l: string) => l.includes(name);
  return (
    recent.find((l) => /damage to/i.test(l) && mentions(l)) ??
    recent.find((l) => mentions(l) && /\b(lose|loses|gain|gains|pay|pays|drain)\b/i.test(l)) ??
    // Something they just did themselves (e.g. "You played Blood Crypt" for a shockland's 2 life).
    recent.find((l) => l.startsWith(name + " ")) ??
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
  const gone = /^(.+?) (died|was exiled|returned to its owner's hand|went into its owner's library)\. Why: (.*)$/.exec(line);
  if (gone)
    return (
      <span>
        <span className="font-bold" style={{ color: gone[2] === "died" ? "var(--bad)" : "var(--warn)" }}>
          {gone[2] === "died" ? "☠" : gone[2] === "was exiled" ? "⊘" : "↩"} {gone[1]} {gone[2]}.
        </span>{" "}
        <span className="text-[var(--ink)]">Why: {gone[3]}</span>
      </span>
    );
  if (/ lost the game: /.test(line)) return <span className="font-bold text-[var(--bad)]">{line}</span>;
  if (/ paid .* to attack /.test(line)) return <span className="font-semibold">{line}</span>;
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
/** Cards whose counters just changed, and what changed ("+1/+1 ×2", "−1 loyalty"). */
const CounterCtx = createContext<Map<number, { at: number; text: string; up: boolean }>>(new Map());
const COUNTER_MS = 2600;

/** Forge's counter names in plain words. */
function counterName(key: string): string {
  return key === "P1P1" ? "+1/+1" : key === "M1M1" ? "−1/−1" : key.toLowerCase().replace(/_/g, " ");
}

/** The badge on a card: "+3" for +1/+1 counters, "−2" for −1/−1, else "4 loy…". */
function counterBadge(counters: Record<string, number>): string {
  return Object.entries(counters)
    .map(([k, v]) => (k === "P1P1" ? `+${v}` : k === "M1M1" ? `−${v}` : `${v} ${k === "LOYALTY" ? "loy" : counterName(k).slice(0, 4)}`))
    .join(" ");
}

/** Play mode: what Forge is asking you, and how to answer by clicking. */
interface PlayInfo {
  prompt?: TablePrompt;
  act: (a: TableAction) => void;
  /** card id -> "chosen" | "pick" (Forge wants you to pick it) | "play" (you can play it now) */
  marks: Map<number, "chosen" | "pick" | "play">;
  /** Your deck has delirium cards: show the graveyard's card types against the four needed. */
  delirium?: boolean;
  /** Cards the coach suggests playing now: card id -> step number (1 = first). */
  coach?: Map<number, number>;
  /** The player the coach says to attack. */
  coachPlayer?: number;
  /** Cards in your hand: why one can't be played now (dimmed), and tags like Landfall or Delirium. */
  hand?: Map<number, HandNote>;
}
type HandNote = { dim?: string; dimWhy?: string; tags: Array<{ label: string; on?: boolean; title: string }> };
const PlayCtx = createContext<PlayInfo | null>(null);
/** Which side of the table a card is on (your attackers slide up, opponents' slide down). */
const SideCtx = createContext<{ you: boolean }>({ you: false });
/** Card and player names by id, for "attacking Kaalia" / "blocking Goblin Token" labels. */
const NamesCtx = createContext<{ card: Map<number, string>; player: (id: number) => string }>({ card: new Map(), player: () => "" });
/** Card spring: quick, settles without wobble. */
const SPRING = { type: "spring", stiffness: 420, damping: 34 } as const;

/** Live game table: Forge plays every seat; the app shows the table as it changes, all on one screen. */
export default function TablePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const [info, setInfo] = useState<TableInfo | null>(null);
  const [state, setState] = useState<TableState | null>(null);
  const [lost, setLost] = useState(false);
  const [top, setTop] = useState(48);
  const [full, setFull] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const seen = useRef(new Map<number, number>()); // card id -> when it arrived on the battlefield
  const lifeFx = useRef(new Map<number, { delta: number; at: number; last: number; cause?: string }>());
  /** Every life change seen, with the log line that most likely caused it. */
  const lifeEvents = useRef<LifeEvent[]>([]);
  const [pauseOnLife, setPauseOnLife] = useState(false);
  const [ghosts, setGhosts] = useState<Ghost[]>([]);
  const [sweep, setSweep] = useState<Sweep | null>(null);
  const prevCounters = useRef(new Map<number, Record<string, number>>());
  const counterFx = useRef(new Map<number, { at: number; text: string; up: boolean }>());
  const prevField = useRef(new Map<number, { card: TableCard; owner: number; row: Ghost["row"]; index: number }>());
  const sweepRef = useRef<Sweep | null>(null);
  const sweepTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const pauseOnSweepRef = useRef(true);
  const pausedRef = useRef(false);
  const pauseOnLifeRef = useRef(false);
  pauseOnLifeRef.current = pauseOnLife;
  const [highlight, setHighlight] = useState<string | null>(null);
  const [logOpen, setLogOpen] = useState(false);
  /** Right-hand column in play mode: the Coach or the game log. */
  const [side, setSideRaw] = useState<"coach" | "log">("coach");
  // The side panel (Coach and Game log) can be folded away for more table room; remembered between games.
  const [panelHidden, setPanelHidden] = useState(false);
  useEffect(() => setPanelHidden(localStorage.getItem("ct-side-hidden") === "1"), []);
  const hidePanel = (h: boolean) => {
    setPanelHidden(h);
    localStorage.setItem("ct-side-hidden", h ? "1" : "0");
  };
  // Anything that asks for the Coach or the log (a tab, a "see the log" link) opens the panel again.
  const setSide: typeof setSideRaw = (v) => {
    setSideRaw(v);
    if (panelHidden) hidePanel(false);
  };
  const wide = useWide();
  const [rawPrompt, setPrompt] = useState<TablePrompt | null>(null);
  const [ask, setAsk] = useState<TableAsk | null>(null);
  const [notices, setNotices] = useState<Array<{ at: number; key: number; text: string }>>([]);
  // Forge's last refusal of your blocks, shown in the blockers panel until you leave the blocking step.
  const [blockRefused, setBlockRefused] = useState<{ at: number; text: string } | null>(null);
  /** Play tester: the cards you looked at (top of library) or the library to search. */
  const [pile, setPile] = useState<{ kind: "peek" | "library"; cards: TableCard[] } | null>(null);
  const noticeSeq = useRef(0);
  const youRef = useRef<number | undefined>(undefined);
  const namesRef = useRef<string[]>([]);
  youRef.current = info?.mode === "play" ? info.you : undefined;

  // Full screen: the browser's own (F key or the button), and the table covers the app's menu while you play.
  useEffect(() => {
    const on = () => setFull(!!document.fullscreenElement);
    on();
    document.addEventListener("fullscreenchange", on);
    return () => document.removeEventListener("fullscreenchange", on);
  }, []);
  const toggleFull = () => (document.fullscreenElement ? void document.exitFullscreen() : void document.documentElement.requestFullscreen?.().catch(() => {}));
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.key === "f" || e.key === "F") && !e.ctrlKey && !e.metaKey && !e.altKey && !(e.target as HTMLElement)?.closest("input, textarea, select")) toggleFull();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  useEffect(() => {
    const h = document.querySelector("body > header")?.getBoundingClientRect().bottom;
    if (h) setTop(Math.round(h));
    const t = setInterval(() => setNow(Date.now()), 400);
    return () => clearInterval(t);
  }, []);

  // The live connection. A browser allows only 6 connections to the app at once, and each open table holds one, so
  // a table in a background tab lets go of it (and reconnects when you come back), and a finished game closes it.
  useEffect(() => {
    let es: EventSource | null = null;
    let over = false;
    const close = () => {
      es?.close();
      es = null;
    };
    const open = () => {
    if (es || over) return;
    // A reconnect gets the whole table again: don't animate it as if every card had just arrived.
    seen.current.clear();
    es = new EventSource(`/api/table/${id}/stream`);
    es.addEventListener("info", (e) => {
      const i = JSON.parse((e as MessageEvent).data) as TableInfo;
      setInfo(i);
      if (i.status === "finished" || i.status === "failed" || i.status === "stopped") {
        over = true;
        setTimeout(close, 3000); // the final board and log arrive right after this
      }
    });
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
          const names = s.players.map((x) => x.name).sort((a, b) => b.length - a.length);
          const raw = findCause(s.log, p.id === youRef.current ? "You" : p.name);
          const cause = raw === undefined ? undefined : tidyLine(raw, names);
          lifeFx.current.set(p.id, { delta: keep + p.life - fx.last, at: t, last: p.life, cause });
          lifeEvents.current = [...lifeEvents.current, { pid: p.id, from: fx.last, to: p.life, cause, turn: s.turn, at: t }].slice(-200);
          if (pauseOnLifeRef.current) pauseNow();
        }
      }
      for (const cid of [...seen.current.keys()]) if (!onField.has(cid)) seen.current.delete(cid);
      // What left the battlefield since the last update, and where it went.
      const field = new Map<number, { card: TableCard; owner: number; row: Ghost["row"]; index: number }>();
      for (const p of s.players) {
        const top = p.battlefield.filter((c) => c.attachedTo === undefined);
        top.filter((c) => c.creature).forEach((c, i) => field.set(c.id, { card: c, owner: p.id, row: "creatures", index: i }));
        top.filter((c) => !c.creature && !c.land).forEach((c, i) => field.set(c.id, { card: c, owner: p.id, row: "others", index: i }));
      }
      const gone: Ghost[] = [];
      if (!first) {
        for (const [cid, was] of prevField.current) {
          if (field.has(cid) || onField.has(cid)) continue;
          const zone = (k: "graveyard" | "exile" | "hand" | "command") => s.players.some((p) => p[k].some((c) => c.id === cid));
          const label: Ghost["label"] = zone("graveyard")
            ? was.card.creature ? "Died" : "Destroyed"
            : zone("exile") ? "Exiled"
            : zone("hand") ? "Bounced"
            : zone("command") ? (was.card.creature ? "Died" : "To command zone")
            : was.card.token ? (was.card.creature ? "Died" : "Gone")
            : "To library";
          gone.push({ key: `${cid}-${t}`, card: was.card, owner: was.owner, label, row: was.row, index: was.index, at: t });
        }
      }
      prevField.current = field;
      // Counters put on or taken off a permanent that was already there: flash it and say what changed.
      const counts = new Map<number, Record<string, number>>();
      for (const p of s.players) for (const c of p.battlefield) counts.set(c.id, c.counters ?? {});
      if (!first) {
        for (const [cid, cur] of counts) {
          const before = prevCounters.current.get(cid);
          if (!before) continue;
          const parts: string[] = [];
          let up = false;
          for (const k of new Set([...Object.keys(before), ...Object.keys(cur)])) {
            const d = (cur[k] ?? 0) - (before[k] ?? 0);
            if (!d) continue;
            if (d > 0) up = true;
            parts.push(d > 0 ? `${counterName(k)}${d > 1 ? ` ×${d}` : ""}` : `−${-d} ${counterName(k)}`);
          }
          if (parts.length) counterFx.current.set(cid, { at: t, text: parts.join(", "), up });
        }
      }
      prevCounters.current = counts;
      if (gone.length) {
        setGhosts((g) => [...g.filter((x) => t - x.at < 30_000 && !gone.some((y) => y.card.id === x.card.id)), ...gone]);
        const dead = gone.filter((x) => x.card.creature);
        if (dead.length) {
          const cur = sweepRef.current;
          const names = s.players.map((x) => x.name).sort((a, b) => b.length - a.length);
          // The spell that did it, most likely: the latest one cast; else the latest ability.
          const recentLog = s.log.slice(-20).reverse();
          const raw = recentLog.find((l) => /\bcast\b/.test(l)) ?? recentLog.find((l) => /\b(activated|triggered)\b/.test(l));
          const next: Sweep = cur && t - cur.last < 2500 && cur.turn === s.turn
            ? { ...cur, items: [...cur.items, ...gone], last: t }
            : { id: t, turn: s.turn, cause: raw === undefined ? undefined : tidyLine(raw, names), items: gone, last: t };
          sweepRef.current = next;
          if (next.items.filter((x) => x.card.creature).length >= 3) {
            setSweep(next);
            // Hold the robots once the dust settles, so you can see what happened.
            clearTimeout(sweepTimer.current);
            sweepTimer.current = setTimeout(() => {
              if (pauseOnSweepRef.current && !pausedRef.current) pauseNow();
            }, 900);
          }
        }
      }
      setState(s);
    });
    es.addEventListener("prompt", (e) => {
      const next = JSON.parse((e as MessageEvent).data) as TablePrompt;
      // A refusal belongs to one blocking step: once Forge asks something else, it's stale.
      if (!/to block/i.test(next.message ?? "")) setBlockRefused(null);
      setPrompt(next);
    });
    es.addEventListener("ask", (e) => setAsk(JSON.parse((e as MessageEvent).data) as TableAsk));
    es.addEventListener("asked", (e) => {
      const { id: done } = JSON.parse((e as MessageEvent).data) as { id: number };
      setAsk((a) => (a && a.id === done ? null : a));
    });
    es.addEventListener("notice", (e) => {
      const m = JSON.parse((e as MessageEvent).data) as { message?: string; title?: string; items?: Array<{ label: string }> };
      let text = m.message ?? `${m.title}: ${(m.items ?? []).map((x) => x.label).join(", ")}`;
      // Forge's note that its AI plays some opponent cards badly is for deck builders, not for you mid-game.
      if (/^AI can't play these cards well/i.test(text)) return;
      const refused = blockProblem(text);
      if (refused) setBlockRefused({ at: Date.now(), text: refused });
      text = tidyLine(explainForge(text), namesRef.current);
      setNotices((xs) => [...xs.filter((x) => Date.now() - x.at < 8000), { at: Date.now(), key: ++noticeSeq.current, text }].slice(-4));
    });
    es.addEventListener("peek", (e) => setPile({ kind: "peek", cards: (JSON.parse((e as MessageEvent).data) as { cards: TableCard[] }).cards }));
    es.addEventListener("library", (e) => setPile({ kind: "library", cards: (JSON.parse((e as MessageEvent).data) as { cards: TableCard[] }).cards }));
    es.onerror = () => setLost(true);
    es.onopen = () => setLost(false);
    };
    const onVisible = () => (document.hidden ? close() : open());
    open();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      close();
    };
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

  // The game review sees every action you send (to catch keep/mulligan and mill answers).
  const onActRef = useRef<((a: TableAction) => void) | undefined>(undefined);
  // "Don't use it" on a "you may" trigger: Forge makes you pick its target now (the rules choose targets when it goes
  // on the stack) and asks whether to use it when it resolves. We pick any target for you, then answer that No.
  const declineRef = useRef<{ name: string; at: number; done: boolean } | null>(null);
  const act = (a: TableAction) =>
    void (onActRef.current?.(a), fetch(`/api/table/${id}/act`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(a) })
      .then((r) => r.json())
      .then((j: { error?: string }) => j.error && setNotices((xs) => [...xs, { at: Date.now(), key: ++noticeSeq.current, text: j.error! }].slice(-4))));
  const playing = info?.mode === "play";
  const notePage = usePageLog(id, playing);
  // The table read: the AI explains opponents' new cards for this board. On by default, remembered per browser.
  const [readOn, setReadOn] = useState(true);
  useEffect(() => {
    try {
      if (localStorage.getItem("ct-table-read") === "off") setReadOn(false);
    } catch {
      /* storage unavailable */
    }
  }, []);
  const chooseRead = (on: boolean) => {
    setReadOn(on);
    try {
      localStorage.setItem("ct-table-read", on ? "on" : "off");
    } catch {
      /* storage unavailable */
    }
  };
  // Play advice for your main phase, from your deck's card data.
  const [hints, setHints] = useHints();
  pausedRef.current = !!info?.paused;
  // Ghosts wait while the game is paused, then fade on their usual clock once it goes on.
  const wasPaused = useRef(false);
  useEffect(() => {
    if (wasPaused.current && !info?.paused) setGhosts((g) => g.map((x) => ({ ...x, at: Date.now() })));
    wasPaused.current = !!info?.paused;
  }, [info?.paused]);
  const [focus, setFocus] = useFocus();
  const [grow, setGrow] = usePref("ct-grow");
  const [secretLair, setSecretLair] = useSecretLairPref();
  const [pauseOnSweep, setPauseOnSweep] = usePref("ct-pause-sweep");
  pauseOnSweepRef.current = pauseOnSweep;
  // Opponents' boards you opened yourself (focus mode); the rest open on their turn or when a choice involves them.
  const [opened, setOpened] = useState<Set<number>>(new Set());
  const deckId = playing ? info?.seats[0]?.deckId : undefined;
  const [deckData, setDeckData] = useState<{ entries: ResolvedEntry[]; audit: AuditReport; identity: Color[] } | null>(null);
  useEffect(() => {
    if (!deckId) return;
    fetch(`/api/decks/${deckId}`)
      .then((r) => r.json())
      .then((j: { analysis?: { entries: ResolvedEntry[]; audit: AuditReport; validation: { commanderIdentity: Color[] } } }) => {
        if (j.analysis) setDeckData({ entries: j.analysis.entries, audit: j.analysis.audit, identity: j.analysis.validation.commanderIdentity });
      })
      .catch(() => undefined);
  }, [deckId]);
  const adviceMap = useMemo(() => (deckData ? adviceCards(deckData.entries, deckData.audit) : null), [deckData]);
  // Forge lists every card you could start to cast, paid for or not. Drop the spells in your hand and command zone
  // you can't pay for (a commander counts its tax), so the Coach, the pass warning and the highlights agree with your
  // mana. Cards with another way to pay (convoke, delve, alternative costs, cost reducers) stay for Forge to judge.
  const prompt = useMemo(() => {
    if (!rawPrompt || !state || !adviceMap || info?.you == null || !rawPrompt.actionable.length) return rawPrompt;
    const me = state.players.find((p) => p.id === info.you);
    if (!me) return rawPrompt;
    const mine = me.battlefield.filter((c) => c.controller == null || c.controller === me.id);
    const ready = [
      ...manaSources(mine.map((c) => ({ name: c.name, tapped: c.tapped, sick: c.sick })), adviceMap, deckData?.identity ?? []).filter((x) => x.ready),
      ...Object.entries(me.manaPool ?? {}).filter(([, v]) => v > 0).map(([k, v]) => ({ colors: k === "C" ? [] : [k as Color], amount: v })),
    ];
    const OTHER_WAY = /\b(convoke|delve|improvise|affinity|emerge|evoke|offering|assist|surge|spectacle|prowl|madness|miracle)\b|rather than pay|without paying|costs? \{\d+\} less|costs? less|for each .{0,40} you control.{0,20} less/i;
    const drop = new Set<number>();
    for (const c of [...me.hand, ...me.command]) {
      if (c.land || !rawPrompt.actionable.includes(c.id)) continue;
      const a = adviceMap.get(c.name);
      if (!a || OTHER_WAY.test(a.oracleText)) continue;
      const casts = me.command.includes(c) ? (me.commanders?.find((x) => x.name === c.name)?.casts ?? 0) : 0;
      const why = castBlocker(casts ? { ...a, manaCost: `{${2 * casts}}${a.manaCost}` } : a, ready, { myTurn: true, main: true, stackEmpty: true, landsLeft: 1 });
      if (why && /^(Needs|X=)/.test(why)) drop.add(c.id);
    }
    return drop.size ? { ...rawPrompt, actionable: rawPrompt.actionable.filter((id) => !drop.has(id)) } : rawPrompt;
  }, [rawPrompt, state, adviceMap, info?.you, deckData?.identity]);
  useEffect(() => {
    const d = declineRef.current;
    if (!d) return;
    if (Date.now() - d.at > 180000) { declineRef.current = null; return; }
    // The target is in but Forge still waits for Done (abilities with more than one target).
    if (!d.done && rawPrompt && isTargeting(rawPrompt) && rawPrompt.chosen.length) {
      d.done = true;
      act({ kind: "ok" });
    }
  }, [rawPrompt]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const d = declineRef.current;
    if (!d || !ask || ask.kind !== "confirm") return;
    if (Date.now() - d.at > 180000) { declineRef.current = null; return; }
    if (!ask.title.toLowerCase().includes(d.name.toLowerCase())) return;
    declineRef.current = null;
    act({ kind: "answer", id: ask.id, value: "0" });
    setAsk(null);
    setNotices((xs) => [...xs, { at: Date.now(), key: ++noticeSeq.current, text: `${d.name}: not used, as you chose.` }].slice(-4));
  }, [ask]); // eslint-disable-line react-hooks/exhaustive-deps
  function declineTrigger() {
    const p = rawPrompt;
    if (!p) return;
    const name = p.cardName ?? (p.message.split(" - ")[0] ?? "").trim();
    const me = state?.players.find((x) => x.id === info?.you);
    const mine = new Set(me?.battlefield.map((c) => c.id) ?? []);
    // Prefer one of your own cards (no ward or "when targeted" surprises from opponents' cards).
    const card = [...p.targets, ...p.selectable].sort((a, b) => Number(mine.has(b)) - Number(mine.has(a)))[0];
    declineRef.current = { name, at: Date.now(), done: false };
    if (card != null) act({ kind: "card", id: card });
    else if (p.players.length) act({ kind: "player", id: info?.you != null && p.players.includes(info.you) ? info.you : p.players[0]! });
  }
  const advice = useMemo(() => {
    if (!adviceMap || !deckData || !state || !prompt || info?.you == null) return undefined;
    if (state.activePlayer !== info.you || !/main/i.test(state.phase ?? "") || state.stack.length) return undefined;
    const me = state.players.find((p) => p.id === info.you);
    if (!me) return undefined;
    const top = me.libraryTop && prompt.actionable.includes(me.libraryTop.id) ? me.libraryTop : undefined;
    // Retrace (Six, or the card's own): graveyard cards Forge says you can cast now.
    const grave = me.graveyard.filter((c) => prompt.actionable.includes(c.id) && !c.land);
    // Exiled cards Forge lets you play now (Rocco, Street Chef; Light Up the Stage).
    const exiled = playableExile(me, prompt);
    const byId = new Map([...me.hand, ...me.command, ...(top ? [top] : []), ...grave, ...exiled].map((c) => [c.id, c.name]));
    const playable = prompt.actionable.map((i) => byId.get(i)).filter((n): n is string => !!n);
    const landPlayed = ![...me.hand, ...(top ? [top] : []), ...exiled].some((c) => c.land && prompt.actionable.includes(c.id));
    // The bridge leaves out spells you can't pay for yet, but a land drop may pay for them (Island, then Sol Ring):
    // let the planner weigh hand spells held back only by mana. It checks the mana itself.
    if (!landPlayed) {
      const mine = me.battlefield.filter((c) => c.controller == null || c.controller === me.id);
      const ready = [
        ...manaSources(mine.map((c) => ({ name: c.name, tapped: c.tapped, sick: c.sick })), adviceMap, deckData.identity).filter((x) => x.ready),
        ...Object.entries(me.manaPool ?? {}).filter(([, v]) => v > 0).map(([k, v]) => ({ colors: k === "C" ? [] : [k as Color], amount: v })),
      ];
      for (const c of me.hand) {
        if (c.land || prompt.actionable.includes(c.id) || playable.includes(c.name)) continue;
        const a = adviceMap.get(c.name);
        const why = a && castBlocker(a, ready, { myTurn: true, main: true, stackEmpty: true, landsLeft: 1 });
        if (why && /^Needs 1 more\b/.test(why)) playable.push(c.name);
      }
    }
    return recommendPlays(
      {
        turn: Math.max(1, Math.ceil(state.turn / Math.max(1, state.players.length))),
        hand: me.hand.map((c) => c.name),
        battlefield: me.battlefield.filter((c) => c.controller == null || c.controller === me.id).map((c) => ({ name: c.name, tapped: c.tapped, sick: c.sick })),
        command: me.commanders.filter((c) => me.command.some((x) => x.name === c.name)).map((c) => ({ name: c.name, casts: c.casts })),
        landPlayed,
        landsPlayed: me.landsPlayed,
        maxLandPlays: me.maxLandPlays,
        pool: me.manaPool,
        playable,
        top: top?.name,
        graveyard: grave.map((c) => c.name),
        exile: exiled.map((c) => c.name),
      },
      adviceMap,
      deckData.identity,
    );
  }, [adviceMap, deckData, state, prompt, info?.you]);
  // When the Coach says nothing on your own main phase, say why in the game's log (it's otherwise invisible there).
  const lastSilence = useRef("");
  useEffect(() => {
    if (!playing || !state || info?.you == null || !prompt?.message.startsWith("Priority: You")) return;
    if (state.activePlayer !== info.you || !/main/i.test(state.phase ?? "") || state.stack.length) return;
    const why = !hints ? "Coach is off" : !deckData ? "your deck's card data hasn't loaded" : !adviceMap ? "no card data" : !advice ? "no advice computed" : "";
    const key = `${state.turn}:${state.phase}:${why}`;
    if (!why || key === lastSilence.current) return;
    // Only a silence that lasts: the deck's data takes a moment to load at the start.
    const t = setTimeout(() => {
      lastSilence.current = key;
      notePage(`Turn ${state.turn}: Coach silent: ${why}.`);
    }, 3000);
    return () => clearTimeout(t);
  }, [playing, state, prompt, hints, deckData, adviceMap, advice, info?.you, notePage]);
  const hintsSeen = useRef<boolean | null>(null);
  useEffect(() => {
    if (hintsSeen.current !== null && hintsSeen.current !== hints) notePage(`Coach turned ${hints ? "on" : "off"}.`);
    hintsSeen.current = hints;
  }, [hints, notePage]);
  const lastAdvice = useRef("");
  useEffect(() => {
    if (!advice || !hints || !state) return;
    const me = state.players.find((p) => p.id === info?.you);
    const text = `Turn ${state.turn}: ${advice.summary}${advice.casts.length ? ` [casts: ${advice.casts.map((c) => c.name).join(", ")}]` : ""} [hand: ${me?.hand.map((c) => c.name).join(", ") ?? "?"}] [mana: ${advice.manaAvailable}]`;
    if (text === lastAdvice.current) return;
    lastAdvice.current = text;
    notePage(text);
  }, [advice, hints, state, info?.you, notePage]);
  // The deck's game plan: open at the start of the game, folded to one line after your first turn.
  const plan = useGamePlan(deckId, deckData?.entries, deckData?.audit);
  // Folded to one line: the decision in front of you comes first, and the board must stay in view. Open it to read.
  const planOpen = false;
  // A top card you may look at but not play (yet): worth knowing before you plan the turn.
  const nextDraw = useMemo(() => {
    const me = state?.players.find((p) => p.id === info?.you);
    const t = me?.libraryTop;
    return t && !prompt?.actionable.includes(t.id) ? t.name : undefined;
  }, [state, prompt, info?.you]);
  // Sylvan Library, through Forge's questions. The plan is made when Forge shows the three cards drawn this turn,
  // and kept for the questions after (pay 4 life, which card goes back).
  const sylvanPlan = useRef<{ turn: number; advice: SylvanAdvice } | null>(null);
  const sylvanPays = useRef<{ turn: number; seqs: number[] }>({ turn: -1, seqs: [] });
  const sylvan = useMemo<SylvanStep | undefined>(() => {
    if (!adviceMap || !deckData || !state || info?.you == null) return undefined;
    const me = state.players.find((p) => p.id === info.you);
    if (!me) return undefined;
    const onStack = state.stack.some((x) => x.player === me.id && x.card === "Sylvan Library");
    const msg = prompt?.message ?? "";
    const fromSylvan = /^Sylvan Library/.test(msg) || prompt?.cardName === "Sylvan Library";
    const plan = sylvanPlan.current?.turn === state.turn ? sylvanPlan.current.advice : undefined;
    if (ask?.kind === "order" && /card order/i.test(ask.title) && onStack) return { step: "order", advice: plan };
    if (ask || !prompt) return undefined;
    if (onStack && /^Draw 2 Card\(s\)\?/i.test(msg)) return { step: "draw", draw: adviseSylvanDraw({ library: me.library, life: me.life }) };
    if (fromSylvan && /choose a card/i.test(msg) && (prompt.min ?? 0) === 2 && prompt.cards?.length) {
      const opp = state.players.filter((p) => p.id !== me.id && !p.lost);
      const threat = opp.reduce((n, p) => n + p.battlefield.filter((c) => c.creature).reduce((k, c) => k + Math.max(0, c.power ?? 0), 0), 0);
      const advice = adviseSylvan(
        {
          drawn: prompt.cards.map((c) => c.name),
          life: me.life,
          threat,
          library: me.library,
          graveyardTypes: me.graveyardTypes ?? [],
          hand: me.hand.map((c) => c.name),
          battlefield: me.battlefield.filter((c) => c.controller == null || c.controller === me.id).map((c) => c.name),
          deck: deckData.entries.filter((e) => e.card).map((e) => e.card!.name),
          turn: Math.max(1, Math.ceil(state.turn / Math.max(1, state.players.length))),
        },
        adviceMap,
      );
      sylvanPlan.current = { turn: state.turn, advice };
      return { step: "choose", advice };
    }
    if (onStack && /pay 4 life/i.test(msg)) {
      const seen = sylvanPays.current.turn === state.turn ? sylvanPays.current : (sylvanPays.current = { turn: state.turn, seqs: [] });
      if (!seen.seqs.includes(prompt.seq)) seen.seqs.push(prompt.seq);
      const n = seen.seqs.indexOf(prompt.seq);
      return { step: "pay", advice: plan, n, pay: plan ? n < plan.pay.length : false };
    }
    if (fromSylvan && /select a card from your hand/i.test(msg)) {
      const names = (prompt.cards ?? []).map((c) => c.name);
      const pick = plan?.back.find((n) => names.includes(n)) ?? (plan ? names.find((n) => !plan.pay.includes(n) && n !== plan.keep) : undefined);
      return { step: "back", advice: plan, pick, n: plan ? plan.back.length - plan.back.filter((n) => names.includes(n)).length : 0 };
    }
    return undefined;
  }, [adviceMap, deckData, state, prompt, ask, info?.you]);
  // Shocklands: "Do you want to pay 2 life?" as the land enters.
  const shock = useMemo(() => {
    if (!adviceMap || !deckData || !state || !prompt || info?.you == null || !/pay 2 life/i.test(prompt.message) || !/^yes$/i.test(prompt.ok.label)) return undefined;
    const me = state.players.find((p) => p.id === info.you);
    if (!me) return undefined;
    const shockText = (n: string) => /you may pay 2 life/i.test(adviceMap.get(n)?.oracleText ?? "");
    const land =
      prompt.cardName ??
      [...me.hand, ...me.battlefield].find((c) => c.id === prompt.card)?.name ??
      me.hand.find((c) => c.land && shockText(c.name))?.name;
    if (!land) return undefined;
    const advice = adviseShock(
      land,
      {
        turn: Math.max(1, Math.ceil(state.turn / Math.max(1, state.players.length))),
        hand: me.hand.filter((c) => c.id !== prompt.card).map((c) => c.name),
        battlefield: me.battlefield.filter((c) => c.id !== prompt.card && (c.controller == null || c.controller === me.id)).map((c) => ({ name: c.name, tapped: c.tapped, sick: c.sick })),
        command: me.commanders.filter((c) => me.command.some((x) => x.name === c.name)).map((c) => ({ name: c.name, casts: c.casts })),
        landPlayed: true,
        landsPlayed: me.landsPlayed,
        maxLandPlays: me.maxLandPlays,
        pool: me.manaPool,
        life: me.life,
      },
      adviceMap,
      deckData.identity,
    );
    return { land, advice };
  }, [adviceMap, deckData, state, prompt, info?.you]);
  // Rad counters: what the next rad trigger will do to you, then what it did.
  const radStart = useRef<{ turn: number; rad: number; life: number; gy: number; done?: string } | null>(null);
  const radNote = useMemo(() => {
    if (!state || info?.you == null) return undefined;
    const me = state.players.find((p) => p.id === info.you);
    if (!me) return undefined;
    const rad = radCount(me);
    const mine = state.activePlayer === me.id;
    const phase = state.phase ?? "";
    const beforeMain = mine && /untap|upkeep|draw/i.test(phase);
    // Remember your rad, life and graveyard when your turn starts, to report what the trigger did.
    if (mine && (radStart.current?.turn !== state.turn)) radStart.current = { turn: state.turn, rad, life: me.life, gy: me.graveyard.length };
    const start = mine && radStart.current?.turn === state.turn ? radStart.current : undefined;
    if (start && start.rad > 0 && !beforeMain && !start.done && (rad !== start.rad || me.graveyard.length > start.gy) && !state.stack.some((x) => /rad counter/i.test(x.text))) {
      const milled = Math.min(start.rad, me.graveyard.length - start.gy);
      const lost = start.rad - rad;
      start.done = `Rad trigger: you milled ${milled} card${milled === 1 ? "" : "s"}, lost ${lost} life and removed ${lost} rad counter${lost === 1 ? "" : "s"}${rad ? ` (${rad} left)` : ""}.`;
    }
    if (start?.done) return { on: false, text: start.done };
    if (!rad) return undefined;
    // Share of nonland cards in your deck: each one milled costs 1 life.
    let total = 0;
    let nonland = 0;
    for (const e of deckData?.entries ?? []) {
      total += e.quantity;
      if (!/\bLand\b/.test(e.card?.typeLine ?? "")) nonland += e.quantity;
    }
    const share = total ? nonland / total : 0.6;
    const loss = Math.round(rad * share);
    const when = beforeMain || state.stack.some((x) => /rad counter/i.test(x.text)) ? "at your main phase this turn" : "at the start of your next main phase";
    return { on: true, text: `☢ Rad ${rad}: ${when} you mill ${rad} and lose 1 life for each nonland card milled (about ${loss}; ${Math.round(share * 100)}% of your deck isn't land), removing that many counters. Milled cards feed your graveyard.` };
  }, [state, info?.you, deckData]);
  // Delirium decks that play off the top (Muad'Dib and the like): how far you are from turning it on.
  const deliriumNote = useMemo(() => {
    if (!deckData || !state || info?.you == null) return undefined;
    const text = (e: ResolvedEntry) => [e.card?.oracleText ?? "", ...(e.card?.faces.map((f) => f.oracleText ?? "") ?? [])].join("\n");
    const topPlay = deckData.entries.find((e) => /delirium[^\n]*(play|cast)[^\n]*top card of your library/i.test(text(e)));
    if (!topPlay) return undefined;
    const me = state.players.find((p) => p.id === info.you);
    if (!me) return undefined;
    const types = me.graveyardTypes ?? [];
    const who = topPlay.card!.name.split(",")[0];
    if (types.length >= 4) return { on: true, text: `Delirium is on (${types.join(", ")}): ${who} lets you play the top card of your library.` };
    const need = 4 - types.length;
    return { on: false, text: `Delirium ${types.length}/4${types.length ? ` (${types.join(", ")})` : ""}: ${need} more card type${need === 1 ? "" : "s"} in your graveyard and ${who} lets you play the top card of your library.` };
  }, [deckData, state, info?.you]);
  // Keep or mulligan, when Forge asks. Each new seven seen at that question is one more mulligan.
  const hands = useRef<string[]>([]);
  const keepAdvice = useMemo(() => {
    if (!adviceMap || !deckData || !state || !prompt || info?.you == null || !/keep your hand/i.test(prompt.message)) return undefined;
    const me = state.players.find((p) => p.id === info.you);
    if (!me || me.hand.length === 0) return undefined;
    const sig = me.hand.map((c) => c.id).sort((a, b) => a - b).join(",");
    // Only a full seven counts: the hand passes through smaller sizes while a new one is drawn.
    if (me.hand.length >= 7 && !hands.current.includes(sig)) hands.current.push(sig);
    if (!hands.current.includes(sig)) return undefined;
    const mulligans = hands.current.indexOf(sig);
    const command = me.command.map((c) => c.name);
    // Your library: the deck minus this hand and the commanders.
    const out = new Map<string, number>();
    for (const n of [...me.hand.map((c) => c.name), ...command]) out.set(n, (out.get(n) ?? 0) + 1);
    const library: string[] = [];
    for (const e of deckData.entries) {
      if (!e.card) continue;
      for (let i = 0; i < e.quantity; i++) {
        const left = out.get(e.card.name) ?? 0;
        if (left > 0) out.set(e.card.name, left - 1);
        else library.push(e.card.name);
      }
    }
    return adviseKeep(
      { hand: me.hand.map((c) => c.name), library, command, mulligans, toBottom: Math.max(0, mulligans - 1), onPlay: state.activePlayer == null ? undefined : state.activePlayer === me.id },
      adviceMap,
      deckData.identity,
    );
  }, [adviceMap, deckData, state, prompt, info?.you]);
  // Optional mill, surveil and scry: should the card(s) go, and which to keep on top.
  const coach = useMemo<{ mill?: MillAdvice; millEarly?: boolean; arrange?: ArrangeAdvice } | undefined>(() => {
    if (!adviceMap || !deckData || !state || info?.you == null) return undefined;
    const me = state.players.find((p) => p.id === info.you);
    if (!me) return undefined;
    const base = {
      library: me.library,
      graveyardTypes: me.graveyardTypes ?? [],
      hand: me.hand.map((c) => c.name),
      battlefield: me.battlefield.filter((c) => c.controller == null || c.controller === me.id).map((c) => c.name),
      deck: deckData.entries.filter((e) => e.card).map((e) => e.card!.name),
      turn: Math.max(1, Math.ceil(state.turn / Math.max(1, state.players.length))),
    };
    // Forge asks an optional mill either as a question or as a Yes/No prompt ("Do you want to mill one card?").
    // Before that, the trigger waits on the stack ("Let it resolve"): give the same call then, so it's ready.
    const pending = state.stack.find((x) => x.player === me.id && /you may mill/i.test(x.text));
    const millQ = ask?.kind === "confirm" && /\bmill\b/i.test(ask.title) ? ask.title : !ask && prompt && /\bmill\b/i.test(prompt.message) && /^yes$/i.test(prompt.ok.label) ? prompt.message : !ask && pending ? pending.text : undefined;
    const early = !!pending && !(prompt && /\bmill\b/i.test(prompt.message)) && !(ask?.kind === "confirm");
    if (millQ) {
      const m = /mill (\d+|a|an|one|two|three) cards?/i.exec(millQ)?.[1]?.toLowerCase();
      const count = !m || m === "a" || m === "an" || m === "one" ? 1 : m === "two" ? 2 : m === "three" ? 3 : Number(m) || 1;
      // You know what you'd mill only when you may look at the top card (Muad'Dib and the like).
      const cards = count === 1 && me.libraryTop ? [me.libraryTop.name] : [];
      return { mill: adviseMill({ ...base, cards, count }, adviceMap), millEarly: early };
    }
    if (ask?.kind === "arrange" && ask.options?.length) {
      return { arrange: adviseArrange({ ...base, cards: ask.options.map((o) => cardLabel(o.label)), away: ask.away ?? "bottom" }, adviceMap) };
    }
    return undefined;
  }, [hints, adviceMap, deckData, state, ask, prompt, info?.you]);
  const seatName = (pid: number) => shortName(info?.seats[pid]?.name ?? state?.players.find((p) => p.id === pid)?.name ?? `Player ${pid + 1}`);
  // Attack and block advice when Forge asks you to declare attackers or blockers.
  const combat = useMemo<{ attack?: AttackAdvice; block?: BlockAdvice } | undefined>(() => {
    if (!state || !prompt || info?.you == null) return undefined;
    const me = state.players.find((p) => p.id === info.you);
    if (!me) return undefined;
    const fighter = (c: TableCard): Fighter => ({
      id: c.id, name: c.name, power: c.power ?? 0, toughness: c.toughness ?? 0, damage: c.damage, keywords: c.keywords, commander: c.commander, token: c.token, tapped: c.tapped,
    });
    const mine = me.battlefield.filter((c) => c.creature && (c.controller == null || c.controller === me.id));
    const cmdDmg = (victim: Player, fromPlayer?: number) =>
      Object.fromEntries(victim.commanderDamage.filter((d) => fromPlayer === undefined || d.fromPlayer === fromPlayer).map((d) => [d.from, d.amount]));
    if (/to attack/i.test(prompt.message) && state.activePlayer === me.id) {
      // Forge doesn't mark attackers as selectable, so work it out: untapped, not summoning sick (or haste), no defender.
      const ready = (c: TableCard) => c.attacking || (!c.tapped && (!c.sick || !!c.keywords?.includes("Haste")) && !c.keywords?.includes("Defender"));
      const attackers = mine.filter(ready).map(fighter);
      if (!attackers.length) return undefined;
      const others = mine.filter((c) => !c.tapped && !ready(c)).map(fighter);
      const opponents = state.players
        .filter((p) => p.id !== me.id && !p.lost)
        .map((p) => ({ id: p.id, name: seatName(p.id), life: p.life, creatures: p.battlefield.filter((c) => c.creature).map(fighter), commanderDamage: cmdDmg(p, me.id) }));
      return { attack: adviseAttack({ attackers, others, myLife: me.life, opponents }) };
    }
    if (/to block/i.test(prompt.message)) {
      const attackers = state.players.filter((p) => p.id !== me.id).flatMap((p) => p.battlefield.filter((c) => c.attacking && (c.attackingPlayer == null || c.attackingPlayer === me.id)).map(fighter));
      if (!attackers.length) return undefined;
      const blockers = mine.filter((c) => !c.tapped).map(fighter);
      return { block: adviseBlock({ attackers, blockers, myLife: me.life, commanderDamage: cmdDmg(me) }) };
    }
    return undefined;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hints, state, prompt, info?.you]);
  // The mana bar: every mana maker you control, and how much of it can still tap.
  const mana = useMemo(() => {
    if (!playing || !state || !adviceMap || info?.you == null) return undefined;
    const me = state.players.find((p) => p.id === info.you);
    if (!me) return undefined;
    const mine = me.battlefield.filter((c) => c.controller == null || c.controller === me.id);
    const sources = manaSources(mine.map((c) => ({ name: c.name, tapped: c.tapped, sick: c.sick })), adviceMap, deckData?.identity ?? []);
    const sum = (xs: ManaSource[]) => xs.reduce((n, x) => n + x.amount, 0);
    return { sources, ready: sum(sources.filter((x) => x.ready)), total: sum(sources) };
  }, [playing, state, adviceMap, info?.you, deckData?.identity]);
  // Your hand at a glance: cards you can't play right now are dimmed with the reason; landfall and delirium cards are tagged.
  const handNotes = useMemo(() => {
    if (!playing || !state || !adviceMap || info?.you == null) return undefined;
    const me = state.players.find((p) => p.id === info.you);
    if (!me) return undefined;
    const notes = new Map<number, HandNote>();
    const myTurn = state.activePlayer === me.id;
    const priority = !!prompt?.message.startsWith("Priority: You");
    const main = /main/i.test(state.phase ?? "");
    const ready = [
      ...(mana?.sources.filter((x) => x.ready) ?? []),
      ...Object.entries(me.manaPool ?? {}).filter(([, v]) => v > 0).map(([k, v]) => ({ colors: k === "C" ? [] : [k as Color], amount: v })),
    ];
    // Forge's lands-played count can lag; when you have priority, a land you can't play means the drop is used.
    const handLands = me.hand.filter((c) => c.land);
    const landsLeft = priority && myTurn && main && !state.stack.length && handLands.length
      ? (handLands.some((c) => prompt!.actionable.includes(c.id)) ? 1 : 0)
      : Math.max(1, me.maxLandPlays ?? 1) - (me.landsPlayed ?? 0);
    const mine = me.battlefield.filter((c) => c.controller == null || c.controller === me.id);
    const triggers = [...new Set(mine.filter((c) => isLandfall(adviceMap.get(c.name))).map((c) => c.name.split(",")[0]!))];
    const types = me.graveyardTypes ?? [];
    const table = state.players.flatMap((p) => p.battlefield.map((c) => ({ name: c.name, mine: (c.controller ?? p.id) === me.id })));
    for (const c of [...me.hand, ...(me.libraryTop ? [me.libraryTop] : [])]) {
      const a = adviceMap.get(c.name);
      const tags: HandNote["tags"] = [];
      if (c.land && triggers.length) tags.push({ label: "Landfall", on: true, title: `Playing this land triggers ${triggers.join(", ")}.` });
      if (!c.land && isLandfall(a))
        tags.push({ label: "Landfall", title: landsLeft > 0 && myTurn ? "Cast it before your land drop to get the trigger this turn." : "Triggers whenever a land enters under your control." });
      if (a && /\bdelirium\b/i.test(a.oracleText))
        tags.push({ label: types.length >= 4 ? "Delirium ON" : `Delirium ${types.length}/4`, on: types.length >= 4, title: `Delirium: four or more card types in your graveyard${types.length ? ` (you have ${types.join(", ")})` : ""}.` });
      let dim: string | undefined;
      let dimWhy: string | undefined;
      if (priority && prompt && me.hand.includes(c) && a) {
        // Only with a clear reason: Forge's playable list can trail a card you just drew. Forge's list doesn't check
        // mana, so a card it lists is still dimmed when you can't pay for it.
        const why = castBlocker(a, ready, { myTurn, main, stackEmpty: !state.stack.length, landsLeft });
        dim = !prompt.actionable.includes(c.id) ? why : why && /^(Needs|X=)/.test(why) ? why : undefined;
        // Forge refused a card you can pay for: name a permanent on the table that stops it (Void Winnower…).
        if (!dim && !c.land && !prompt.actionable.includes(c.id)) {
          const r = castRestriction({ name: a.name, cmc: a.mv, typeLine: a.typeLine, manaCost: a.manaCost }, { table, myTurn, sorcerySpeed: myTurn && main && !state.stack.length, fromHand: true });
          if (r) {
            dim = `⛔ ${r.short}`;
            dimWhy = r.why;
          }
        }
      }
      if (dim || tags.length) notes.set(c.id, { dim, dimWhy, tags });
    }
    return notes;
  }, [playing, state, adviceMap, info?.you, prompt, mana]);
  // Retrace: the land the Coach said to discard for each graveyard cast this turn, for Forge's discard question.
  const retraceDiscard = useRef<{ turn: number; lands: string[] }>({ turn: -1, lands: [] });
  if (advice && state) {
    const lands = advice.casts.filter((c) => c.fromGrave && c.discard).map((c) => c.discard!);
    if (lands.length) retraceDiscard.current = { turn: state.turn, lands };
  }
  const play = useMemo<PlayInfo | null>(() => {
    if (!playing) return null;
    const marks = new Map<number, "chosen" | "pick" | "play">();
    if (prompt) {
      // Forge lists every card it could start casting, paid for or not; don't light up a spell you can't pay for
      // (a commander counts its tax: 2 more for each earlier cast).
      const me0 = state?.players.find((p) => p.id === info?.you);
      const ready = me0
        ? [
            ...(mana?.sources.filter((x) => x.ready) ?? []),
            ...Object.entries(me0.manaPool ?? {}).filter(([, v]) => v > 0).map(([k, v]) => ({ colors: k === "C" ? [] : [k as Color], amount: v })),
          ]
        : [];
      const unaffordable = (id: number) => {
        if (!me0) return false;
        const c = [...me0.hand, ...me0.command].find((x) => x.id === id);
        const a = c && !c.land ? adviceMap?.get(c.name) : undefined;
        if (!a) return false;
        const casts = me0.command.includes(c!) ? (me0.commanders?.find((x) => x.name === c!.name)?.casts ?? 0) : 0;
        const why = castBlocker(casts ? { ...a, manaCost: `{${2 * casts}}${a.manaCost}` } : a, ready, { myTurn: true, main: true, stackEmpty: true, landsLeft: 1 });
        return !!why && /^(Needs|X=)/.test(why);
      };
      for (const c of prompt.actionable) if (!unaffordable(c)) marks.set(c, "play");
      for (const c of [...prompt.selectable, ...prompt.targets]) marks.set(c, "pick");
      for (const c of prompt.chosen) marks.set(c, "chosen");
    }
    const delirium = !!deckData?.entries.some((e) => /\bdelirium\b/i.test(e.card?.oracleText ?? "") || e.card?.faces.some((f) => /\bdelirium\b/i.test(f.oracleText ?? "")));
    // Number the suggested cards on the table, in the order the coach lists them.
    const coach = new Map<number, number>();
    const me = state?.players.find((p) => p.id === info?.you);
    if (hints && advice && me) {
      const used = new Set<number>();
      adviceSteps(advice).forEach((st, i) => {
        const pool = st.fromGrave ? me.graveyard : st.fromTop ? (me.libraryTop ? [me.libraryTop] : []) : st.fromExile ? me.exile : st.fromCommand ? me.command : [...me.hand, ...me.command];
        const c = pool.find((x) => x.name === st.name && !used.has(x.id));
        if (c) {
          used.add(c.id);
          coach.set(c.id, i + 1);
        }
      });
    }
    // Retrace's discard: number the land the Coach picked (a spare basic, never your only source of a color).
    if (hints && me && prompt && /discard/i.test(prompt.message) && !/maximum|hand size/i.test(prompt.message) && retraceDiscard.current.turn === state?.turn && prompt.selectable.length) {
      for (const n of retraceDiscard.current.lands) {
        const c = me.hand.find((x) => x.name === n && prompt.selectable.includes(x.id));
        if (c) {
          coach.set(c.id, 1);
          break;
        }
      }
    }
    // Sylvan Library: number the two cards to choose, or the one to put back.
    if (hints && sylvan && prompt?.cards?.length && (sylvan.step === "choose" || sylvan.step === "back") && sylvan.advice) {
      const want = sylvan.step === "choose" ? sylvan.advice.choose : sylvan.pick ? [sylvan.pick] : [];
      const used = new Set<number>();
      want.forEach((n, i) => {
        const c = prompt.cards!.find((x) => x.name === n && !used.has(x.id) && !prompt.chosen.includes(x.id));
        if (c) {
          used.add(c.id);
          coach.set(c.id, i + 1);
        }
      });
    }
    // In combat the coach numbers attackers, or pairs each blocker with its attacker under one number.
    let coachPlayer: number | undefined;
    if (hints && combat?.attack) {
      combat.attack.attack.forEach((x, i) => coach.set(x.id, i + 1));
      coachPlayer = combat.attack.target?.id;
    } else if (hints && combat?.block) {
      combat.block.blocks.forEach((b, i) => {
        coach.set(b.blocker.id, i + 1);
        coach.set(b.attacker.id, i + 1);
      });
    }
    // Any other target: hurtful effects go on an opponent's best permanent, helpful ones on your own best creature.
    if (hints && me && state && isTargeting(prompt) && !coach.size && coachPlayer === undefined) {
      const about = [...state.stack.map((x) => x.text), prompt!.message].join("\n");
      if (!/\+1\/\+1 counter/i.test(about)) {
        const all = state.players.flatMap((p) => [...p.battlefield, ...p.graveyard, ...p.exile, ...p.hand].map((c) => ({ c, owner: p.id })));
        const pool = all.filter((x) => targetIds(prompt!).includes(x.c.id) && !prompt!.chosen.includes(x.c.id));
        const hurt = harmful(about);
        const side = pool.filter((x) => (hurt ? x.owner !== me.id : x.owner === me.id));
        const worth = (c: TableCard) => (c.commander ? 50 : 0) + (c.creature ? 2 * (c.power ?? 0) + (c.toughness ?? 0) : 0) + (c.land ? -20 : 10) + (c.token ? -3 : 0);
        const pick = side.sort((a, b) => worth(b.c) - worth(a.c))[0];
        // A land or token isn't worth a removal spell more than the opponent's face; nothing else, go face.
        if (pick && (!hurt || worth(pick.c) > 0 || !prompt!.players.length)) coach.set(pick.c.id, 1);
        else if (hurt && prompt!.players.length) {
          const opp = state.players.filter((p) => prompt!.players.includes(p.id) && p.id !== me.id && !p.lost).sort((a, b) => a.life - b.life)[0];
          if (opp) coachPlayer = opp.id;
        }
      }
    }
    // Targets for rad and +1/+1 counter effects (Wise Mothman and the like).
    if (hints && me && state && prompt && !combat?.attack && !combat?.block) {
      const about = [...state.stack.map((x) => x.text), prompt.message].join("\n");
      // Rad counters on a target player: the opponent lowest on life, who is closest to dying to the life loss.
      if (prompt.players.length && /rad counter/i.test(about)) {
        const opp = state.players.filter((p) => prompt.players.includes(p.id) && p.id !== me.id && !p.lost).sort((a, b) => a.life - b.life)[0];
        if (opp) coachPlayer = opp.id;
      }
      // +1/+1 counters on target creatures: your own, biggest fliers and attackers first.
      const pickable = [...prompt.targets, ...prompt.selectable];
      if (pickable.length && /\+1\/\+1 counter/i.test(about)) {
        const mine = me.battlefield.filter((c) => c.creature && pickable.includes(c.id) && !prompt.chosen.includes(c.id));
        const rank = (c: TableCard) => (c.keywords?.includes("Flying") ? 100 : 0) + (c.sick ? 0 : 10) + (c.power ?? 0);
        // "up to X": Forge gives X as "[Amount: N]" in the ability's text.
        const amount = Number(/\+1\/\+1 counter[^\n]*\[Amount: (\d+)\]/i.exec(about)?.[1] ?? NaN);
        const n = Number.isFinite(amount) ? amount : prompt.max > 0 && prompt.max < 50 ? prompt.max : mine.length;
        mine.sort((a, b) => rank(b) - rank(a)).slice(0, Math.max(1, n)).forEach((c, i) => coach.set(c.id, i + 1));
      }
    }
    return { prompt: prompt ?? undefined, act, marks, delirium, coach, coachPlayer, hand: handNotes };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing, prompt, deckData, hints, advice, combat, state, info?.you, handNotes, sylvan, mana, adviceMap]);
  // The turn checklist: what the Coach suggested at the start of your turn, then each item ticks off from the board.
  const [turnPlan, setTurnPlan] = useState<{ turn: number; land?: string; casts: string[] } | null>(null);
  useEffect(() => {
    if (!advice || !state || state.activePlayer !== info?.you) return;
    const steps = adviceSteps(advice);
    if (!steps.length) return;
    // Graveyard (retrace) casts are kept apart: "gy:" + name.
    const casts = steps.filter((x) => !x.land).map((x) => (x.fromGrave ? `gy:${x.name}` : x.name));
    // The first suggestion of the turn, then any play the Coach adds as the turn goes (a land drop can open up a spell).
    if (turnPlan?.turn !== state.turn) setTurnPlan({ turn: state.turn, land: steps.find((x) => x.land)?.name, casts });
    else {
      const extra = casts.filter((n) => !turnPlan.casts.includes(n));
      if (extra.length) setTurnPlan({ ...turnPlan, casts: [...turnPlan.casts, ...extra] });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [advice, state?.turn]);
  // A ritual (Dark Ritual) only makes mana: on its own it's never a reason to spend mana or hold it open.
  const ritual = (name: string) => {
    const c = adviceMap?.get(name);
    return !!c && isRitual(c);
  };
  // Before you pass the turn with mana unspent and something still castable, the Coach asks once.
  const unspent = useMemo(() => {
    if (!hints || !mana?.ready || !state || !prompt || info?.you == null || state.activePlayer !== info.you || state.stack.length) return undefined;
    if (!prompt.message.startsWith("Priority: You")) return undefined;
    const me = state.players.find((p) => p.id === info.you);
    if (!me) return undefined;
    // Held on purpose, or an X spell not worth casting at the X you can pay.
    const held = new Set([...(advice?.hold ?? []).map((h) => h.name), ...(advice?.waiting ?? []).filter((w) => /has X in its cost/.test(w.why)).map((w) => w.name)]);
    // Graveyard casts (retrace) count only while you hold a land card to discard.
    const fuel = me.hand.some((c) => c.land);
    const names = [...me.hand, ...me.command, ...(fuel ? me.graveyard : []), ...me.exile, ...(me.libraryTop ? [me.libraryTop] : [])].filter((c) => !c.land && prompt.actionable.includes(c.id) && !held.has(c.name) && !ritual(c.name)).map((c) => c.name);
    const castable = [...new Set(names)];
    if (!castable.length) return undefined;
    const main2 = /main.*(2|post)|postcombat|end of turn|^end/i.test(state.phase ?? "");
    return { main2, text: `You still have ${mana.ready} mana unused and can cast ${castable.slice(0, 3).join(", ")}${castable.length > 3 ? ` and ${castable.length - 3} more` : ""}. It empties at the end of the turn.` };
  }, [hints, mana, state, prompt, info?.you, advice]);
  const [passCheck, setPassCheck] = useState<{ action: TableAction; text: string } | null>(null);
  useEffect(() => setPassCheck(null), [prompt]);
  // End my turn, or Next from your second main phase, goes through the check first.
  const passAct = (a: TableAction) => {
    if (unspent && !passCheck && (a.kind === "endturn" || (a.kind === "ok" && unspent.main2))) {
      setPassCheck({ action: a, text: unspent.text });
      notePage(`Pass check: ${unspent.text}`);
      return;
    }
    setPassCheck(null);
    act(a);
  };
  const passActRef = useRef(passAct);
  const attackedOn = useRef<number | null>(null);
  const landsAtStart = useRef<{ turn: number; n: number } | null>(null);
  const checklist = useMemo<{ title: string; items: CheckItem[] } | undefined>(() => {
    if (!playing || !state || info?.you == null || state.turn < 1 || info.status !== "running") return undefined;
    const me = state.players.find((p) => p.id === info.you);
    if (!me) return undefined;
    const mine = me.battlefield.filter((c) => c.controller == null || c.controller === me.id);
    const idx = PHASES.findIndex((ph) => ph.key.test(state.phase ?? ""));
    const ATTACK = PHASES.findIndex((ph) => ph.label === "Attack");
    const MAIN2 = PHASES.findIndex((ph) => ph.label === "End combat");
    // Untapped mana: lands, plus rocks and dorks (not summoning sick) that make mana.
    const open = (mana?.ready ?? 0);
    const instants = (advice?.hold ?? []).map((h) => h.name);

    if (state.activePlayer !== me.id) {
      // Their turn: what you can still do.
      const items: CheckItem[] = [];
      const castable = me.hand.filter((c) => prompt?.actionable.includes(c.id) && !c.land && !ritual(c.name)).map((c) => c.name);
      items.push(
        castable.length
          ? { key: "instant", label: `You can respond with ${castable.join(", ")}`, detail: `${open} mana open`, status: "todo" }
          : { key: "instant", label: "Nothing to cast on their turn", detail: open ? `${open} mana open` : undefined, status: "skip" },
      );
      const attacked = state.players.some((p) => p.id !== me.id && p.battlefield.some((c) => c.attacking && (c.attackingPlayer == null || c.attackingPlayer === me.id)));
      items.push(attacked ? { key: "block", label: "They're attacking you: choose blocks", detail: "the Coach pairs them up", status: "now" } : { key: "block", label: "Blocks", detail: "if they attack you, the Coach will say how to block", status: "skip" });
      return { title: `${seatName(state.activePlayer ?? 0)}'s turn`, items };
    }

    const items: CheckItem[] = [];
    // 1. Land drop(s).
    const drops = Math.max(1, me.maxLandPlays ?? 1);
    // Lands you control now against the start of your turn, in case Forge's own count lags behind.
    const landsNow = mine.filter((c) => c.land).length;
    if (landsAtStart.current?.turn !== state.turn) landsAtStart.current = { turn: state.turn, n: landsNow - (me.landsPlayed ?? 0) };
    const played = Math.max(me.landsPlayed ?? 0, landsNow - landsAtStart.current.n);
    const landInHand = me.hand.some((c) => c.land) || !!(me.libraryTop?.land && prompt?.actionable.includes(me.libraryTop.id)) || (!!prompt && playableExile(me, prompt).some((c) => c.land));
    const which = turnPlan?.turn === state.turn && turnPlan.land ? turnPlan.land : undefined;
    items.push(
      played >= drops
        ? { key: "land", label: drops > 1 ? `Land drops made (${played} of ${drops})` : "Land drop made", status: "done" }
        : landInHand
          ? { key: "land", label: drops > 1 ? `Play a land (${played} of ${drops} so far)` : "Play a land", detail: which, status: idx >= MAIN2 && played === 0 ? "warn" : "todo" }
          : { key: "land", label: played ? `Land drops: ${played} of ${drops}` : "No land to play", detail: played ? "no more lands in hand" : "none in hand", status: "skip" },
    );
    // 2. The Coach's plays for this turn, ticked off as each one leaves your hand.
    const plan = turnPlan?.turn === state.turn ? turnPlan.casts : [];
    if (plan.length) {
      const inHand = [...me.hand.map((c) => c.name), ...me.command.map((c) => c.name), ...(me.libraryTop ? [me.libraryTop.name] : []), ...(prompt ? playableExile(me, prompt).map((c) => c.name) : [])];
      const left = [...inHand];
      const grave = me.graveyard.map((c) => c.name);
      for (const entry of plan) {
        const gy = entry.startsWith("gy:");
        const n = gy ? entry.slice(3) : entry;
        const from = gy ? grave : left;
        const k = from.indexOf(n);
        if (k >= 0) from.splice(k, 1);
        items.push({ key: `cast-${items.length}-${entry}`, label: `Cast ${n}`, detail: gy ? "from your graveyard: discard a land" : undefined, status: k >= 0 ? (idx >= MAIN2 ? "warn" : "todo") : "done" });
      }
    } else {
      items.push({ key: "cast", label: "Spells", detail: "nothing worth casting yet: the Coach says when", status: "skip" });
    }
    // 3. Attack.
    if (mine.some((c) => c.attacking)) attackedOn.current = state.turn;
    const attacked = attackedOn.current === state.turn;
    const ready = mine.some((c) => c.creature && (c.attacking || (!c.tapped && (!c.sick || c.keywords?.includes("Haste")) && !c.keywords?.includes("Defender"))));
    items.push(
      attacked
        ? { key: "attack", label: "Attacked", status: "done" }
        : idx > ATTACK && idx >= 0
          ? { key: "attack", label: ready ? "No attack this turn" : "Attack", detail: ready ? undefined : "no creatures ready", status: "skip" }
          : prompt && /to attack/i.test(prompt.message)
            ? { key: "attack", label: "Declare attackers now", detail: "the numbered creatures", status: "now" }
            : ready
              ? { key: "attack", label: "Attack", detail: "the Coach says who and with what in combat", status: "todo" }
              : { key: "attack", label: "Attack", detail: "no creatures ready", status: "skip" },
    );
    // 4. Mana: spend it, or keep it open on purpose.
    const late = idx >= MAIN2;
    const spendable = [...me.hand, ...me.command, ...me.graveyard, ...me.exile, ...(me.libraryTop ? [me.libraryTop] : [])].some((c) => !c.land && prompt?.actionable.includes(c.id) && !ritual(c.name));
    const planLeft = items.some((i) => i.key.startsWith("cast-") && i.status !== "done");
    items.push(
      open === 0
        ? { key: "mana", label: "No mana left open", status: "done" }
        : !spendable && !planLeft && !instants.length
          ? { key: "mana", label: `${open} mana open`, detail: "nothing in hand to spend it on", status: "skip" }
        : instants.length
          ? { key: "mana", label: `${open} mana open`, detail: `fine if you're holding up ${instants.join(", ")}`, status: late ? "skip" : "todo" }
          : { key: "mana", label: `${open} mana unused`, detail: late ? "it empties at end of turn" : "spend it if a play fits", status: late ? "warn" : "todo" },
    );
    return { title: "Your turn", items };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing, state, prompt, info?.you, info?.status, turnPlan, advice, mana]);
  // Record each decision for the after-game review: what the Coach said and what you did (even with the Coach off).
  const recorder = useGameRecorder({ game: info?.startedAt ? `${id}@${info.startedAt}` : undefined, state, prompt, you: playing ? info?.you : undefined, advice, keep: keepAdvice, mill: coach?.millEarly ? undefined : coach?.mill, shock, attack: combat?.attack, block: combat?.block });
  onActRef.current = playing ? recorder.onAct : undefined;
  const gameOver = info?.status === "finished";
  // Built in an effect, after the recorder's own effects have taken in the final state.
  const [review, setReview] = useState<{ review: ReturnType<typeof reviewGame>; record: ReturnType<typeof recorder.record> } | undefined>();
  useEffect(() => {
    if (gameOver && playing && state) {
      const record = recorder.record(info?.winner == null ? null : info.winner === "You", plan);
      setReview({ review: reviewGame(record), record });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gameOver, playing, plan, info?.winner, state]);
  // Keyboard shortcuts while you play (press ? for the list).
  const [keysOpen, setKeysOpen] = useState(false);
  useEffect(() => {
    if (!playing) return;
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (el?.closest("input, textarea, select, [contenteditable]") || e.altKey) return;
      if (e.key === "Escape") {
        setKeysOpen(false);
        setPassCheck(null);
        return;
      }
      if (e.key === "?") {
        setKeysOpen((o) => !o);
        return;
      }
      if (ask) return;
      const k = e.key.toLowerCase();
      const mod = e.ctrlKey || e.metaKey;
      if (k === "z" && (mod || !e.shiftKey) && prompt?.undo?.can) {
        e.preventDefault();
        act({ kind: "undo" });
        return;
      }
      if (mod) return;
      // Space and Enter press the main button, unless a button has focus (then the browser presses that one).
      if ((e.key === " " || e.key === "Enter") && !el?.closest("button")) {
        // Never skip a target by accident: with nothing chosen, press "No target" with the mouse.
        if (isTargeting(prompt) && !prompt!.chosen.length) {
          e.preventDefault();
          return;
        }
        if (prompt?.ok.enabled) {
          e.preventDefault();
          passActRef.current({ kind: "ok" });
        }
        return;
      }
      const me = state?.players.find((p) => p.id === info?.you);
      const priority = !!prompt?.message.startsWith("Priority: You");
      const yesNo = prompt?.ok.label === "Yes" && prompt.cancel.label === "No";
      const keep = !!prompt && /keep your hand/i.test(prompt.message);
      if (k === "e" && priority && state?.activePlayer === info?.you && prompt?.cancel.enabled) passActRef.current({ kind: "endturn" });
      else if (k === "y" && yesNo && prompt.ok.enabled) act({ kind: "ok" });
      else if (k === "n" && yesNo && prompt.cancel.enabled) act({ kind: "cancel" });
      else if (k === "k" && keep && prompt.ok.enabled) act({ kind: "ok" });
      else if (k === "m" && keep && prompt.cancel.enabled) act({ kind: "cancel" });
      else if (k === "l" && me && prompt) {
        // The land the Coach suggests, else any land you can play.
        const lands = [...me.hand, ...(me.libraryTop ? [me.libraryTop] : [])].filter((c) => c.land && prompt.actionable.includes(c.id));
        const pick = (advice && adviceSteps(advice).find((st) => st.land && lands.some((c) => c.name === st.name))?.name) ?? undefined;
        const c = lands.find((x) => x.name === pick) ?? lands[0];
        if (c) act({ kind: "card", id: c.id });
      } else if (k === "c" && prompt && play?.coach?.size) {
        // The Coach's next numbered card.
        const next = [...play.coach.entries()].sort((a, b) => a[1] - b[1]).find(([cid]) => prompt.actionable.includes(cid) || prompt.selectable.includes(cid));
        if (next) act({ kind: "card", id: next[0] });
      } else if (k === "g" || k === "x") window.dispatchEvent(new CustomEvent("ct-pile", { detail: k === "g" ? "graveyard" : "exile" }));
      else if (k === "t") setSide((x) => (x === "coach" ? "log" : "coach"));
      else if (k === "p") hidePanel(!panelHidden);
      else if (k === "h") setHints(!hints);
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing, prompt, ask, state, advice, play, hints, info?.you, panelHidden]);

  passActRef.current = passAct;

  // Phase stops: sent to Forge when the game starts and whenever you change them (the goldfish's turns never stop).
  const [stops, setStops, smartPass, setSmartPass] = useStops();
  const sentStops = useRef("");
  useEffect(() => {
    if (!playing || info?.status !== "running") return;
    const key = JSON.stringify(stops) + (info.goldfish ? "g" : "");
    if (key === sentStops.current) return;
    sentStops.current = key;
    act({ kind: "stops", side: "mine", phases: stops.mine });
    if (!info.goldfish) act({ kind: "stops", side: "theirs", phases: stops.theirs });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing, info?.status, info?.goldfish, stops]);
  const toggleStop = (side: "mine" | "theirs", type: string) => {
    const cur = stops[side];
    setStops({ ...stops, [side]: cur.includes(type) ? cur.filter((x) => x !== type) : [...cur, type] });
  };
  // Smart passing: at a stop where you have nothing to do (no card you can play, no ability, nothing of theirs to
  // answer), pass on your behalf, like Arena. Your first main phase, your own spells on the stack and any stop you added
  // yourself always stop.
  const [skipped, setSkipped] = useState<{ at: number; text: string } | null>(null);
  const autoPassed = useRef<TablePrompt | null>(null);
  useEffect(() => {
    if (!playing || !smartPass || !prompt || !state || info?.you == null || ask || passCheck) return;
    if (!prompt.message.startsWith("Priority: You") || !prompt.ok.enabled || autoPassed.current === prompt) return;
    const me = state.players.find((p) => p.id === info.you);
    if (!me) return;
    const mine = state.activePlayer === me.id;
    const phase = PHASES.find((ph) => ph.key.test(state.phase ?? ""));
    if (mine && phase?.type === "MAIN1") return;
    // Your own spells and abilities stop, so you can respond, except a trigger that will do nothing: an Equipment's or
    // Aura's "equipped/enchanted creature" ability while it isn't attached (Sting, the Glinting Dagger, every combat).
    const idle = idleTrigger(state);
    if (state.stack[0] && state.stack[0].player === me.id && !idle) return;
    // A stop you added yourself always holds; smart passing only covers the standard ones (and their spells).
    if (!state.stack.length && phase?.type && !DEFAULT_STOPS[mine ? "mine" : "theirs"].includes(phase.type)) return;
    // Anything you could do: a card from hand, command zone or the top of your library, or a non-mana ability.
    const handIds = new Set([...me.hand, ...me.command, ...me.exile, ...(me.libraryTop ? [me.libraryTop] : [])].map((c) => c.id));
    const manaOnly = new Set(me.battlefield.filter((c) => c.land || (adviceMap?.get(c.name)?.producedMana.length ?? 0) > 0).map((c) => c.id));
    // A ritual (Dark Ritual) is castable at every step but only makes mana: never a reason to stop.
    const rituals = new Set([...me.hand, ...me.command].filter((c) => ritual(c.name)).map((c) => c.id));
    const something = prompt.actionable.some((cid) => !rituals.has(cid) && (handIds.has(cid) || !manaOnly.has(cid)));
    if (something) return;
    const t = setTimeout(() => {
      if (autoPassed.current === prompt) return;
      autoPassed.current = prompt;
      act({ kind: "ok" });
      setSkipped({
        at: Date.now(),
        text: idle ? `Let ${idle} resolve: it isn't attached to anything, so it does nothing` : `Passed ${state.stack.length ? `on ${state.stack[0]?.card ?? "their spell"}` : (phase?.label ?? "this step")}: nothing to do`,
      });
    }, 450);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing, smartPass, prompt, state, ask, passCheck, info?.you, adviceMap]);
  const extra = useMemo(() => Object.entries(info?.images ?? {}).map(([name, images]) => ({ name, images })), [info?.images]);
  const fresh = useMemo(() => new Set([...seen.current].filter(([, at]) => at && now - at < FRESH_MS).map(([cid]) => cid)), [now, state]);
  const countered = useMemo(() => new Map([...counterFx.current].filter(([, x]) => now - x.at < COUNTER_MS || info?.paused)), [now, state, info?.paused]);
  // Card names a notice may list: every deck's cards (libraries included) and whatever is on the table.
  const noticeNames = useMemo(() => {
    const out = new Set(Object.keys(info?.images ?? {}));
    for (const p of state?.players ?? []) for (const c of [...p.hand, ...p.battlefield, ...p.graveyard, ...p.exile, ...p.command]) out.add(c.name);
    return [...out];
  }, [info?.images, state?.players]);
  // Cards a notice can point at: everything on the battlefield, your hand and the command zones.
  const noticeCards = useMemo(() => {
    const out: Array<{ id: number; name: string }> = [];
    for (const p of state?.players ?? []) for (const c of [...p.battlefield, ...p.hand, ...p.command]) if (c.id > 0) out.push({ id: c.id, name: c.name });
    return out;
  }, [state?.players]);
  const fullNames = useMemo(() => (state?.players ?? []).map((p) => p.name).sort((a, b) => b.length - a.length), [state?.players]);
  // Forge says only "X was put into Graveyard from Battlefield"; each such line gets its cause ("Why: …").
  const log = useMemo(() => {
    const raw = state?.log ?? [];
    const flat: string[] = [];
    const at: number[] = [];
    for (const l of raw) {
      at.push(flat.length);
      flat.push(...l.split("\n"));
    }
    const permanents = new Set((state?.players ?? []).flatMap((p) => p.battlefield.map((c) => c.name)));
    return raw.map((l, j) => tidyLine(/ from Battlefield\.?$/.test(l) && !l.includes("\n") ? explainLeave(flat, at[j]!, permanents) : l, fullNames));
  }, [state?.log, state?.players, fullNames]);
  const tableRead = useTableRead({ tableId: Number(id), state, you: info?.you, log, enabled: readOn && playing && !info?.goldfish && info?.status === "running", onNote: notePage });
  namesRef.current = fullNames;
  const live = info?.status === "running" || info?.status === "starting";
  // Who went first: seen at turn 1, or worked back from the current turn (players take turns in seat order).
  const firstRef = useRef<number | null>(null);
  if (state && firstRef.current === null && state.turn >= 1 && state.activePlayer !== null) {
    const ids = state.players.map((p) => p.id);
    const k = ids.indexOf(state.activePlayer);
    if (k >= 0) firstRef.current = ids[(((k - (state.turn - 1)) % ids.length) + ids.length) % ids.length]!;
  }
  const turnOrder = useMemo(() => {
    const ids = (state?.players ?? []).map((p) => p.id);
    const k = firstRef.current === null ? -1 : ids.indexOf(firstRef.current);
    return k < 0 ? [] : [...ids.slice(k), ...ids.slice(0, k)];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state?.players.length, firstRef.current]);
  const youId = playing ? info?.you : undefined;
  const nameOf = (pid: number) => (pid === youId ? "You" : seatName(pid));
  const cardNames = useMemo(() => {
    const m = new Map<number, string>();
    for (const p of state?.players ?? []) for (const c of p.battlefield) m.set(c.id, c.name);
    return m;
  }, [state]);
  const onField = useMemo(() => new Set(cardNames.keys()), [cardNames]);
  // Banners: who goes first (once, at the start), then whose turn it is each time it changes.
  const [banner, setBanner] = useState<{ key: string; title: string; sub?: string; order?: number[] } | null>(null);
  const shownStart = useRef(false);
  const lastTurnKey = useRef("");
  useEffect(() => {
    if (!state || state.activePlayer === null || state.turn < 1 || !live) return;
    const key = `${state.turn}-${state.activePlayer}`;
    if (key === lastTurnKey.current) return;
    lastTurnKey.current = key;
    if (!shownStart.current) {
      shownStart.current = true;
      if (state.turn <= 1 && turnOrder.length) {
        // The dice: "You 14 · Rocco 18" (and a re-roll for a tie), from the bridge's roll.
        const rolls = info?.dice?.replace(/^Rolling for first \(d20\):\s*/, "").replace(/\.\s*[^.]*goes first\.?$/, "").replace(/, /g, " · ");
        setBanner({ key: "start", title: `${nameOf(turnOrder[0]!)} ${turnOrder[0] === youId ? "go" : "goes"} first`, sub: `${rolls ? `🎲 d20: ${rolls}. ` : ""}${info?.walkers?.startsWith("Robots follow") ? "🧠 Robots follow AI game plans. " : ""}Turns go clockwise:`, order: turnOrder });
        return;
      }
    }
    setBanner({ key, title: state.activePlayer === youId ? "Your turn" : `${seatName(state.activePlayer)}'s turn`, sub: `Turn ${state.turn}` });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state?.turn, state?.activePlayer, live, turnOrder]);
  useEffect(() => {
    if (!banner) return;
    const t = setTimeout(() => setBanner((b) => (b?.key === banner.key ? null : b)), banner.order ? 4500 : 1600);
    return () => clearTimeout(t);
  }, [banner]);
  const n = state?.players.length ?? 0;
  const recent = log.slice(-3).reverse();
  // While paused, the latest life change stays on screen so you can look at it.
  const lastLifeAt = lifeEvents.current.at(-1)?.at;

  // Focus mode, with two or more opponents: which opponents' boards are folded to one line.
  const folded = useMemo(() => {
    const out = new Set<number>();
    if (!focus || !playing || !state || info?.you == null) return out;
    const opps = state.players.filter((p) => p.id !== info.you);
    if (opps.length < 2) return out;
    const picking = new Set([...(prompt?.selectable ?? []), ...(prompt?.targets ?? [])]);
    for (const p of opps) {
      const open =
        opened.has(p.id) ||
        state.activePlayer === p.id ||
        p.battlefield.some((c) => picking.has(c.id) || c.attackingPlayer === info.you) ||
        (combat?.block?.blocks ?? []).some((b) => p.battlefield.some((c) => c.id === b.attacker.id));
      if (!open) out.add(p.id);
    }
    return out;
  }, [focus, playing, state, info?.you, prompt, opened, combat]);
  const allFolded = folded.size > 0 && folded.size === (state?.players.length ?? 1) - 1;
  // Grow the active board (2+ opponents): every board keeps its spot (opponents along the top in turn order after you,
  // you along the bottom); the board of the player whose turn it is widens to about 60% of the screen.
  const ring = (() => {
    if (!grow || !playing || !state || info?.you == null) return null;
    const ids = state.players.map((p) => p.id);
    const k = ids.indexOf(info.you);
    const opps = [...ids.slice(k + 1), ...ids.slice(0, k)];
    if (opps.length < 2) return null;
    const active = state.activePlayer ?? -1;
    // Active opponent: 60% of the row (3fr of 5 with 3 opponents, 1.5fr of 2.5 with 2).
    const wide = (opps.length - 1) * 1.5;
    const cols = opps.map((id) => (id === active ? `minmax(0, ${wide}fr)` : "minmax(0, 1fr)")).join(" ");
    // Your turn: your board takes about 60% of the height.
    const rows = allFolded ? "auto minmax(0, 1fr) auto" : active === info.you ? "minmax(0, 1fr) minmax(0, 1.5fr) auto" : "minmax(0, 1.6fr) minmax(0, 1fr) auto";
    return { opps, active, cols, rows };
  })();
  const ringCols = ring ? ring.opps.length : 0;
  const sweepOn = !!(sweep && state && sweep.turn === state.turn);
  const liveGhosts = ghosts.filter((g) => info?.paused || now - g.at < GHOST_MS);

  // The Coach: on wide screens it fills the right-hand column (the log is a tab there); otherwise it sits under the prompt.
  const coachTextRef = useRef<HTMLDivElement>(null);
  const coachPanel = playing ? (
          <>
            {adviceMap && info?.status !== "finished" && (
              hints ? (
                <CoachFrame className={wide ? "" : "max-h-[34vh] overflow-y-auto"} right={<label className="flex items-center gap-1 text-xs text-[var(--muted)]"><input type="checkbox" checked={hints} onChange={(e) => setHints(e.target.checked)} /> Coach on</label>}>
                  <div ref={coachTextRef} className="min-w-0 text-sm">
                    {checklist && !sylvan && !(focus && checklist.items.every((i) => i.status === "done" || i.status === "skip")) && <TurnChecklist title={checklist.title} items={checklist.items} compact={focus} />}
                    {nextDraw && <div className="mb-0.5 text-xs text-[var(--muted)]">Top of your library: <span className="font-semibold text-[var(--ink)]">{nextDraw}</span></div>}
                    {radNote && <div className="mb-0.5 text-xs" style={{ color: radNote.on ? "var(--warn)" : "var(--muted)" }}>{radNote.text}</div>}
                    {deliriumNote && <div className="mb-0.5 text-xs" style={{ color: deliriumNote.on ? "var(--ok)" : "var(--muted)" }}>{deliriumNote.text}</div>}
                    {isTargeting(prompt) ? (
                      <span>
                        {(() => {
                          const pid = [...(play?.coach?.entries() ?? [])].find(([, n]) => n === 1)?.[0];
                          const c = pid === undefined ? undefined : state?.players.flatMap((p) => [...p.battlefield, ...p.graveyard, ...p.exile, ...p.hand].map((x) => ({ x, p }))).find((y) => y.x.id === pid);
                          if (c) return <><b>Target {c.x.name}</b> ({c.p.id === info?.you ? "yours" : seatName(c.p.id)}): numbered 1 under “Targets”.</>;
                          if (play?.coachPlayer != null) return <><b>Target {seatName(play.coachPlayer)}</b>: nothing of theirs is worth it more, and they're lowest on life. Their button glows.</>;
                          return /\byou may\b/i.test(prompt?.message ?? "") ? "Choose a target under “Targets”, or press Don't use it if nothing is worth hitting: you'll be asked nothing more." : "Choose a target under “Targets”, or press No target if it's optional and nothing is worth it.";
                        })()}
                      </span>
                    ) : ask && coach ? (
                      <span>Advice for this question is in the dialog.</span>
                    ) : combat?.attack ? (
                      <AttackBox advice={combat.attack} />
                    ) : combat?.block ? (
                      <BlockBox advice={combat.block} />
                    ) : sylvan ? (
                      <SylvanBox s={sylvan} />
                    ) : shock ? (
                      <ShockBox land={shock.land} advice={shock.advice} />
                    ) : coach?.mill ? (
                      <>
                        {coach.millEarly && <p className="mb-1 text-xs text-[var(--muted)]">Your landfall trigger is on the stack. When it resolves you'll be asked whether to mill:</p>}
                        <MillBox advice={coach.mill} bare early={coach.millEarly} />
                      </>
                    ) : keepAdvice ? (
                      <KeepBox advice={keepAdvice} />
                    ) : advice ? (
                      <>
                        <AdviceBox advice={advice} compact />
                        {!focus && (play?.coach?.size ?? 0) > 0 && <p className="mt-1 text-[11px] text-[var(--muted)]">The numbered cards with the blue glow are the ones to play, in order.</p>}
                      </>
                    ) : (
                      <span className="text-[var(--muted)]">{focus ? (state && state.activePlayer !== info?.you ? "Nothing for you to do: watch the prompt bar for anything they do to you." : "Nothing to suggest right now.") : "Suggestions show in your main phase, and when a choice comes up (mulligan, mill, surveil, scry)."}</span>
                    )}
                    {plan && !(focus && state && state.turn > (state.players.length ?? 1)) && (
                      <div className="mt-2 border-t border-[var(--coach)]/30 pt-2">
                        <GamePlanView plan={plan} open={planOpen} deckHref={deckId ? `/decks/${deckId}` : undefined} narrow />
                      </div>
                    )}
                  </div>
                  {state && <AskClaudeWhy tableId={Number(id)} spot={`${state.turn}|${state.phase}|${state.activePlayer}`} coachText={() => coachTextRef.current?.innerText ?? ""} prompt={ask?.title ?? prompt?.message} log={log} plan={plan ? JSON.stringify(plan).slice(0, 3000) : undefined} />}
                  {state && <AskWinPlan tableId={Number(id)} turn={state.turn} log={log} plan={plan ? JSON.stringify(plan).slice(0, 3000) : undefined} />}
                </CoachFrame>
              ) : (
                <div className="flex items-center gap-2 rounded-lg border border-[var(--line)] bg-[var(--panel)] px-3 py-1 text-xs text-[var(--muted)]">
                  Coach is off.
                  <label className="ml-auto flex items-center gap-1"><input type="checkbox" checked={hints} onChange={(e) => setHints(e.target.checked)} /> Coach on</label>
                </div>
              )
            )}
            {playing && !info?.goldfish && <TableReadPanel r={tableRead} enabled={readOn} onToggle={chooseRead} />}
            {playing && !info?.goldfish && readOn && <CardBubbles r={tableRead} />}
            {review && <GameReviewView review={review.review} deckHref={deckId ? `/decks/${deckId}` : undefined} />}
            {review && <ClaudeGameReview record={review.record} review={review.review} log={log} deckName={info?.seats[0]?.name} plan={plan ? JSON.stringify(plan).slice(0, 3000) : undefined} />}
          </>
  ) : null;

  return (
    <CardPreviewProvider extra={extra}>
      <PlayCtx.Provider value={play}>
      <NamesCtx.Provider value={{ card: cardNames, player: nameOf }}>
      <LayoutGroup>
      <FreshCtx.Provider value={fresh}>
      <CounterCtx.Provider value={countered}>
        <div className={`fixed inset-x-0 bottom-0 grid grid-cols-[minmax(0,1fr)] ${
          // One auto row each: header, prompt, play tester tools, wipe summary; the board takes the rest.
          [
            "grid-rows-[auto_auto_minmax(0,1fr)]",
            "grid-rows-[auto_auto_auto_minmax(0,1fr)]",
            "grid-rows-[auto_auto_auto_auto_minmax(0,1fr)]",
          ][Number(!!info?.goldfish) + Number(sweepOn)]
        } gap-2 bg-[var(--bg)] p-2 sm:p-3 ${playing || full ? "z-50" : "z-20"}`} style={{ top: playing || full ? 0 : top }}>
          {/* Top bar: turn, phase, whose turn, controls */}
          <header className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-lg border border-[var(--line)] bg-[var(--panel)] px-3 py-1.5">
            <Link href="/play" className="text-sm text-[var(--muted)] hover:underline">← Play</Link>
            {state ? (
              <>
                <span className="text-sm font-semibold tabular-nums">Turn {state.turn}</span>
                <PhaseStrip
                  phase={state.phase}
                  side={playing && info?.you != null ? (state.activePlayer === info.you ? "mine" : "theirs") : undefined}
                  stops={stops}
                  goldfish={!!info?.goldfish}
                  onToggle={toggleStop}
                  smart={smartPass}
                  onSmart={setSmartPass}
                  skipped={skipped && now - skipped.at < 2500 ? skipped.text : undefined}
                />
                {state.activePlayer !== null && state.players.some((p) => p.id === state.activePlayer) && (
                  <span className="flex min-w-0 items-center gap-1.5 text-sm">
                    <Dot seat={state.activePlayer} /> <span className="truncate">{playing && state.activePlayer === info?.you ? "Your turn" : `${seatName(state.activePlayer)}'s turn`}</span>
                  </span>
                )}
              </>
            ) : (
              <span className="text-sm text-[var(--muted)]">{info?.message ?? "Connecting…"}</span>
            )}
            <div className="ml-auto flex items-center gap-2 text-sm">
              {playing && (
                <label className="flex items-center gap-1 text-xs text-[var(--muted)]" title="Focus mode: opponents' boards fold to one line until they matter (their turn, an attack on you, a target to pick), and the Coach shows only what's left to do">
                  <input type="checkbox" checked={focus} onChange={(e) => setFocus(e.target.checked)} /> Focus
                </label>
              )}
              <label className="flex items-center gap-1 text-xs text-[var(--muted)]" title="Show each card's Secret Lair printing when it has one (the usual art otherwise). Applies on every page.">
                <input type="checkbox" checked={secretLair} onChange={(e) => setSecretLair(e.target.checked)} /> Secret Lair art
              </label>
              {playing && (state?.players.length ?? 0) > 2 && (
                <label className="flex items-center gap-1 text-xs text-[var(--muted)]" title="Every board keeps its spot; the board of the player whose turn it is grows to about 60% of the screen, with bigger cards.">
                  <input type="checkbox" checked={grow} onChange={(e) => setGrow(e.target.checked)} /> Grow turn
                </label>
              )}
              {live && playing && info?.paused && (
                <button onClick={() => void control({ action: "resume" })} className="rounded-md bg-[var(--accent)] px-2.5 py-0.5 text-xs font-semibold text-[var(--on-accent)]" title="The robots are paused (a board wipe). Let them go on.">
                  ▶ Paused: resume
                </button>
              )}
              {live && (
                <label className="flex items-center gap-1 text-xs text-[var(--muted)]" title="When 3 or more creatures leave the battlefield at once (a board wipe), hold the robots so you can see what happened">
                  <input type="checkbox" checked={pauseOnSweep} onChange={(e) => setPauseOnSweep(e.target.checked)} /> Pause on wipes
                </label>
              )}
              {playing && (
                <button onClick={() => setKeysOpen((o) => !o)} className="rounded border border-[var(--line)] px-2 py-0.5 text-xs" title="Keyboard shortcuts (?)">
                  ⌨ Keys
                </button>
              )}
              <button onClick={toggleFull} className="rounded border border-[var(--line)] px-2 py-0.5 text-xs" title="Full screen (F)">
                {full ? "Exit full screen" : "⛶ Full screen"}
              </button>
              {info?.status === "finished" && <span className="font-semibold text-[var(--ok)]">{info.winner ? (playing && info.winner === "You" ? "You won!" : `${shortName(info.winner)} won`) : "Game over (draw)"}</span>}
              {(info?.status === "failed" || info?.status === "stopped") && <span className="text-[var(--bad)]">{info.message ?? info.status}</span>}
              {lost && live && <span className="text-[var(--warn)]">reconnecting…</span>}
              {live && info && playing && (
                <>
                  <label className="flex items-center gap-1 text-xs text-[var(--muted)]" title="How fast the computer players move">
                    Opponents{" "}
                    <select value={info.delayMs} onChange={(e) => void control({ action: "speed", delayMs: Number(e.target.value) })} className="rounded border border-[var(--line)] bg-[var(--panel)] px-1 py-0.5 text-sm text-[var(--ink)]" aria-label="Opponent speed">
                      {SPEEDS.map((s) => <option key={s.ms} value={s.ms}>{s.label}</option>)}
                      {!SPEEDS.some((s) => s.ms === info.delayMs) && <option value={info.delayMs}>{info.delayMs} ms</option>}
                    </select>
                  </label>
                  <button onClick={() => confirm("Concede this game?") && act({ kind: "concede" })} className="text-[var(--muted)] hover:underline">Concede</button>
                  <button onClick={() => confirm("Leave and end this game?") && void control({ action: "stop" })} className="text-[var(--muted)] hover:underline">Leave</button>
                  <SendToClaude table={Number(id)} className="text-sm" />
                </>
              )}
              {live && info && !playing && (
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

          {/* Play mode: what Forge is asking you */}
          {playing ? (
            <div className="space-y-1">
            {live && <LoopBanner state={state} you={info?.you} act={act} />}
            <PromptBar blockRefused={blockRefused?.text} prompt={prompt && { ...prompt, message: tidyLine(prompt.message, fullNames) }} state={state} you={state?.players.find((p) => p.id === info?.you)} seatName={seatName} onField={onField} live={live} act={passAct} onDecline={declineTrigger} mana={mana?.sources} passCheck={passCheck?.text} onPassAnyway={() => passCheck && (setPassCheck(null), act(passCheck.action))} onKeepPlaying={() => setPassCheck(null)} recent={recent[0]} coachPlayer={hints ? play?.coachPlayer : undefined} coachPick={!hints || ask ? undefined : sylvan?.step === "draw" ? (sylvan.draw.draw ? "ok" : "cancel") : sylvan?.step === "pay" && sylvan.advice ? (sylvan.pay ? "ok" : "cancel") : shock ? (shock.advice.close ? undefined : shock.advice.pay ? "ok" : "cancel") : coach?.mill && !coach.millEarly ? (coach.mill.close ? undefined : coach.mill.mill ? "ok" : "cancel") : keepAdvice && !keepAdvice.close ? (keepAdvice.keep ? "ok" : "cancel") : undefined} finished={info?.status === "finished" ? (info.winner ? `${info.winner === "You" ? "You won!" : `${shortName(info.winner)} won.`}` : "Game over (draw).") : undefined} />
          {playing && mana && adviceMap && state && (() => {
            const me = state.players.find((p) => p.id === info?.you);
            if (!me) return null;
            const cards = [
              ...me.hand.map((c) => ({ id: c.id, name: c.name, land: c.land })),
              ...me.command.map((c) => ({ id: c.id, name: c.name, land: c.land, casts: me.commanders?.find((x) => x.name === c.name)?.casts ?? 0 })),
            ];
            return <div className="mt-1.5"><ManaMeter sources={mana.sources} pool={me.manaPool} cards={cards} advice={adviceMap} castable={prompt?.actionable ?? []} /></div>;
          })()}
            {!wide && coachPanel}
            </div>
          ) : (
          /* What just happened, right above the board */
          <div className="flex min-h-[2.75rem] items-center gap-3 rounded-lg border border-[var(--line)] bg-[var(--panel)] px-3 py-1.5">
            <span className="text-[11px] font-semibold uppercase tracking-wide text-[var(--muted)]">Now</span>
            <div className="min-w-0 flex-1">
              {recent.length ? (
                <>
                  <div key={log.length} className="truncate text-sm font-medium animate-[ctfade_0.4s_ease-out]"><LogText line={recent[0]!} /></div>
                  <div className="truncate text-xs text-[var(--muted)]">{recent.slice(1).map((l, i) => <span key={i}>{i > 0 && "  ·  "}<LogText line={l} /></span>)}</div>
                </>
              ) : (
                <span className="text-sm text-[var(--muted)]">{state ? "Mulligans…" : "Forge takes 10–20 seconds to load its cards."}</span>
              )}
            </div>
          </div>
          )}

          {/* Play tester: library tools */}
          {info?.goldfish && <TesterBar live={live} act={act} deckId={info.seats[0]?.deckId} tableId={info.id} />}

          {sweepOn && sweep && (
            <SweepStrip
              sweep={sweep}
              you={playing ? info?.you : undefined}
              seatName={seatName}
              paused={!!info?.paused}
              onContinue={() => void control({ action: "resume" })}
              onLog={() => {
                if (sweep.cause) setHighlight(sweep.cause);
                setLogOpen(true);
                setSide("log");
              }}
              onClose={() => setSweep(null)}
            />
          )}

          {/* Board + log */}
          <div className={`grid min-h-0 gap-2 ${panelHidden ? "lg:grid-cols-[minmax(0,1fr)_32px]" : playing ? "lg:grid-cols-[minmax(0,1fr)_340px] xl:grid-cols-[minmax(0,1fr)_400px]" : "lg:grid-cols-[minmax(0,1fr)_260px]"}`}>
            <div
              className="relative grid min-h-0 gap-2"
              style={
                playing
                  ? ring
                    ? { gridTemplateColumns: ring.cols, gridTemplateRows: ring.rows, transition: "grid-template-columns 0.5s ease, grid-template-rows 0.5s ease" }
                    : { gridTemplateColumns: `repeat(${Math.max(1, n - 1)}, minmax(0, 1fr))`, gridTemplateRows: allFolded ? "auto minmax(0, 1fr) auto" : "minmax(0, 1.6fr) minmax(0, 1fr) auto" }
                  : { gridTemplateColumns: n > 2 ? "repeat(2, minmax(0, 1fr))" : "minmax(0,1fr)", gridTemplateRows: `repeat(${n > 2 ? 2 : Math.max(1, n)}, minmax(0, 1fr))` }
              }
            >
              {[...(state?.players ?? [])].sort((a, b) => (playing ? Number(a.id === info?.you) - Number(b.id === info?.you) : 0)).map((p) => {
                const fx = lifeFx.current.get(p.id);
                const col = ring ? ring.opps.indexOf(p.id) : -1;
                const at = !ring ? undefined : p.id === info?.you ? "you" : "opp";
                const place: React.CSSProperties | undefined =
                  at === undefined
                    ? undefined
                    : at === "you"
                      ? { gridColumn: "1 / -1", gridRow: "2" }
                      : {
                          gridColumn: String(col + 1),
                          gridRow: "1",
                          // A folded board is one line: let it sit at the top of its spot.
                          ...(folded.has(p.id) ? { alignSelf: "start" } : {}),
                        };
                return (
                  <Seat
                    key={p.id}
                    place={place}
                    seatAt={at}
                    big={at === "opp" && state!.activePlayer === p.id}
                    ghosts={liveGhosts.filter((g) => g.owner === p.id)}
                    you={playing && p.id === info?.you}
                    order={turnOrder.indexOf(p.id) + 1 || undefined}
                    span={playing && p.id === info?.you && !ring ? Math.max(1, n - 1) : undefined}
                    p={p}
                    name={playing && p.id === info?.you ? "You" : seatName(p.id)}
                    active={state!.activePlayer === p.id}
                    priority={live && state!.priorityPlayer === p.id}
                    seatName={seatName}
                    pop={
                      fx && fx.at && (now - fx.at < POP_MS || (info?.paused && fx.at === lastLifeAt))
                        ? { delta: fx.delta, cause: fx.cause, key: fx.at }
                        : undefined
                    }
                    history={lifeEvents.current.filter((e) => e.pid === p.id)}
                    folded={folded.has(p.id)}
                    canFold={focus && opened.has(p.id) && state?.activePlayer !== p.id}
                    onFold={(fold) => setOpened((s) => { const x = new Set(s); if (fold) x.delete(p.id); else x.add(p.id); return x; })}
                    onCause={(c) => {
                      setHighlight(c);
                      setLogOpen(true);
                      setSide("log");
                    }}
                  />
                );
              })}
              <AnimatePresence>
                {banner && (
                  <motion.div
                    key={banner.key}
                    initial={{ opacity: 0, scale: 0.85, y: 10 }}
                    animate={{ opacity: 1, scale: 1, y: 0 }}
                    exit={{ opacity: 0, scale: 1.05, transition: { duration: 0.3 } }}
                    transition={{ type: "spring", stiffness: 300, damping: 26 }}
                    className="pointer-events-none absolute left-1/2 top-[38%] z-30 -translate-x-1/2 -translate-y-1/2 rounded-2xl border-2 border-[var(--accent)] bg-[var(--panel)]/95 px-8 py-4 text-center shadow-2xl"
                  >
                    <div className="text-2xl font-bold">{banner.title}</div>
                    {banner.sub && <div className="mt-0.5 text-sm text-[var(--muted)]">{banner.sub}</div>}
                    {banner.order && (
                      <div className="mt-2 flex items-center justify-center gap-1.5 text-sm">
                        {banner.order.map((pid, i) => (
                          <span key={pid} className="flex items-center gap-1.5">
                            {i > 0 && <span className="text-[var(--muted)]">→</span>}
                            <span className="flex h-5 w-5 items-center justify-center rounded-full text-[10px] font-bold text-white" style={{ background: SEAT_COLORS[pid % 4] }}>{i + 1}</span>
                            <span className="font-medium">{nameOf(pid)}</span>
                          </span>
                        ))}
                      </div>
                    )}
                  </motion.div>
                )}
              </AnimatePresence>
              {playing && state && (() => {
                const me = state.players.find((p) => p.id === info?.you);
                return me ? <HandDock cards={me.hand} span={ring ? ringCols : Math.max(1, n - 1)} quiet={focus} /> : null;
              })()}
              {!playing && state && state.stack.length > 0 && (
                <div className="pointer-events-auto absolute left-1/2 top-1/2 z-10 w-[min(420px,90%)] -translate-x-1/2 -translate-y-1/2 rounded-lg border-2 border-[var(--accent)] bg-[var(--panel)] p-2 shadow-2xl">
                  <div className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-[var(--accent)]">On the stack (top first)</div>
                  <ol className="max-h-56 space-y-1.5 overflow-y-auto">
                    {state.stack.map((s, i) => (
                      <li key={`${s.id}-${i}`} className="flex gap-2 text-xs">
                        {s.card && <CardTile card={{ id: s.id ?? -i, name: s.card }} size="sm" fly={s.id !== null && !onField.has(s.id)} />}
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
            {panelHidden ? (
              <aside className="hidden min-h-0 lg:flex">
                <button
                  onClick={() => hidePanel(false)}
                  className="flex w-8 flex-col items-center gap-2 rounded-lg border border-[var(--line)] bg-[var(--panel)] py-3 text-xs font-medium text-[var(--muted)] hover:text-[var(--ink)]"
                  title="Show the Coach and the game log (P)"
                  aria-label="Show the Coach and the game log"
                >
                  <span aria-hidden>«</span>
                  {/* A dot while the Coach has advice for a decision you face, so hiding it doesn't hide that. */}
                  {playing && hints && prompt && <span aria-hidden className="h-2 w-2 animate-pulse rounded-full bg-[var(--coach)]" />}
                  <span className="[writing-mode:vertical-rl]">{playing ? "Coach & log" : "Game log"}</span>
                </button>
              </aside>
            ) : (
            <aside className="hidden min-h-0 flex-col gap-2 lg:flex">
              {!playing && (
                <div className="flex shrink-0 justify-end">
                  <button onClick={() => hidePanel(true)} className="rounded px-2 py-0.5 text-xs text-[var(--muted)] hover:text-[var(--ink)]" title="Hide the game log for more table room (P)">
                    Hide »
                  </button>
                </div>
              )}
              {playing && (
                <div className="flex shrink-0 gap-1 rounded-lg border border-[var(--line)] bg-[var(--panel)] p-1 text-sm" role="tablist" aria-label="Side panel">
                  {(["coach", "log"] as const).map((t) => (
                    <button
                      key={t}
                      role="tab"
                      aria-selected={side === t}
                      onClick={() => setSide(t)}
                      className={`flex-1 rounded-md px-2 py-1 font-medium ${side === t ? (t === "coach" ? "bg-[var(--coach)] text-white" : "bg-[var(--accent)] text-[var(--on-accent)]") : "text-[var(--muted)] hover:text-[var(--ink)]"}`}
                    >
                      {t === "coach" ? "Coach" : `Game log`}
                    </button>
                  ))}
                  <button onClick={() => hidePanel(true)} className="rounded-md px-2 py-1 text-[var(--muted)] hover:text-[var(--ink)]" title="Hide the Coach and the game log for more table room (P)" aria-label="Hide the side panel">
                    »
                  </button>
                </div>
              )}
              {playing && side === "coach" ? (
                <div className="min-h-0 flex-1 space-y-2 overflow-y-auto">{coachPanel}</div>
              ) : (
                <div className="flex min-h-0 flex-1 flex-col rounded-lg border border-[var(--line)] bg-[var(--panel)] p-2">
                  <GameLog log={log} highlight={highlight} onClear={() => setHighlight(null)} />
                </div>
              )}
            </aside>
            )}
          </div>

          {/* On smaller screens the log floats: a button in the corner opens it over the table. */}
          <div className="lg:hidden">
            <button onClick={() => setLogOpen(!logOpen)} className="fixed bottom-4 right-4 z-30 rounded-full bg-[var(--accent)] px-4 py-2 text-sm font-medium text-[var(--on-accent)] shadow-lg">
              {logOpen ? "Close log" : "Game log"}
            </button>
            {logOpen && (
              <div className="fixed bottom-16 right-4 z-30 flex h-[60vh] w-[min(360px,calc(100vw-2rem))] flex-col rounded-lg border border-[var(--line)] bg-[var(--panel)] p-2 shadow-2xl">
                <GameLog log={log} highlight={highlight} onClear={() => setHighlight(null)} />
              </div>
            )}
          </div>
        </div>
        {ask && <AskDialog ask={ask} act={act} coach={hints ? (coach ?? {}) : undefined} />}
        {keysOpen && <KeysHelp onClose={() => setKeysOpen(false)} />}
        {pile && !ask && <PileDialog pile={pile} live={live} onClose={() => setPile(null)} onTutor={(cid) => (act({ kind: "tutor", id: cid }), setPile(null))} />}
        <NoticeStack notices={notices} now={now} names={noticeNames} cards={noticeCards} />
        <style>{`@keyframes ctfade { from { opacity: 0; transform: translateY(-4px) } to { opacity: 1; transform: none } }
@keyframes ctglow { 0% { box-shadow: 0 0 0 3px #facc15, 0 0 14px #facc15 } 100% { box-shadow: 0 0 0 0 transparent } }
@keyframes ctpop { 0% { opacity: 0; transform: translate(-50%, -50%) scale(0.4) } 50% { opacity: 1; transform: translate(-50%, -50%) scale(1.2) } 100% { opacity: 1; transform: translate(-50%, -50%) scale(1) } }
@keyframes ctflash { 0%, 100% { box-shadow: none } 20% { box-shadow: 0 0 0 3px var(--flash), 0 0 24px var(--flash) } }
@keyframes ctbump { 0% { transform: scale(0.5) } 50% { transform: scale(1.45) } 100% { transform: scale(1) } }
@keyframes ctcount { 0%, 60% { box-shadow: 0 0 0 3px var(--cc), 0 0 18px var(--cc) } 100% { box-shadow: 0 0 0 0 transparent } }
@keyframes ctrise { 0% { opacity: 0; transform: translate(-50%, 6px) scale(0.7) } 15% { opacity: 1; transform: translate(-50%, 0) scale(1.1) } 75% { opacity: 1; transform: translate(-50%, -14px) scale(1) } 100% { opacity: 0; transform: translate(-50%, -22px) } }`}</style>
      </CounterCtx.Provider>
      </FreshCtx.Provider>
      </LayoutGroup>
      </NamesCtx.Provider>
      </PlayCtx.Provider>
    </CardPreviewProvider>
  );
}

/** True on screens wide enough for the side column (Tailwind's lg). */
function useWide(): boolean {
  const [wide, setWide] = useState(false);
  useEffect(() => {
    const q = window.matchMedia("(min-width: 1024px)");
    const on = () => setWide(q.matches);
    on();
    q.addEventListener("change", on);
    return () => q.removeEventListener("change", on);
  }, []);
  return wide;
}

/** A prompt asking you to choose targets for a spell or ability (Forge: "Select targets…", "target permanent…"). */
function isTargeting(prompt: TablePrompt | null | undefined): boolean {
  return !!prompt && (prompt.targets.length > 0 || prompt.selectable.length > 0 || prompt.players.length > 0) && /target/i.test(prompt.message) && !/to (attack|block)/i.test(prompt.message);
}

/** Does this ability hurt what it targets (exile, destroy, damage, bounce, tap, shrink, steal)? Else it helps. */
function harmful(text: string): boolean {
  if (/\+1\/\+1 counter|untap target|gains? (hexproof|indestructible|protection)|target creature (you control )?gets \+/i.test(text)) return false;
  return /exile|destroy|damage|return[^.]*to (its|their) owner|tap target|gets -|-\d\/-\d|counter target|sacrifice|gain control|mill|discard|loses? \d+ life|rad counter/i.test(text);
}

/** Counters on players, how they look, and what they do. */
const PLAYER_COUNTERS: Array<{ key: RegExp; icon: string; label: string; color?: string; help: string }> = [
  { key: /^rad/i, icon: "☢", label: "rad", color: "var(--warn)", help: "At the start of their precombat main phase they mill that many cards, then lose 1 life and remove one rad counter for each nonland card milled." },
  { key: /^energy/i, icon: "⚡", label: "energy", help: "Paid by cards that spend energy ({E})." },
  { key: /^experience/i, icon: "★", label: "experience", help: "Counted by the cards that care about experience." },
  { key: /^ticket/i, icon: "🎟", label: "ticket", help: "Spent on cards that cost tickets." },
];

/** Rad counters on a player. */
function radCount(p: { counters?: Record<string, number> }): number {
  return Object.entries(p.counters ?? {}).find(([k]) => /^rad/i.test(k))?.[1] ?? 0;
}

function Dot({ seat }: { seat: number }) {
  return <span aria-hidden className="inline-block h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: SEAT_COLORS[seat % 4] }} />;
}

/**
 * The turn's steps. While you play, the steps Forge stops at for you are underlined (for whoever's turn it is); click a
 * step to add or remove a stop. The rest pass on their own, and smart passing also skips a stop when you have nothing to do.
 */
function PhaseStrip({ phase, side, stops, goldfish, onToggle, smart, onSmart, skipped }: { phase: string | null; side?: "mine" | "theirs"; stops?: Stops; goldfish?: boolean; onToggle?: (side: "mine" | "theirs", type: string) => void; smart?: boolean; onSmart?: (on: boolean) => void; skipped?: string }) {
  const idx = phase ? PHASES.findIndex((p) => p.key.test(phase)) : -1;
  // The goldfish's turns never stop, so their stops can't be changed there.
  const editable = side && stops && onToggle && !(goldfish && side === "theirs");
  const on = side && stops ? stops[side] : [];
  return (
    <div className="hidden items-center gap-2 md:flex">
      <ol className="flex items-center gap-0.5 text-[11px]" title={phase ?? undefined} aria-label="Turn steps">
        {PHASES.map((p, i) => {
          const stop = !!p.type && on.includes(p.type);
          const cls = `rounded px-1.5 py-0.5 ${i === idx ? "bg-[var(--accent)] font-medium text-[var(--on-accent)]" : stop ? "font-medium text-[var(--ink)]" : "text-[var(--muted)]"}`;
          const mark = stop ? { boxShadow: `inset 0 -2px 0 ${i === idx ? "var(--on-accent)" : "var(--accent)"}` } : undefined;
          return (
            <li key={p.label}>
              {editable && p.type ? (
                <button
                  onClick={() => onToggle!(side!, p.type!)}
                  className={`${cls} hover:outline hover:outline-1 hover:outline-[var(--line)]`}
                  style={mark}
                  aria-pressed={stop}
                  title={`${side === "mine" ? "Your" : "Their"} turn, ${p.label}: ${stop ? "Forge stops here for you. Click to pass through it." : "passes on its own. Click to stop here."}`}
                >
                  {p.label}
                </button>
              ) : (
                <span className={cls} style={mark}>{p.label}</span>
              )}
            </li>
          );
        })}
      </ol>
      {side && onSmart && (
        <label className="flex items-center gap-1 whitespace-nowrap text-[11px] text-[var(--muted)]" title="At a standard stop where you can't do anything, pass for you. Your first main phase, your own spells and stops you added always stop.">
          <input type="checkbox" checked={!!smart} onChange={(e) => onSmart(e.target.checked)} /> Smart pass
        </label>
      )}
      {skipped && <span className="whitespace-nowrap text-[11px] text-[var(--muted)]" role="status">{skipped}</span>}
    </div>
  );
}

type Player = TableState["players"][number];

function Seat({
  you = false,
  order,
  span,
  p,
  name,
  active,
  priority,
  seatName,
  pop,
  history,
  onCause,
  folded = false,
  canFold = false,
  onFold,
  place,
  seatAt,
  big = false,
  ghosts = [],
}: {
  place?: React.CSSProperties;
  /** Where this seat sits at the table (table view), so it slides when the table turns. */
  seatAt?: "you" | "opp";
  big?: boolean;
  ghosts?: Ghost[];
  folded?: boolean;
  canFold?: boolean;
  onFold?: (fold: boolean) => void;
  you?: boolean;
  order?: number;
  span?: number;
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
  const play = useContext(PlayCtx);
  const pickPlayer = !!play && (play.prompt?.players.includes(p.id) ?? false);
  const [showLife, setShowLife] = useState(false);
  const lifeDelta = pop?.delta ?? 0;
  const [pile, setPile] = useState<"graveyard" | "exile" | null>(null);
  // Delirium decks: keep your graveyard open, since what's in it decides what you can do.
  const autoOpened = useRef(false);
  useEffect(() => {
    if (you && play?.delirium && !autoOpened.current) {
      autoOpened.current = true;
      setPile("graveyard");
    }
  }, [you, play?.delirium]);
  useEffect(() => {
    if (!you) return;
    const on = (e: Event) => {
      const kind = (e as CustomEvent<"graveyard" | "exile">).detail;
      setPile((x) => (x === kind ? null : kind));
    };
    window.addEventListener("ct-pile", on);
    return () => window.removeEventListener("ct-pile", on);
  }, [you]);
  const gyTypes = p.graveyardTypes ?? [];
  const [pileCards, setPileCards] = useState(false);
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
    <motion.section
      transition={{ layout: { duration: 0.5, ease: [0.4, 0, 0.2, 1] } }}
      className="relative flex min-h-0 flex-col overflow-hidden rounded-lg border bg-[var(--panel)]"
      style={{
        ...(span ? { gridColumn: `span ${span} / span ${span}` } : {}),
        ...place,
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
        {order !== undefined && (
          <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[10px] font-bold text-white" style={{ background: color }} title={`Turn order: ${order}${["st", "nd", "rd"][order - 1] ?? "th"}`}>
            {order}
          </span>
        )}
        {play && (!you || pickPlayer) ? (
          <button
            onClick={() => play.act({ kind: "player", id: p.id })}
            title="Click to choose this player (to attack or target them)"
            className={`min-w-0 truncate rounded px-1 text-sm font-semibold hover:bg-[var(--accent-soft)] ${play.coachPlayer === p.id ? "ct-coach-glow" : pickPlayer ? "ring-2 ring-[var(--accent)] animate-pulse" : ""}`}
            style={play.coachPlayer === p.id ? { animation: "ctcoach 1.6s ease-in-out infinite" } : undefined}
          >
            {you ? "You" : name}
          </button>
        ) : play?.coachPlayer === p.id ? (
          <span className="ct-coach-glow min-w-0 truncate rounded px-1 text-sm font-semibold" style={{ animation: "ctcoach 1.6s ease-in-out infinite" }} title="The coach says: attack this player">
            {name}
          </span>
        ) : (
          <span className="min-w-0 truncate text-sm font-semibold">{you ? "You · your battlefield" : name}</span>
        )}
        {active && <span className="shrink-0 rounded bg-[var(--accent)] px-1.5 text-[10px] font-semibold uppercase tracking-wide text-[var(--on-accent)]">{you ? "Your turn" : "Their turn"}</span>}
        {priority && !you && <span className="shrink-0 animate-pulse text-[11px] text-[var(--muted)]">thinking…</span>}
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
          {Object.entries(p.counters ?? {}).map(([k, v]) => {
            const c = PLAYER_COUNTERS.find((x) => x.key.test(k)) ?? { icon: "●", label: k.toLowerCase(), help: "", color: undefined };
            return (
              <span key={k} className="rounded px-1 text-xs font-semibold tabular-nums" style={{ background: "var(--accent-soft)", color: c.color }} title={`${v} ${c.label} counter${v === 1 ? "" : "s"}. ${c.help}`}>
                {c.icon}{v}
              </span>
            );
          })}
        </span>
      </div>
      <div className="flex flex-wrap gap-x-2.5 px-2.5 pt-0.5 text-[11px] text-[var(--muted)]">
        <span>Library {p.library}</span>
        {play && !you ? (
          <span>Hand {p.handCount ?? p.hand.length}</span>
        ) : you ? null : (
          <button className="hover:underline" onClick={() => setShowHand(!showHand)}>Hand {p.hand.length} {showHand ? "▾" : "▸"}</button>
        )}
        <button
          className="rounded border border-[var(--line)] px-1.5 hover:border-[var(--ink)] hover:text-[var(--ink)]"
          onClick={() => setPile(pile === "graveyard" ? null : "graveyard")}
          aria-expanded={pile === "graveyard"}
          title="Show the cards in this graveyard"
        >
          Graveyard {p.graveyard.length} {pile === "graveyard" ? "▾" : "▸"}
        </button>
        {you && play?.delirium && <DeliriumMeter types={gyTypes} />}
        <button
          className="rounded border border-[var(--line)] px-1.5 hover:border-[var(--ink)] hover:text-[var(--ink)]"
          onClick={() => setPile(pile === "exile" ? null : "exile")}
          aria-expanded={pile === "exile"}
          title="Show the exiled cards"
        >
          Exile {p.exile.length} {pile === "exile" ? "▾" : "▸"}
        </button>
        {p.commanders.map((c) => c.casts > 0 && <span key={c.name} title="Commander tax: {2} per previous cast">{c.name.split(",")[0]} cast {c.casts}×</span>)}
        {p.commanderDamage.map((d) => (
          <span
            key={d.from + d.fromPlayer}
            className={`flex items-center gap-1 ${d.amount >= 14 ? "font-bold text-[var(--bad)]" : ""}`}
            title={`Combat damage taken from the commander ${d.from} (${seatName(d.fromPlayer)}). 21 from one commander loses the game, whatever your life total.`}
          >
            <Dot seat={d.fromPlayer} /> {d.from.split(",")[0]}: {d.amount}/21 commander damage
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

      {folded ? (
        <FoldedBoard p={p} ghosts={ghosts} onOpen={() => onFold?.(false)} />
      ) : (
      <>
      {canFold && !folded && (
        <button onClick={() => onFold?.(true)} className="absolute right-12 top-1 z-10 rounded bg-[var(--panel)] px-1 text-[11px] text-[var(--muted)] hover:underline" title="Fold this board to one line">fold ▴</button>
      )}
      {/* Zones: each is one row that scrolls sideways when crowded, so the seat keeps its size */}
      <SideCtx.Provider value={{ you }}>
      <div className="flex min-h-0 flex-1 flex-col space-y-1 overflow-y-auto px-2.5 py-1">
        {(showHand || pile) && (
          <div className="rounded bg-[var(--bg)] p-1.5">
            {showHand && <Zone label={`Hand (${p.hand.length})`}><CardRow cards={p.hand} size="sm" empty="Empty" /></Zone>}
            {pile && (
              <Zone
                label={
                  <span className="flex items-baseline gap-2">
                    {pile === "graveyard" ? `Graveyard (newest first)${gyTypes.length ? ` · types: ${gyTypes.join(", ")}` : ""}` : "Exile"}
                    {p[pile].length > 0 && (
                      <button onClick={() => setPileCards(!pileCards)} className="font-normal normal-case text-[var(--accent)] hover:underline">{pileCards ? "Names only" : "Show cards"}</button>
                    )}
                  </span>
                }
              >
                {pileCards ? (
                  <CardRow cards={[...p[pile]].reverse()} size="sm" empty="Empty" />
                ) : (
                  // One compact line, so an open graveyard doesn't push your battlefield out of view.
                  <div className="flex flex-wrap gap-1">
                    {[...[...p[pile]].reverse().reduce((m, c) => m.set(c.name, [...(m.get(c.name) ?? []), c]), new Map<string, TableCard[]>())].map(([nm, cs]) => (
                      <LandChip key={nm} name={nm} total={cs.length} tapped={0} ids={cs.map((c) => c.id)} />
                    ))}
                    {!p[pile].length && <span className="text-xs text-[var(--muted)]">Empty</span>}
                  </div>
                )}
              </Zone>
            )}
          </div>
        )}
        <div className="flex flex-wrap gap-x-4">
          {p.command.length > 0 && (
            <Zone label="Command"><CardRow cards={p.command} attached={attached} /></Zone>
          )}
          {you && p.graveyard.some((c) => play?.marks.get(c.id) === "play" && !c.land) && (
            <Zone label="Castable from graveyard (retrace: discard a land)"><CardRow cards={p.graveyard.filter((c) => play?.marks.get(c.id) === "play" && !c.land)} /></Zone>
          )}
          {you && play && p.exile.some((c) => play.marks.get(c.id) === "play") && (
            <Zone label="Playable from exile (only for a while: Rocco, impulse draw…)"><CardRow cards={p.exile.filter((c) => play.marks.get(c.id) === "play")} /></Zone>
          )}
          {you && p.libraryTop && (
            <Zone label={play?.marks.get(p.libraryTop.id) === "play" ? "Top of library: playable" : "Top of library"}><CardRow cards={[p.libraryTop]} /></Zone>
          )}
          <div className="min-w-0 max-w-full">
            <Zone label={`Creatures ${creatures.length}`}><CardRow cards={creatures} attached={attached} empty="—" size={big ? "lg" : "md"} ghosts={ghosts.filter((g) => g.row === "creatures")} stack /></Zone>
          </div>
          {(others.length > 0 || ghosts.some((g) => g.row === "others")) && <div className="min-w-0 max-w-full"><Zone label={`Other permanents ${others.length}`}><CardRow cards={others} attached={attached} size={big ? "lg" : "md"} ghosts={ghosts.filter((g) => g.row === "others")} stack /></Zone></div>}
        </div>

        {/* Lands at the bottom of the board, one chip per land name: ✓ untapped, ✗ tapped. */}
        <div className="mt-auto pt-1">
        <Zone label={`Lands ${lands.length} · ${lands.filter((l) => !l.tapped).length} ✓`}>
          <div className="flex flex-wrap gap-1 pt-0.5">
            {landGroups.map(([nm, cs]) => (
              <LandChip key={nm} name={nm} total={cs.length} tapped={cs.filter((c) => c.tapped).length} ids={cs.map((c) => c.id)} status />
            ))}
            {!lands.length && <span className="text-xs text-[var(--muted)]">—</span>}
          </div>
        </Zone>
        </div>
      </div>
      </SideCtx.Provider>
      </>
      )}
    </motion.section>
  );
}

/** An opponent's board on one line (focus mode): what can hurt you, at a glance. Click to open it. */
function FoldedBoard({ p, onOpen, ghosts = [] }: { p: Player; onOpen: () => void; ghosts?: Ghost[] }) {
  const top = p.battlefield.filter((c) => c.attachedTo === undefined);
  const creatures = top.filter((c) => c.creature);
  const power = creatures.reduce((n, c) => n + Math.max(0, c.power ?? 0), 0);
  const lands = top.filter((c) => c.land && !c.creature);
  const others = top.filter((c) => !c.creature && !c.land);
  const biggest = [...creatures].sort((a, b) => (b.power ?? 0) - (a.power ?? 0)).slice(0, 2);
  const cmd = creatures.find((c) => c.commander);
  const names = [...new Set([...(cmd ? [cmd] : []), ...biggest].map((c) => `${c.name.split(",")[0]} ${c.power}/${c.toughness}`))];
  return (
    <button onClick={onOpen} className="flex w-full flex-wrap items-baseline gap-x-3 px-2.5 py-1 text-left text-xs hover:bg-[var(--accent-soft)]" title="Show this board">
      <span><b className="tabular-nums">{creatures.length}</b> creature{creatures.length === 1 ? "" : "s"}{creatures.length ? <> · power <b className="tabular-nums">{power}</b></> : null}</span>
      {names.length > 0 && <span className="min-w-0 truncate text-[var(--muted)]">{names.join(", ")}</span>}
      <span className="text-[var(--muted)]">{lands.length} land{lands.length === 1 ? "" : "s"} ({lands.filter((l) => !l.tapped).length} untapped){others.length ? ` · ${others.length} other` : ""}</span>
      {ghosts.length > 0 && (
        <span className="font-semibold text-[var(--bad)]" title={ghosts.map((g) => `${g.card.name}: ${g.label}`).join("\n")}>
          ☠ {ghosts.length} just left: {ghosts.slice(0, 3).map((g) => g.card.name.split(",")[0]).join(", ")}{ghosts.length > 3 ? "…" : ""}
        </span>
      )}
      <span className="ml-auto text-[var(--accent)]">Show board ▾</span>
    </button>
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

function CardRow({ cards, size = "md", empty, attached, ghosts = [], stack = false }: { cards: TableCard[]; size?: "sm" | "md" | "lg"; empty?: string; attached?: Map<number, TableCard[]>; ghosts?: Ghost[]; stack?: boolean }) {
  const play = useContext(PlayCtx);
  if (!cards.length && !ghosts.length) return empty ? <span className="text-xs text-[var(--muted)]">{empty}</span> : null;
  // Ghosts go back where they stood, so the gap they leave is easy to spot.
  const byId = new Map(cards.map((c) => [c.id, c]));
  const items: Array<{ c: TableCard; ids: number[]; g?: undefined } | { g: Ghost; c?: undefined; ids?: undefined }> = (stack ? groupTokens(cards, attached) : cards.map((c) => ({ c, ids: [c.id] }))).map((x) => {
    // A group shows (and a click uses) the token Forge wants picked or can use now, else the first one.
    const pick = x.ids.find((i) => play?.marks.get(i) === "pick") ?? x.ids.find((i) => play?.marks.get(i) === "chosen") ?? x.ids.find((i) => play?.marks.get(i) === "play");
    return { c: pick !== undefined ? byId.get(pick)! : x.c, ids: x.ids };
  });
  for (const g of [...ghosts].sort((a, b) => a.index - b.index)) items.splice(Math.min(g.index, items.length), 0, { g });
  return (
    <div className="flex items-end gap-1.5 overflow-x-auto pb-1.5 pt-4">
      <AnimatePresence initial={false}>
        {items.map(({ c, g, ids }) =>
          g ? (
            <GhostTile key={`g-${g.key}`} ghost={g} size={size} />
          ) : (
            <div key={ids.length > 1 ? `grp-${ids[0]}` : c.id} className="flex shrink-0 flex-col items-center">
              {ids.length > 1 ? (
                <div className="relative">
                  <CardTile card={c} size={size} fly={false} />
                  <span
                    className="pointer-events-none absolute bottom-0.5 left-0.5 z-[2] rounded-full bg-[var(--ink)] px-1.5 text-[12px] font-bold tabular-nums text-[var(--bg)] shadow"
                    title={`${ids.length} identical ${c.name} tokens. A click uses one of them.`}
                  >
                    ×{ids.length}
                  </span>
                </div>
              ) : (
                <CardTile card={c} size={size} />
              )}
              <CombatLabel card={c} />
              {/* Equipment and auras on it: real cards, so you can click them (e.g. Equip again to move a Lightning Greaves). */}
              {!!attached?.get(c.id)?.length && (
                <div className="mt-1 flex gap-1" aria-label={`Attached to ${c.name}`}>
                  {attached.get(c.id)!.map((a) => (
                    <div key={a.id} className="flex flex-col items-center" title={`${a.name} (attached to ${c.name}): click to use it. Equipment can only be moved, with Equip, onto another creature you control: Magic has no way to just take it off, so with no other creature it stays here.`}>
                      <CardTile card={a} size="sm" />
                    </div>
                  ))}
                </div>
              )}
            </div>
          ),
        )}
      </AnimatePresence>
    </div>
  );
}

const GHOST_ICON: Record<Ghost["label"], string> = { Died: "☠", Destroyed: "✕", Exiled: "✦", Bounced: "↩", "To command zone": "⌂", "To library": "↧", Gone: "✕" };

/** A card that just left: faded and outlined in red where it stood, saying where it went. */
function GhostTile({ ghost, size }: { ghost: Ghost; size: "sm" | "md" | "lg" }) {
  const preview = useCardPreview();
  const w = size === "sm" ? 40 : size === "lg" ? 76 : 54;
  const h = Math.round(w * 1.395);
  const img = preview?.images.get(ghost.card.name)?.[0];
  return (
    <motion.div
      initial={{ opacity: 1, scale: 1 }}
      animate={{ opacity: 0.85 }}
      exit={{ opacity: 0, scale: 0.6, transition: { duration: 0.6 } }}
      className="relative flex shrink-0 flex-col items-center"
      title={`${ghost.card.name}: ${ghost.label.toLowerCase()}`}
      aria-label={`${ghost.card.name} ${ghost.label}`}
    >
      <div className="relative overflow-hidden rounded-[4px] border-2 border-[var(--bad)]" style={{ width: w, height: h }}>
        <CardImg
          src={img}
          name={ghost.card.name}
          token={ghost.card.token}
          width={w}
          height={h}
          className="h-full w-full object-cover"
          style={{ filter: "grayscale(1) brightness(0.55)" }}
          fallback={ghost.card.token ? <TokenArt card={ghost.card} w={w} /> : <div className="h-full w-full bg-[var(--bg)] p-0.5 text-[8px] text-[var(--muted)]">{ghost.card.name}</div>}
        />
        <span className="absolute inset-0 flex items-center justify-center text-2xl text-white drop-shadow">{GHOST_ICON[ghost.label]}</span>
      </div>
      <span className="mt-0.5 rounded bg-[var(--bad)] px-1 text-[10px] font-semibold text-white">{ghost.label}</span>
    </motion.div>
  );
}

/** "Damnation: 7 creatures died" with who lost what, until the turn ends; holds the robots if you asked. */
function SweepStrip({ sweep, you, seatName, paused, onContinue, onLog, onClose }: { sweep: Sweep; you?: number; seatName: (id: number) => string; paused: boolean; onContinue: () => void; onLog: () => void; onClose: () => void }) {
  const dead = sweep.items.filter((x) => x.card.creature);
  const labels = new Set(dead.map((x) => x.label));
  const verb = labels.size === 1 ? ({ Died: "died", Exiled: "were exiled", Bounced: "were bounced", "To library": "went to the library" } as Record<string, string>)[[...labels][0] ?? ""] ?? "left the battlefield" : "left the battlefield";
  const owners = [...new Set(sweep.items.map((x) => x.owner))].sort((a, b) => Number(b === you) - Number(a === you));
  const others = sweep.items.length - dead.length;
  return (
    <div role="status" className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border-2 border-[var(--bad)] bg-[var(--panel)] px-3 py-2 text-sm">
      <span className="font-bold text-[var(--bad)]">
        ☠ {dead.length} creatures {verb}{others ? ` (and ${others} other permanent${others === 1 ? "" : "s"})` : ""}
      </span>
      {sweep.cause && (
        <button onClick={onLog} className="min-w-0 truncate text-left text-[var(--muted)] hover:underline" title="Show it in the game log">
          after: {sweep.cause}
        </button>
      )}
      <span className="flex basis-full flex-wrap gap-x-4 gap-y-0.5 text-xs">
        {owners.map((o) => {
          const mine = sweep.items.filter((x) => x.owner === o);
          return (
            <span key={o} className="flex items-center gap-1">
              <Dot seat={o} /> <b>{o === you ? "Yours" : seatName(o)}:</b> {mine.map((x) => x.card.name.split(",")[0]).join(", ")}
            </span>
          );
        })}
      </span>
      <span className="ml-auto flex items-center gap-2">
        {paused && (
          <button onClick={onContinue} className="rounded-md bg-[var(--accent)] px-3 py-1 font-semibold text-[var(--on-accent)]">
            ▶ Continue
          </button>
        )}
        <button onClick={onClose} className="text-[var(--muted)] hover:underline" aria-label="Dismiss">Dismiss</button>
      </span>
    </div>
  );
}

/** One card: its image when known (tokens get a text tile), sideways when tapped, with P/T and counters. */
/** "⚔ Kaalia" under an attacker, "🛡 Goblin Token" under a blocker. */
function CombatLabel({ card }: { card: TableCard }) {
  const names = useContext(NamesCtx);
  const side = useContext(SideCtx);
  const text = card.blocking?.length
    ? `🛡 ${card.blocking.map((id) => names.card.get(id) ?? "?").join(", ")}`
    : card.attacking && card.attackingPlayer !== undefined
      ? `⚔ ${names.player(card.attackingPlayer)}`
      : null;
  if (!text) return null;
  return (
    <motion.span
      initial={{ opacity: 0, y: -4 }}
      animate={{ opacity: 1, y: 0 }}
      // Opponents' attackers slide down toward you; keep the label clear of the card.
      style={{ marginTop: side.you ? 4 : 16 }}
      className={`max-w-[90px] truncate rounded px-1 text-[10px] font-semibold ${card.blocking?.length ? "bg-sky-600 text-white" : "bg-[var(--bad)] text-white"}`}
      title={text}
    >
      {text}
    </motion.span>
  );
}

/**
 * Reports the page's own trouble to the game's log: moments it froze (a timer that should tick every
 * 250 ms ran late, which works in every browser) and script errors. Sent in batches every few seconds.
 */
/** Your exiled cards Forge says you can play right now (Rocco, Street Chef; Light Up the Stage; Prosper). */
function playableExile(me: { exile: TableCard[] }, prompt: { actionable: number[] }): TableCard[] {
  return me.exile.filter((c) => prompt.actionable.includes(c.id));
}

function usePageLog(id: string, on: boolean) {
  const queueRef = useRef<Array<{ kind: string; ms?: number; message?: string; at: number }>>([]);
  useEffect(() => {
    if (!on) return;
    const queue = queueRef.current;
    let last = performance.now();
    const tick = setInterval(() => {
      const now = performance.now();
      const late = now - last - 250;
      // Hidden tabs are slowed down by the browser on purpose: that's not a freeze.
      if (late > 400 && document.visibilityState === "visible") queue.push({ kind: "freeze", ms: late, at: Date.now() });
      last = now;
    }, 250);
    // A hand card drawn fully transparent (seen once with Field of the Dead; cause unknown): make it visible again
    // and record what its tile looked like, so the game's log shows when and why.
    const seen = new Map<string, number>();
    const watch = setInterval(() => {
      if (document.visibilityState !== "visible") return;
      for (const el of Array.from(document.querySelectorAll<HTMLElement>("[data-hand] [data-card-id]"))) {
        const cs = getComputedStyle(el);
        const key = el.dataset.cardId ?? "";
        if (el.dataset.heal || (Number(cs.opacity) >= 0.2 && cs.visibility !== "hidden")) { seen.delete(key); continue; }
        const n = (seen.get(key) ?? 0) + 1;
        seen.set(key, n);
        if (n < 2) continue; // still fading in or out: give the animation a moment
        const img = el.querySelector("img");
        queue.push({ kind: "hidden-card", message: `#${key} ${img?.alt ?? el.title ?? "?"} opacity=${cs.opacity} visibility=${cs.visibility} transform=${cs.transform} img=${img ? `${img.complete ? "loaded" : "loading"} ${img.naturalWidth}px` : "none"}`, at: Date.now() });
        // A marker React leaves alone; a rule in globals.css shows marked cards, whatever the animation wrote inline.
        el.dataset.heal = "1";
        seen.delete(key);
      }
    }, 2000);
    const onError = (e: ErrorEvent) => queue.push({ kind: "error", message: e.message, at: Date.now() });
    const onRejection = (e: PromiseRejectionEvent) => queue.push({ kind: "error", message: String(e.reason?.message ?? e.reason), at: Date.now() });
    window.addEventListener("error", onError);
    window.addEventListener("unhandledrejection", onRejection);
    const send = () => {
      if (!queue.length) return;
      const now = Date.now();
      const events = queue.splice(0).map(({ at, ...e }) => ({ ...e, ago: now - at }));
      fetch(`/api/table/${id}/pagelog`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ events }), keepalive: true }).catch(() => {});
    };
    const flush = setInterval(send, 5000);
    return () => {
      clearInterval(tick);
      clearInterval(watch);
      clearInterval(flush);
      send();
      window.removeEventListener("error", onError);
      window.removeEventListener("unhandledrejection", onRejection);
    };
  }, [id, on]);
  // What the Coach showed, so a game's log says what it advised as well as what you clicked.
  return useCallback((message: string) => {
    if (on) queueRef.current.push({ kind: "coach", message, at: Date.now() });
  }, [on]);
}

function CardTile({ card, size = "md", fly = true }: { card: TableCard; size?: "sm" | "md" | "lg" | "xl"; fly?: boolean }) {
  const side = useContext(SideCtx);
  const preview = useCardPreview();
  const fresh = useContext(FreshCtx).has(card.id);
  const cfx = useContext(CounterCtx).get(card.id);
  const play = useContext(PlayCtx);
  const mark = play?.marks.get(card.id);
  const step = play?.coach?.get(card.id);
  const names = useContext(NamesCtx);
  const note = play?.hand?.get(card.id);
  const w = size === "sm" ? 40 : size === "lg" ? 76 : size === "xl" ? 92 : 54;
  const h = Math.round(w * 1.395);
  const img = preview?.images.get(card.name)?.[0];
  const box = card.tapped ? { width: h, height: w } : { width: w, height: h };
  const hover = img && preview
    ? { onMouseEnter: (e: React.MouseEvent) => preview.show(card.name, e.clientX, e.clientY, e.currentTarget as Element), onMouseMove: (e: React.MouseEvent) => preview.move(e.clientX, e.clientY), onMouseLeave: preview.hide }
    : {};
  return (
    <motion.div
      // The same card keeps one identity everywhere, so it glides from hand to stack to battlefield.
      layoutId={fly && card.id > 0 ? `card-${card.id}` : undefined}
      layout={fly && card.id > 0 ? "position" : undefined}
      initial={{ opacity: 0, scale: 0.6 }}
      animate={{ opacity: 1, scale: 1, y: card.attacking ? (side.you ? -12 : 12) : card.blocking?.length ? (side.you ? -6 : 6) : 0 }}
      exit={{ opacity: 0, scale: 0.4, transition: { duration: 0.25 } }}
      whileTap={play && card.id > 0 ? { scale: 0.93, transition: { duration: 0.05 } } : undefined}
      transition={SPRING}
      className={`relative shrink-0 ${play ? "cursor-pointer" : ""}`}
      style={box}
      data-card-id={card.id}
      title={img ? undefined : card.name}
      {...hover}
      onClick={play && card.id > 0 ? () => play.act({ kind: "card", id: card.id }) : undefined}
    >
      <div
        className={`absolute left-1/2 top-1/2 overflow-hidden rounded-[4px] border transition-transform duration-500 ease-out ${
          mark === "chosen" ? "ring-4 ring-yellow-400" : mark === "pick" ? "ring-[3px] ring-[var(--accent)] animate-pulse" : mark === "play" ? "ring-[3px] ring-[var(--ok)]" : card.attacking ? "ring-2 ring-[var(--bad)]" : ""
        }`}
        style={{
          width: w,
          height: h,
          transform: `translate(-50%, -50%) rotate(${card.tapped ? 90 : 0}deg)`,
          borderColor: card.commander ? "#d4a017" : "var(--line)",
          animation: cfx ? `ctcount ${COUNTER_MS}ms ease-out` : fresh ? `ctglow ${FRESH_MS}ms ease-out` : undefined,
          ["--cc" as string]: cfx ? (cfx.up ? "var(--ok)" : "var(--bad)") : undefined,
          filter: note?.dim ? "grayscale(0.7) brightness(0.8)" : undefined,
          opacity: note?.dim ? 0.55 : undefined,
        }}
      >
        <CardImg
          src={img}
          name={card.name}
          token={card.token}
          width={w}
          height={h}
          className="h-full w-full object-cover"
          fallback={
            card.token ? (
              <TokenArt card={card} w={w} />
            ) : (
              <div className="flex h-full w-full flex-col justify-between bg-[var(--bg)] p-0.5 text-[8px] leading-tight">
                <span className="font-medium">{card.name}</span>
              </div>
            )
          }
        />
      </div>
      {step !== undefined && (
        <>
          {/* The coach's pick: a pulsing blue outline and its step number. */}
          <span aria-hidden className="ct-coach-glow pointer-events-none absolute -inset-[3px] z-[1] rounded-[6px]" style={{ animation: "ctcoach 1.6s ease-in-out infinite" }} />
          <span className="absolute -right-2 -top-2 z-[2] flex h-5 w-5 items-center justify-center rounded-full bg-[var(--coach)] text-[11px] font-bold text-white shadow" title={`Coach: play this ${step === 1 ? "first" : `${step}${step === 2 ? "nd" : step === 3 ? "rd" : "th"}`}`}>
            {step}
          </span>
        </>
      )}
      {note?.dim && (
        <span className="pointer-events-none absolute inset-x-0 top-1/2 z-[1] mx-0.5 -translate-y-1/2 truncate rounded bg-black/75 px-1 py-0.5 text-center text-[10px] font-semibold text-white" title={note.dimWhy ?? note.dim}>
          {note.dim.replace(" more mana", " more")}
        </span>
      )}
      {note && note.tags.length > 0 && (
        <span className="pointer-events-none absolute left-0.5 top-0.5 z-[1] flex flex-col items-start gap-0.5">
          {note.tags.map((t) => (
            <span key={t.label} className="rounded px-1 text-[9px] font-bold uppercase tracking-wide shadow" style={{ background: t.on ? "var(--ok)" : "var(--coach)", color: "white" }} title={t.title}>
              {t.label}
            </span>
          ))}
        </span>
      )}
      {!!card.goadedBy?.length && (
        <span
          className="pointer-events-auto absolute left-1/2 top-1 z-[2] -translate-x-1/2 whitespace-nowrap rounded bg-[var(--warn)] px-1 text-[9px] font-bold uppercase tracking-wide text-black shadow"
          title={`Goaded by ${card.goadedBy.map((p) => names.player(p) || "an opponent").join(" and ")}: it must attack each combat if able, and it can't attack ${card.goadedBy.length === 1 ? "that player" : "those players"} if it has another choice. It wears off on the goader's next turn.`}
        >
          ⚔ Goaded
        </span>
      )}
      {card.creature && (
        <span
          className="absolute -bottom-1 -right-1 z-[1] rounded bg-[var(--ink)] px-1 text-[10px] font-bold tabular-nums text-[var(--panel)]"
          style={card.damage ? { background: "var(--bad)" } : undefined}
          title={card.damage ? `${card.damage} damage marked` : undefined}
        >
          {card.power}/{card.damage ? card.toughness! - card.damage : card.toughness}
        </span>
      )}
      {card.counters && Object.keys(card.counters).length > 0 && (
        <span
          key={cfx?.at}
          className="absolute -left-1 -top-1 z-[1] whitespace-nowrap rounded bg-[var(--accent)] px-1 text-[10px] font-semibold text-[var(--on-accent)]"
          style={cfx ? { animation: "ctbump 0.5s ease-out", background: cfx.up ? "var(--ok)" : "var(--bad)" } : undefined}
          title={Object.entries(card.counters).map(([k, v]) => `${v} ${counterName(k)} counter${v === 1 ? "" : "s"}`).join(", ")}
        >
          {counterBadge(card.counters)}
        </span>
      )}
      {cfx && (
        // What just changed floats up off the card.
        <span
          key={`rise-${cfx.at}`}
          className="pointer-events-none absolute left-1/2 top-0 z-[3] whitespace-nowrap rounded-full px-1.5 py-0.5 text-[11px] font-bold text-white shadow-lg"
          style={{ background: cfx.up ? "var(--ok)" : "var(--bad)", animation: `ctrise ${COUNTER_MS}ms ease-out forwards` }}
        >
          {cfx.text}
        </span>
      )}
    </motion.div>
  );
}

function LandChip({ name, total, tapped, ids, status }: { name: string; total: number; tapped: number; ids: number[]; status?: boolean }) {
  const preview = useCardPreview();
  const freshSet = useContext(FreshCtx);
  const isFresh = ids.some((i) => freshSet.has(i));
  const has = preview?.images.has(name);
  const play = useContext(PlayCtx);
  const marks = ids.map((i) => play?.marks.get(i));
  const mark = marks.includes("chosen") ? "chosen" : marks.includes("pick") ? "pick" : marks.includes("play") ? "play" : undefined;
  // A click taps (or picks) one land of the group: a marked one first, else an untapped one.
  const target = ids.find((i) => play?.marks.get(i) === "pick") ?? ids.find((i) => play?.marks.get(i) === "play") ?? ids.find((_, k) => k >= tapped) ?? ids[0];
  return (
    <span
      onClick={play && target !== undefined ? () => play.act({ kind: "card", id: target }) : undefined}
      className={`${status ? "flex items-center justify-between whitespace-nowrap" : ""} rounded border border-[var(--line)] bg-[var(--bg)] px-1.5 py-0.5 text-[11px] ${play ? "cursor-pointer hover:border-[var(--accent)]" : ""} ${
        mark === "chosen" ? "ring-2 ring-yellow-400" : mark === "pick" ? "ring-2 ring-[var(--accent)] animate-pulse" : mark === "play" ? "ring-2 ring-[var(--ok)]" : ""
      }`}
      style={{ animation: isFresh ? `ctglow ${FRESH_MS}ms ease-out` : undefined }}
      onMouseEnter={has ? (e) => preview!.show(name, e.clientX, e.clientY, e.currentTarget as Element) : undefined}
      onMouseMove={has ? (e) => preview!.move(e.clientX, e.clientY) : undefined}
      onMouseLeave={has ? preview!.hide : undefined}
    >
      {name}
      {status ? (
        // ✓ ready, ✗ tapped, with counts for a group.
        <span className="ml-1.5 inline-flex gap-1 tabular-nums" aria-label={`${total - tapped} untapped, ${tapped} tapped`}>
          {total - tapped > 0 && <span className="font-bold text-[var(--ok)]">✓{total > 1 ? total - tapped : ""}</span>}
          {tapped > 0 && <span className="font-bold text-[var(--bad)]">✗{total > 1 ? tapped : ""}</span>}
        </span>
      ) : (
        total > 1 && <span className="tabular-nums"> ×{total}</span>
      )}
    </span>
  );
}

const MANA: Array<{ k: "W" | "U" | "B" | "R" | "G" | "C"; bg: string; fg: string }> = [
  { k: "W", bg: "#f8f4d8", fg: "#4a4220" },
  { k: "U", bg: "#bcdcf5", fg: "#0b3c66" },
  { k: "B", bg: "#5b5560", fg: "#f3eef6" },
  { k: "R", bg: "#f2b8a2", fg: "#6e1a04" },
  { k: "G", bg: "#b9dcbd", fg: "#0f4a1c" },
  { k: "C", bg: "#d9d6d0", fg: "#3b3935" },
];

const SHORTCUTS: Array<[string, string]> = [
  ["Space / Enter", "The main button: Next, Pass, Let it resolve, Attack, Block…"],
  ["E", "End my turn"],
  ["L", "Play a land (the one the Coach suggests)"],
  ["C", "Play the Coach's next numbered card"],
  ["Z  or  Ctrl+Z", "Undo"],
  ["Y / N", "Answer Yes or No (pay 2 life, mill a card…)"],
  ["K / M", "Keep or mulligan your opening hand"],
  ["G / X", "Show or hide your graveyard / exile"],
  ["T", "Switch the side panel: Coach or Game log"],
  ["P", "Hide or show the side panel (more room for the table)"],
  ["H", "Coach on or off"],
  ["F", "Full screen"],
  ["?", "This list (Esc closes it)"],
];

/** The keyboard shortcuts, as a small sheet you can open with ? or the Keys button. */
function KeysHelp({ onClose }: { onClose: () => void }) {
  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/40 p-4" onClick={onClose}>
      <div role="dialog" aria-label="Keyboard shortcuts" className="w-[min(440px,100%)] rounded-xl border border-[var(--line)] bg-[var(--panel)] p-4 shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="mb-2 flex items-center justify-between">
          <h2 className="font-semibold">Keyboard shortcuts</h2>
          <button onClick={onClose} className="text-sm text-[var(--muted)] hover:text-[var(--ink)]" aria-label="Close">✕</button>
        </div>
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
          {SHORTCUTS.map(([k, what]) => (
            <div key={k} className="contents">
              <dt><kbd className="whitespace-nowrap rounded border border-[var(--line)] bg-[var(--bg)] px-1.5 py-0.5 font-mono text-xs">{k}</kbd></dt>
              <dd className="text-[var(--muted)]">{what}</dd>
            </div>
          ))}
        </dl>
        <p className="mt-3 text-xs text-[var(--muted)]">Keys do nothing while you type in a box or a question is open. Each one only works when that action is possible.</p>
      </div>
    </div>
  );
}

/** Your mana at a glance: one pip per mana maker, in its colors; tapped or summoning-sick ones are faded. */
function ManaBar({ sources }: { sources: ManaSource[] }) {
  const fill = (colors: string[]) => {
    const cs = (colors.length ? colors : ["C"]).map((k) => MANA.find((m) => m.k === k)?.bg ?? "#ccc");
    return cs.length === 1 ? cs[0] : `conic-gradient(${cs.map((c, i) => `${c} ${(i * 360) / cs.length}deg ${((i + 1) * 360) / cs.length}deg`).join(", ")})`;
  };
  const sorted = [...sources].sort((a, b) => Number(b.ready) - Number(a.ready));
  const ready = sources.filter((x) => x.ready).reduce((n, x) => n + x.amount, 0);
  const total = sources.reduce((n, x) => n + x.amount, 0);
  const colors = ["W", "U", "B", "R", "G"].filter((k) => sources.some((x) => x.ready && x.colors.includes(k as Color)));
  return (
    <span className="flex items-center gap-1.5" aria-label={`Mana: ${ready} of ${total} untapped${colors.length ? `, can make ${colors.join(" ")}` : ""}`}>
      <span className="text-[11px] text-[var(--muted)]">Mana <span className="font-semibold tabular-nums text-[var(--ink)]">{ready}</span>/{total}</span>
      <span className="flex max-w-64 flex-wrap items-center gap-0.5">
        {sorted.map((x, i) => (
          <span
            key={`${x.name}-${i}`}
            className="relative inline-flex h-4 w-4 items-center justify-center rounded-full border text-[9px] font-bold"
            style={{ background: fill(x.colors), borderColor: x.ready ? "var(--ink)" : "var(--line)", opacity: x.ready ? 1 : 0.3, color: "#222" }}
            title={`${x.name}: ${x.colors.length ? x.colors.map((c) => `{${c}}`).join(" or ") : "{C}"}${x.amount > 1 ? ` ×${x.amount}` : ""}${x.ready ? "" : x.sick ? " (summoning sick)" : " (tapped)"}`}
          >
            {x.amount > 1 ? x.amount : ""}
          </span>
        ))}
      </span>
    </span>
  );
}

/** Forge's reason for no undo, in plain words. */
function undoWhy(why: string): string {
  const w = why.replace(/\.$/, "");
  if (/^Card drawn/i.test(w)) return "a card was drawn";
  if (/^Cards milled/i.test(w)) return "cards were milled";
  if (/^Phase Begin/i.test(w)) return "a new phase began";
  if (/^Turn Ended/i.test(w)) return "the turn ended";
  if (/^randomness/i.test(w)) return "something random happened (a shuffle, a coin flip…)";
  if (/^Opponent/i.test(w)) return "an opponent acted";
  if (/^Information revealed/i.test(w)) return "hidden cards were revealed";
  return w.charAt(0).toLowerCase() + w.slice(1);
}

/** Your hand: big cards along the bottom, always in view. Green ring = you can play it now. */
function HandDock({ cards, span, quiet }: { cards: TableCard[]; span: number; quiet?: boolean }) {
  return (
    <section data-hand className="rounded-lg border border-[var(--line)] bg-[var(--panel)] px-2.5 py-1" style={{ gridColumn: `span ${span} / span ${span}` }}>
      <div className="flex items-baseline gap-2 text-[10px] font-semibold uppercase tracking-wide text-[var(--muted)]">
        Your hand ({cards.length})
        {!quiet && <span className="font-normal normal-case tracking-normal">Green ring: you can play it now. Faded: not now (the reason is on the card). Click to play, or press L for a land, C for the Coach's pick.</span>}
      </div>
      {cards.length ? (
        <div className="flex items-end gap-2 overflow-x-auto pb-1.5 pt-1.5">
          <AnimatePresence initial={false}>
            {cards.map((c) => <CardTile key={c.id} card={c} size="xl" />)}
          </AnimatePresence>
        </div>
      ) : (
        <div className="py-3 text-xs text-[var(--muted)]">Empty</div>
      )}
    </section>
  );
}

type Stack = TableState["stack"];

/** Forge's prompt in plain words: what's happening, what you can do, and what each button does. */
function explain(prompt: TablePrompt, state: TableState | null, youId: number | undefined, seatName: (id: number) => string) {
  const lines = prompt.message.split("\n").filter(Boolean);
  const yourTurn = state?.activePlayer === youId;
  if (lines[0]?.startsWith("Priority: You")) {
    const stack: Stack = state?.stack ?? [];
    if (stack.length) {
      const top = stack[0]!;
      const mine = top.player === youId;
      return {
        title: `${mine ? "Your " : ""}${top.card ?? "An ability"} is about to resolve`,
        hint: "Respond with an instant or ability (green ring), or let it happen.",
        ok: "Let it resolve",
        cancel: "Skip to end of turn",
      };
    }
    const phase = state?.phase ?? "";
    if (yourTurn) {
      return {
        title: /main/i.test(phase) ? `Your turn: ${/2|post/i.test(phase) ? "second main phase" : "main phase"}` : `Your turn: ${phase.toLowerCase()}`,
        hint: /main/i.test(phase) ? "Play a land or cast spells (green ring = playable). Press Next when you're done." : "Do something now, or move on.",
        ok: /main/i.test(phase) && !/2|post/i.test(phase) ? "Next: combat" : "Next",
        cancel: "End my turn",
      };
    }
    const who = state?.activePlayer != null ? seatName(state.activePlayer) : "Their";
    return {
      title: `${who}'s turn: ${phase.toLowerCase() || "waiting"}`,
      hint: "You can cast instants or use abilities now (green ring), or keep passing.",
      ok: "Pass",
      cancel: "Skip to end of turn",
    };
  }
  const text = lines.join(" · ");
  // Sylvan Library's questions, in plain words.
  const sylvan = state?.stack.some((x) => x.card === "Sylvan Library" && x.player === youId) || /^Sylvan Library/.test(prompt.message);
  if (sylvan) {
    if (/^Draw 2 Card/i.test(text)) return { title: "Sylvan Library: draw two more cards?", hint: "You'll then keep one of the three for free; the other two cost 4 life each or go back on top.", ok: "Yes, draw 2", cancel: "No" };
    if (/choose a card/i.test(text)) return { title: "Sylvan Library: choose 2 of the 3 cards you drew", hint: "Click two cards in your hand. Each one you choose costs 4 life or goes back on top; the one you don't choose is yours for free.", ok: prompt.ok.label, cancel: prompt.cancel.label };
    if (/pay 4 life/i.test(text)) return { title: "Sylvan Library: pay 4 life to keep a card?", hint: "Asked once for each chosen card. No puts one back on top instead; you pick which one next.", ok: "Yes, pay 4 life", cancel: "No, put one back" };
    if (/select a card from your hand/i.test(text)) return { title: "Sylvan Library: choose a card to put back on top", hint: "If two go back, the second one you pick ends up on top: your next draw.", ok: prompt.ok.label, cancel: prompt.cancel.label };
  }
  if (isTargeting(prompt)) {
    const src = prompt.cardName ?? lines.find((l) => / - /.test(l))?.split(" - ")[0];
    const ability = lines.find((l) => /target/i.test(l) && / - /.test(l))?.split(" - ").slice(1).join(" - ") ?? lines.filter((l) => /target/i.test(l)).join(" ");
    const optional = prompt.min === 0;
    return {
      title: `Choose a target${src ? ` for ${src}` : ""}${optional ? " (optional)" : ""}`,
      hint: `${ability ? `${ability} ` : ""}Click a card under “Targets”, or on the board${prompt.players.length ? ", or a player" : ""}.${optional ? " “No target” skips it." : ""}`,
      ok: prompt.chosen.length ? "Done" : optional ? "No target" : prompt.ok.label,
      cancel: prompt.cancel.label,
    };
  }
  if (/to attack/i.test(text)) return { title: "Declare attackers", hint: "Click your creatures to attack with them (with several opponents, pick who under “Attack which player?”). Then press Attack, or press it with none chosen to skip.", ok: "Attack", cancel: prompt.cancel.label === "Alpha Strike" ? "Attack with everything" : prompt.cancel.label === "Call Back" ? "Clear attackers" : prompt.cancel.label };
  if (/to block/i.test(text)) return { title: "Declare blockers", hint: "Pick an attacker under “Block which attacker?”, then click your creature to block it. Press Block when done, or with no blocks to take the damage.", ok: "Block", cancel: prompt.cancel.label };
  if (/^Pay Mana Cost/i.test(text) || /Pay Mana Cost/i.test(text)) {
    const title = text.replace(/.*Pay Mana Cost:\s*/i, "Pay ").replace(/\s*\(.*$/, "");
    const ok = prompt.ok.label === "Auto" ? "Pay automatically" : prompt.ok.label;
    // A spell you're casting can be cancelled. Anything else is a tax or "unless you pay" (Rhystic Study, Sash and
    // Waistcoat, Smothering Tithe, Ghostly Prison's own prompt, an upkeep cost): the other button declines it.
    const me = state?.players.find((p) => p.id === youId);
    const src = prompt.cardName;
    const casting = !src || !!me?.hand.some((c) => c.name === src) || !!me?.command.some((c) => c.name === src) || !!state?.stack[0] && state.stack[0].player === youId && state.stack[0].card === src;
    const theirs = !!src && !!state?.players.some((p) => p.id !== youId && p.battlefield.some((c) => c.name === src));
    if (theirs || !casting) {
      const owner = state?.players.find((p) => p.battlefield.some((c) => c.name === src));
      return {
        title: `${title}${src ? ` for ${src}` : ""}?`,
        hint: `${src ? `${src}${owner && owner.id !== youId ? ` (${seatName(owner.id)})` : ""} asks you to pay. ` : ""}Pay it, or press Don't pay${theirs ? " and let its effect happen" : ""}.`,
        ok,
        cancel: "Don't pay",
      };
    }
    return { title, hint: "Press Pay automatically, or click lands / mana yourself.", ok, cancel: "Cancel the spell" };
  }
  if (/who would you like to start/i.test(text)) return { title: "You won the coin toss: who goes first?", hint: "Click a player's name (yourself at the bottom, or an opponent).", ok: prompt.ok.label, cancel: prompt.cancel.label };
  if (/keep your hand/i.test(text)) return { title: "Keep this opening hand?", hint: lines.slice(0, -1).join(" "), ok: prompt.ok.label, cancel: prompt.cancel.label };
  return { title: lines.at(-1) ?? text, hint: lines.slice(0, -1).join(" · "), ok: prompt.ok.label, cancel: prompt.cancel.label };
}

/** Text with card names you can hover for a preview of the card (dotted underline). */
function HoverNames({ text, names }: { text: string; names: string[] }) {
  const preview = useCardPreview();
  const known = [...new Set(names)].filter((n) => preview?.images.has(n)).sort((a, b) => b.length - a.length);
  if (!preview || !known.length) return <>{text}</>;
  const esc = (n: string) => n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = new RegExp(`(${known.map(esc).join("|")})`, "g");
  return (
    <>
      {text.split(re).map((part, i) =>
        known.includes(part) ? (
          <span
            key={i}
            className="cursor-help underline decoration-dotted underline-offset-4"
            onMouseEnter={(e) => preview.show(part, e.clientX, e.clientY, e.currentTarget as Element)}
            onMouseMove={(e) => preview.move(e.clientX, e.clientY)}
            onMouseLeave={preview.hide}
          >
            {part}
          </span>
        ) : (
          <span key={i}>{part}</span>
        ),
      )}
    </>
  );
}

/** The cards a targeting prompt lets you pick (Forge sends them as targets or as selectable cards). */
function targetIds(prompt: TablePrompt): number[] {
  return [...new Set([...prompt.targets, ...prompt.selectable])];
}

/**
 * A robot repeating the same few actions (an infinite mana loop that bounces and recasts, say) never ends the
 * game on its own. Spot it in the log and offer to call the game for that player.
 */
function LoopBanner({ state, you, act }: { state: TableState | null; you?: number; act: (a: TableAction) => unknown }) {
  const [snoozed, setSnoozed] = useState<{ player: string; until: number } | null>(null);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 15000);
    return () => clearInterval(t);
  }, []);
  const loop = useMemo(() => (state ? detectLoop(state.log, state.players.map((p) => p.name)) : null), [state]);
  const looper = loop && state?.players.find((p) => p.name === loop.player && p.id !== you && !p.lost);
  if (!loop || !looper) return null;
  if (snoozed && snoozed.player === loop.player && now < snoozed.until) return null;
  const cards = loop.cards.slice(0, 3);
  return (
    <div role="alert" className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border-2 border-[var(--warn)] bg-[var(--panel)] px-3 py-2 text-sm">
      <span className="font-semibold">
        <Dot seat={looper.id} /> {looper.name} is looping a combo
      </span>
      <span className="min-w-0 flex-1 text-[var(--muted)]">
        {cards.length ? `${cards.join(", ")}: ` : ""}the same actions {loop.repeats}+ times without the game moving on. Forge&apos;s robots don&apos;t always know how to finish a loop.
      </span>
      <button
        onClick={() => confirm(`End the game with ${looper.name} as the winner?`) && act({ kind: "callwin", id: looper.id })}
        className="rounded-md bg-[var(--accent)] px-3 py-1 font-semibold text-[var(--on-accent)]"
      >
        Call it: {looper.name.split(",")[0]} wins
      </button>
      <button onClick={() => setSnoozed({ player: loop.player, until: Date.now() + 3 * 60_000 })} className="text-[var(--muted)] hover:underline">
        Keep watching
      </button>
    </div>
  );
}

/** Every card you may target, wherever it is (folded boards, graveyards), by owner; the Coach's pick is numbered. */
function TargetPicker({ prompt, state, you, seatName }: { prompt: TablePrompt; state: TableState | null; you?: Player; seatName: (id: number) => string }) {
  const play = useContext(PlayCtx);
  if (!state) return null;
  const groups = state.players
    .map((p) => ({ p, cards: [...p.battlefield, ...p.graveyard, ...p.exile, ...p.hand].filter((c, i, xs) => targetIds(prompt).includes(c.id) && xs.findIndex((x) => x.id === c.id) === i) }))
    .filter((g) => g.cards.length);
  if (!groups.length) return null;
  const pickId = [...(play?.coach?.entries() ?? [])].find(([id, n]) => n === 1 && targetIds(prompt).includes(id))?.[0];
  const pick = pickId === undefined ? undefined : groups.flatMap((g) => g.cards.map((c) => ({ c, owner: g.p.id }))).find((x) => x.c.id === pickId);
  return (
    <div className="mt-2 rounded-md border border-[var(--accent)]/40 bg-[var(--panel)] px-2.5 py-1.5" aria-label="Targets">
      <div className="mb-1 flex flex-wrap items-baseline gap-x-3 text-sm">
        <span className="font-semibold">Targets</span>
        {pick && (
          <span className="text-xs">
            <span className="font-semibold text-[var(--coach)]">Coach:</span> {pick.owner === you?.id ? "your" : `${seatName(pick.owner)}'s`} {pick.c.name} (numbered 1){pick.owner === you?.id ? "" : ", their most valuable target"}.
          </span>
        )}
        {prompt.chosen.length > 0 && <span className="text-xs text-[var(--ok)]">Chosen: {prompt.chosen.length}. Press Done.</span>}
      </div>
      <div className="flex gap-4 overflow-x-auto pb-1">
        {groups.map(({ p, cards }) => (
          <div key={p.id} className="shrink-0">
            <div className="mb-0.5 flex items-center gap-1 text-[11px] font-semibold"><Dot seat={p.id} /> {p.id === you?.id ? "Yours" : seatName(p.id)}</div>
            <div className="flex gap-1.5">
              {cards.map((c) => <CardTile key={c.id} card={c} size="sm" fly={false} />)}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

/**
 * Blocking, in plain sight: each creature attacking you, with who blocks it so far. Click an attacker here, then the
 * creature of yours that should block it.
 */
function BlockPicker({ prompt, state, you, seatName, refused }: { prompt: TablePrompt; state: TableState | null; you?: Player; seatName: (id: number) => string; refused?: string }) {
  const play = useContext(PlayCtx);
  if (!state || !you) return null;
  const attackers = state.players.filter((p) => p.id !== you.id).flatMap((p) => p.battlefield.filter((c) => c.attacking && c.attackingPlayer === you.id).map((c) => ({ c, owner: p.id })));
  if (!attackers.length) return null;
  const mine = you.battlefield.filter((c) => c.creature);
  const blockersOf = (id: number) => mine.filter((b) => b.blocking?.includes(id));
  const current = attackers.find((a) => prompt.chosen.includes(a.c.id))?.c.id;
  const free = mine.filter((c) => !c.tapped && !c.blocking?.length).length;
  return (
    <div className="mt-2 rounded-md border border-[var(--accent)]/40 bg-[var(--panel)] px-2.5 py-1.5" aria-label="Choose blockers">
      <div className="mb-1 flex flex-wrap items-baseline gap-x-3 text-sm">
        <span className="font-semibold">Block which attacker?</span>
        <span className="text-xs text-[var(--muted)]">
          1. Click an attacker. 2. Click the creature of yours to block it with (here or on your battlefield). Repeat for more blocks{play?.coach?.size ? "; matching numbers are the Coach's pairs" : ""}. Then press Block.
        </span>
      </div>
      <div className="flex gap-3 overflow-x-auto pb-1">
        {attackers.map(({ c, owner }) => {
          const bl = blockersOf(c.id);
          const on = current === c.id;
          return (
            <div key={c.id} className={`flex shrink-0 items-center gap-2 rounded-md border-2 p-1 ${on ? "border-[var(--accent)] bg-[var(--accent-soft)]" : "border-transparent"}`}>
              <CardTile card={c} size="sm" fly={false} />
              <div className="max-w-40 text-xs">
                <div className="flex items-center gap-1 font-semibold"><Dot seat={owner} /> {c.name.split(",")[0]} {c.power}/{c.toughness}</div>
                <div className="text-[var(--muted)]">{seatName(owner)}</div>
                <div className={bl.length ? "font-medium text-[var(--ok)]" : "text-[var(--muted)]"}>
                  {bl.length ? `Blocked by ${bl.map((b) => b.name.split(",")[0]).join(", ")}` : on ? "Now click your blocker" : "Unblocked"}
                </div>
                {bl.length === 1 && (c.keywords ?? []).some((k) => /^menace$/i.test(k)) && (
                  <div className="font-semibold text-[var(--bad)]">Menace: needs a 2nd blocker, or none</div>
                )}
              </div>
            </div>
          );
        })}
      </div>
      {mine.some((c) => !c.tapped) ? (
        <div className="mt-1 flex items-center gap-2 border-t border-[var(--line)] pt-1">
          <span className="shrink-0 text-xs font-semibold">Your blockers:</span>
          <div className="flex gap-1.5 overflow-x-auto pb-1">
            {mine.filter((c) => !c.tapped).map((c) => (
              <div key={c.id} className="shrink-0 text-center">
                <CardTile card={c} size="sm" fly={false} />
                <div className="max-w-20 truncate text-[10px] text-[var(--muted)]">{c.blocking?.length ? "blocking" : "free"}</div>
              </div>
            ))}
          </div>
        </div>
      ) : (
        <div className="text-xs text-[var(--muted)]">You have no untapped creatures to block with.</div>
      )}
      {free === 0 && mine.some((c) => !c.tapped) && <div className="text-xs text-[var(--muted)]">All your untapped creatures are blocking.</div>}
      {refused && (
        <div role="alert" className="mt-2 rounded-lg border-2 border-[var(--bad)] bg-[color-mix(in_srgb,var(--bad)_12%,transparent)] px-3 py-2 text-sm">
          <b>Forge won't take these blocks.</b> {refused}
        </div>
      )}
    </div>
  );
}

/**
 * Choosing a player, in plain sight: a target for a spell or ability (damage, drain, "target player"), or who your
 * creatures attack. Forge also takes a click on a player's name, but nothing there says so.
 */
function PlayerPicker({ prompt, state, you, seatName, act, coachPlayer }: { prompt: TablePrompt; state: TableState | null; you?: Player; seatName: (id: number) => string; act: (a: TableAction) => void; coachPlayer?: number }) {
  const players = state?.players ?? [];
  const opps = players.filter((p) => !p.lost && p.id !== you?.id);
  const attack = /to attack/i.test(prompt.message);
  const list = prompt.players.length ? players.filter((p) => prompt.players.includes(p.id)) : attack && opps.length > 1 ? opps : [];
  if (!list.length) return null;
  // Forge names the player you're declaring attackers against ("…to attack Krenko, Mob Boss").
  const attackLine = prompt.message.split("\n").find((l) => /to attack/i.test(l)) ?? "";
  const current = attack && !prompt.players.length ? list.find((p) => attackLine.includes(p.name) || attackLine.includes(seatName(p.id)))?.id : undefined;
  return (
    <div className="mt-2 flex flex-wrap items-center gap-2 rounded-md border border-[var(--accent)]/40 bg-[var(--panel)] px-2.5 py-1.5" aria-label="Choose a player">
      <span className="text-sm font-semibold">{attack && !prompt.players.length ? "Attack which player?" : "Choose a player:"}</span>
      {list.map((p) => {
        const name = p.id === you?.id ? "You" : seatName(p.id);
        const on = current === p.id;
        const coach = coachPlayer === p.id;
        return (
          <button
            key={p.id}
            onClick={() => act({ kind: "player", id: p.id })}
            className={`flex items-center gap-1.5 rounded-md border-2 px-3 py-1 text-sm font-semibold ${on ? "border-[var(--accent)] bg-[var(--accent)] text-[var(--on-accent)]" : "border-[var(--line)] bg-[var(--bg)] hover:border-[var(--accent)]"} ${coach && !on ? "ct-coach-glow" : ""}`}
            style={coach && !on ? { animation: "ctcoach 1.6s ease-in-out infinite" } : undefined}
            title={attack ? `Send attackers at ${name}` : `Choose ${name}`}
          >
            <Dot seat={p.id} />
            {name}
            <span className={`tabular-nums font-normal ${on ? "" : "text-[var(--muted)]"}`}>{p.life} life</span>
            {on && <span className="text-[10px] font-bold uppercase">attacking</span>}
          </button>
        );
      })}
      <span className="text-xs text-[var(--muted)]">
        {attack && !prompt.players.length
          ? "Pick a player, then click the creatures to send at them. Pick another player to split your attack."
          : coachPlayer != null && list.some((p) => p.id === coachPlayer)
            ? "The glowing one is the Coach's pick."
            : "Or click a creature, if it can be the target."}
      </span>
    </div>
  );
}

/** What Forge is asking you now, in plain words, with what's on the stack, your floating mana and the buttons. */
/** Card types that count toward delirium. */
const DELIRIUM_TYPES = ["Artifact", "Battle", "Creature", "Enchantment", "Instant", "Kindred", "Land", "Planeswalker", "Sorcery"];

/** Delirium at a glance: how many types are in your graveyard (of 4 needed), and which. */
function DeliriumMeter({ types }: { types: string[] }) {
  const on = types.length >= 4;
  const have = DELIRIUM_TYPES.filter((t) => types.includes(t));
  return (
    <span
      className="inline-flex items-center gap-1 rounded border px-1.5 font-semibold"
      style={{ borderColor: on ? "var(--ok)" : "var(--line)", color: on ? "var(--ok)" : "var(--ink)" }}
      title={`Delirium: four or more card types among the cards in your graveyard. ${have.length ? `You have ${have.join(", ")}.` : "Your graveyard has none yet."} Still missing: ${DELIRIUM_TYPES.filter((t) => !types.includes(t)).join(", ")}.`}
      aria-label={`Delirium ${on ? "on" : `${types.length} of 4 types`}`}
    >
      Delirium {on ? "ON" : `${types.length}/4`}
      <span className="inline-flex gap-0.5" aria-hidden>
        {[0, 1, 2, 3].map((i) => (
          <span key={i} className="h-1.5 w-1.5 rounded-full" style={{ background: i < types.length ? (on ? "var(--ok)" : "var(--coach)") : "var(--line)" }} />
        ))}
      </span>
      {have.length > 0 && <span className="font-normal text-[var(--muted)]">{have.join(" · ")}</span>}
    </span>
  );
}

/**
 * Attack taxes paid this combat (Ghostly Prison, Propaganda, Windborn Muse, Sphere of Safety…), from Forge's game log:
 * each new "paid … to attack" line is kept with the turn it arrived on, and shown until combat ends.
 */
function useAttackTaxes(state: TableState | null): AttackTax[] {
  const prev = useRef<string[]>([]);
  const seen = useRef<Array<AttackTax & { turn: number }>>([]);
  const log = state?.log;
  const turn = state?.turn ?? 0;
  return useMemo(() => {
    if (!log) return [];
    for (const l of newLines(prev.current, log)) {
      const t = parseAttackTax(l);
      if (t) seen.current = [...seen.current.slice(-20), { ...t, turn }];
    }
    prev.current = log;
    if (!/attack|block|damage|end of combat/i.test(state?.phase ?? "")) return [];
    return seen.current.filter((t) => t.turn === turn);
  }, [log, turn, state?.phase]);
}

/** "Teval DeckTek paid {6} to attack you with 3 creatures (Ghostly Prison)", in the bar for the whole combat. */
function AttackTaxNote({ taxes, youName }: { taxes: AttackTax[]; youName?: string }) {
  if (!taxes.length) return null;
  return (
    <div className="mt-2 space-y-0.5 rounded-md border border-[var(--warn)] bg-[var(--panel)] px-2.5 py-1.5 text-sm" aria-label="Attack taxes paid">
      {taxes.map((t, i) => {
        const you = t.target === youName;
        return (
          <p key={i}>
            <span className="mr-1" aria-hidden>🪙</span>
            <span className="font-semibold">{t.who}</span> paid <span className="font-semibold tabular-nums">{t.paid}</span> to attack {you ? <span className="font-semibold">you</span> : t.target} with {t.creatures} {t.creatures === 1 ? "creature" : "creatures"}
            <span className="text-[var(--muted)]"> ({t.sources})</span>
          </p>
        );
      })}
    </div>
  );
}

function PromptBar({ blockRefused, prompt, state, you, seatName, onField, live, act, onDecline, recent, finished, coachPick, coachPlayer, mana, passCheck, onPassAnyway, onKeepPlaying }: { blockRefused?: string; coachPlayer?: number; onDecline?: () => void; prompt: TablePrompt | null; state: TableState | null; you?: Player; seatName: (id: number) => string; onField: Set<number>; live: boolean; act: (a: TableAction) => void; recent?: string; finished?: string; coachPick?: "ok" | "cancel"; mana?: ManaSource[]; passCheck?: string; onPassAnyway?: () => void; onKeepPlaying?: () => void }) {
  const taxes = useAttackTaxes(state);
  const glow = (b: "ok" | "cancel") => (coachPick === b ? { className: "ct-coach-glow", style: { animation: "ctcoach 1.6s ease-in-out infinite" }, coach: " (the coach's pick)" } : { className: "", style: undefined, coach: "" });
  // Pickable cards you can't see on the table (library, graveyards, exile, opponents' hands): shown here.
  const onTable = new Set<number>();
  for (const p of state?.players ?? []) for (const c of [...p.battlefield, ...p.command, ...(p.id === you?.id ? [...p.hand, ...(p.libraryTop ? [p.libraryTop] : [])] : [])]) onTable.add(c.id);
  const tray = (prompt?.cards ?? []).filter((c, i, xs) => !onTable.has(c.id) && xs.findIndex((x) => x.id === c.id) === i);
  const waiting = !prompt || /^Waiting for/i.test(prompt.message);
  const yourMove = live && !waiting && !finished;
  const ex = prompt && yourMove ? explain(prompt, state, you?.id, seatName) : null;
  const who = state?.priorityPlayer != null && state.priorityPlayer !== you?.id ? seatName(state.priorityPlayer) : null;
  const title = finished ?? (!live ? "Game over." : ex ? ex.title : who ? `${who} is thinking…` : "Waiting for the other players…");
  const pool = Object.entries(you?.manaPool ?? {});
  const stack = state?.stack ?? [];
  // Card names the prompt can mention: what's on the stack, the card Forge is asking about, and the cards offered.
  const promptNames = [...stack.map((x) => x.card), prompt?.cardName, ...(prompt?.cards ?? []).map((c) => c.name)].filter((n): n is string => !!n);
  // A normal "you have priority" prompt: there Forge's Cancel means "undo, else end the turn", so the buttons say which.
  const priority = !!prompt && prompt.message.startsWith("Priority: You");
  return (
    <div className={`rounded-lg border-2 px-3 py-2 transition-colors ${yourMove ? "border-[var(--accent)] bg-[var(--accent-soft)]" : "border-[var(--line)] bg-[var(--panel)]"}`}>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        {stack.length > 0 && (
          <div className="flex items-center gap-2" title="The stack: the top one resolves first">
            {stack.slice(0, 3).map((it, i) => (
              <div key={`${it.id}-${i}`} className={`flex items-center gap-1.5 ${i ? "opacity-60" : ""}`}>
                {it.card && <CardTile card={{ id: it.id ?? -1 - i, name: it.card }} size={i ? "sm" : "md"} fly={it.id !== null && !onField.has(it.id)} />}
                {i === 0 && (
                  <div className="max-w-56 text-xs">
                    <div className="flex items-center gap-1 font-semibold">{it.player !== null && <Dot seat={it.player} />}{it.player === you?.id ? "You" : it.player !== null ? seatName(it.player) : ""}</div>
                    <div className="line-clamp-3 text-[var(--muted)]">{it.text}</div>
                  </div>
                )}
              </div>
            ))}
            {stack.length > 3 && <span className="text-xs text-[var(--muted)]">+{stack.length - 3} more</span>}
          </div>
        )}
        <div className="min-w-0 flex-1">
          <div data-prompt="" data-mine={yourMove ? "" : undefined} className={`text-base leading-snug ${yourMove ? "font-semibold" : "text-[var(--muted)]"}`}><HoverNames text={title} names={promptNames} /></div>
          {ex?.hint ? <div className="text-xs text-[var(--muted)]"><HoverNames text={ex.hint} names={promptNames} /></div> : recent ? <div className="truncate text-xs text-[var(--muted)]"><LogText line={recent} /></div> : null}
        </div>
        {mana && mana.length > 0 && !finished && <ManaBar sources={mana} />}
        {pool.length > 0 && (
          <span className="flex items-center gap-1" title="Your floating mana: click one to spend it">
            <span className="text-[11px] text-[var(--muted)]">Mana</span>
            {pool.map(([k, n]) => {
              const m = MANA.find((x) => x.k === k)!;
              return (
                <button key={k} onClick={() => act({ kind: "mana", color: m.k })} className="rounded-full px-2 py-0.5 text-xs font-bold tabular-nums" style={{ background: m.bg, color: m.fg }}>
                  {n}{k}
                </button>
              );
            })}
          </span>
        )}
        {prompt && ex && (
          <span className="flex items-center gap-2">
            {priority && prompt.undo && (
              <button
                onClick={() => act({ kind: "undo" })}
                disabled={!prompt.undo.can}
                className="rounded-md border border-[var(--line)] bg-[var(--panel)] px-3 py-1.5 text-sm disabled:opacity-40"
                title={prompt.undo.can ? "Take back your last action (Z)" : `Can't undo now${prompt.undo.why ? `: ${undoWhy(prompt.undo.why)}` : ""}. Forge can't go back past a draw, a mill, a shuffle or other random result, the start of a phase, or an opponent's action.`}
              >
                ↶ Undo
              </button>
            )}
            {onDecline && isTargeting(prompt) && !prompt.chosen.length && /\byou may\b/i.test(prompt.message) && (
              <button
                onClick={onDecline}
                className="rounded-md border border-[var(--line)] bg-[var(--panel)] px-3 py-1.5 text-sm"
                title="This trigger is optional, but Forge needs a target first (the rules pick targets when it goes on the stack). PodLab picks one for you and answers No when it resolves, so nothing happens."
              >
                Don&apos;t use it
              </button>
            )}
            {prompt.cancel.enabled && (
              <button
                onClick={() => act({ kind: priority ? "endturn" : "cancel" })}
                className={`rounded-md border border-[var(--line)] bg-[var(--panel)] px-3 py-1.5 text-sm ${glow("cancel").className}`}
                style={glow("cancel").style}
                title={(priority ? "Pass until your turn ends (E)" : /keep your hand/i.test(prompt.message) ? "Mulligan (M)" : prompt.cancel.label === "No" ? "No (N)" : `Forge: ${prompt.cancel.label}`) + glow("cancel").coach}
              >
                {ex.cancel}
              </button>
            )}
            <button
              onClick={() => act({ kind: "ok" })}
              disabled={!prompt.ok.enabled}
              title={`Space or Enter (Forge: ${prompt.ok.label})${glow("ok").coach}`}
              className={`rounded-md bg-[var(--accent)] px-5 py-2 text-sm font-semibold text-[var(--on-accent)] disabled:opacity-40 ${glow("ok").className}`}
              style={glow("ok").style}
            >
              {ex.ok}
            </button>
          </span>
        )}
        {finished && (
          <Link href="/play" className="rounded-md bg-[var(--accent)] px-3 py-1.5 text-sm font-medium text-[var(--on-accent)]">Play again</Link>
        )}
      </div>
      {passCheck && yourMove && (
        <div role="alertdialog" aria-label="Unspent mana" className="mt-2 flex flex-wrap items-center gap-2 rounded-md border-2 px-2.5 py-1.5 text-sm" style={{ borderColor: "var(--warn)", background: "var(--coach-soft)" }}>
          <span className="min-w-0 flex-1"><span className="font-semibold">Coach: </span>{passCheck}</span>
          <button onClick={onKeepPlaying} className="rounded-md bg-[var(--accent)] px-3 py-1 text-sm font-semibold text-[var(--on-accent)]" autoFocus>Keep playing</button>
          <button onClick={onPassAnyway} className="rounded-md border border-[var(--line)] bg-[var(--panel)] px-3 py-1 text-sm">Pass anyway</button>
        </div>
      )}
      {yourMove && prompt && isTargeting(prompt) && targetIds(prompt).length > 0 && <TargetPicker prompt={prompt} state={state} you={you} seatName={seatName} />}
      <AttackTaxNote taxes={taxes} youName={you?.name} />
      {yourMove && prompt && /to block/i.test(prompt.message) && <BlockPicker prompt={prompt} state={state} you={you} seatName={seatName} refused={blockRefused} />}
      {yourMove && prompt && <PlayerPicker prompt={prompt} state={state} you={you} seatName={seatName} act={act} coachPlayer={coachPlayer} />}
      {tray.length > 0 && yourMove && (
        <div className="mt-1.5">
          <div className="mb-0.5 text-[11px] text-[var(--muted)]">Click one to choose it:</div>
          <div className="flex gap-1.5 overflow-x-auto pb-1">
            {tray.map((c) => <CardTile key={c.id} card={{ id: c.id, name: c.name }} size="lg" />)}
          </div>
        </div>
      )}
    </div>
  );
}

/** A question Forge is waiting on: pick from a list, yes/no, a number, some text, or an order. */
/** Forge's optional-cost question when a card can be cast with retrace. */
function retraceAsk(ask: TableAsk): boolean {
  return /optional costs?/i.test(ask.title) && (ask.options ?? []).some((o) => /^retrace/i.test(o.label));
}

/** Token looks: an icon and colors by what the token is. Creature tokens by type, then a paw. */
const TOKEN_LOOKS: Array<{ re: RegExp; icon: string; from: string; to: string }> = [
  { re: /treasure/i, icon: "💰", from: "#a07a12", to: "#5c430a" },
  { re: /clue/i, icon: "🔍", from: "#4f6f8f", to: "#2a3d52" },
  { re: /food/i, icon: "🍖", from: "#8a5a2b", to: "#4d3118" },
  { re: /blood/i, icon: "🩸", from: "#8a1f2b", to: "#4a0f16" },
  { re: /\bmap\b/i, icon: "🗺️", from: "#6d6440", to: "#3b3622" },
  { re: /powerstone/i, icon: "💎", from: "#5b4f80", to: "#2f2945" },
  { re: /gold|junk|shard|incubator|role|emblem/i, icon: "✨", from: "#6a5f4a", to: "#3a3428" },
  { re: /spirit|angel|bird|bat|faerie|thopter|drake|dragon/i, icon: "🪽", from: "#5a6b8a", to: "#2c3650" },
  { re: /soldier|knight|warrior|human|citizen|officer|samurai/i, icon: "⚔️", from: "#7a7266", to: "#3d3933" },
  { re: /zombie|skeleton|rat|horror/i, icon: "💀", from: "#4b4a52", to: "#24232a" },
  { re: /goblin|devil|elemental/i, icon: "🔥", from: "#9a3b22", to: "#4f1d10" },
  { re: /serpent|fish|octopus|kraken|squid|shark|merfolk/i, icon: "🌊", from: "#1f5f8a", to: "#0f3048" },
  { re: /beast|ape|wolf|bear|elf|insect|plant|saproling|squirrel|boar|dinosaur|cat|elephant/i, icon: "🐾", from: "#3f7a3a", to: "#1f3d1c" },
  { re: /construct|golem|servo|myr|copy/i, icon: "⚙️", from: "#6b6f75", to: "#34373b" },
];

/** A token drawn as a little card: icon, its name without "Token", and a TOKEN ribbon. */
function TokenArt({ card, w }: { card: TableCard; w: number }) {
  const name = card.name.replace(/\s*token$/i, "");
  const look = TOKEN_LOOKS.find((l) => l.re.test(name)) ?? { icon: card.creature ? "🐾" : "◆", from: "#4a4f5a", to: "#25282e" };
  const small = w < 50;
  return (
    <div className="relative flex h-full w-full flex-col items-center justify-center text-white" style={{ background: `radial-gradient(circle at 50% 35%, ${look.from}, ${look.to})` }} title={card.name}>
      <span aria-hidden style={{ fontSize: small ? 16 : Math.round(w * 0.42) }} className="leading-none drop-shadow">{look.icon}</span>
      <span className={`mt-0.5 max-w-full truncate px-0.5 font-semibold ${small ? "text-[7px]" : "text-[9px]"}`}>{name}</span>
      <span className={`absolute left-0 right-0 top-0 bg-black/40 text-center font-bold uppercase tracking-widest ${small ? "text-[5px]" : "text-[7px]"}`}>token</span>
    </div>
  );
}

/**
 * A card picture that never shows a broken image: if the stored image address fails, it tries Scryfall's lookup by
 * name once (a stale or moved image), then falls back to the plain name tile.
 */
function CardImg({ src, name, token, fallback, ...rest }: { src?: string; name: string; token?: boolean; fallback: React.ReactNode; width: number; height: number; className?: string; style?: React.CSSProperties }) {
  const byName = token ? undefined : `https://api.scryfall.com/cards/named?exact=${encodeURIComponent(name)}&format=image&version=normal`;
  const [tries, setTries] = useState(0);
  useEffect(() => setTries(0), [src]);
  const url = tries === 0 ? src : tries === 1 ? byName : undefined;
  if (!url) return <>{fallback}</>;
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={url} alt={name} {...rest} onError={() => setTries((t) => (t === 0 && byName && byName !== src ? 1 : 2))} />
  );
}

/**
 * Forge's short notices ("Looking at cards in your library: …", reveals). They sit at the bottom right, stacked
 * upward, so they never cover the prompt bar's buttons. Cards a notice names show as a fanned row of small pictures
 * (hover one for the full card). A notice stays while your pointer is on it; click it to close it.
 */
/** The card a notice is about, when it names exactly one card that's on screen (the newest copy by that name). */
function noticeAnchor(text: string, cards: Array<{ id: number; name: string }>): number | undefined {
  const named = cards.filter((c) => c.name.length > 2 && text.includes(c.name));
  if (!named.length) return undefined;
  const longest = Math.max(...named.map((c) => c.name.length));
  const pick = named.filter((c) => c.name.length === longest).sort((a, b) => b.id - a.id).find((c) => visibleCard(c.id));
  return pick?.id;
}

function NoticeStack({ notices, now, names, cards: onTable }: { notices: Array<{ at: number; key: number; text: string }>; now: number; names: string[]; cards: Array<{ id: number; name: string }> }) {
  const [held, setHeld] = useState<number | null>(null);
  const [gone, setGone] = useState<Set<number>>(new Set());
  const shown = notices.filter((x) => !gone.has(x.key) && (x.key === held || now - x.at < 9000));
  if (!shown.length) return null;
  // A notice about one card on the table is a comment bubble pointing at that card; the rest (a look at your
  // library, a list of cards) stack in the corner.
  const split = shown.map((x) => ({ x, ...splitNotice(x.text, names) }));
  const anchored = split.map((n) => ({ ...n, anchor: n.cards.length > 1 ? undefined : noticeAnchor(n.x.text, onTable) }));
  const corner = anchored.filter((n) => n.anchor === undefined);
  const close = (key: number) => setGone((g) => new Set(g).add(key));
  return (
    <>
    {anchored.filter((n) => n.anchor !== undefined).map(({ x, lead, cards, anchor }) => (
      <CardBubble
        key={x.key}
        anchorId={anchor!}
        width={260}
        color="var(--accent)"
        role="status"
        onMouseEnter={() => setHeld(x.key)}
        onMouseLeave={() => setHeld((h) => (h === x.key ? null : h))}
        onClick={() => close(x.key)}
        title="Click to close"
        className="cursor-pointer px-3 py-2 text-sm"
        style={{ animation: "ctfade .2s ease-out" }}
      >
        <div>{cards.length ? lead : x.text}</div>
      </CardBubble>
    ))}
    {corner.length > 0 && (
    <div className="pointer-events-none fixed bottom-4 right-4 z-[60] flex w-[min(380px,calc(100vw-2rem))] flex-col-reverse gap-1.5">
      {[...corner].reverse().map(({ x, lead, cards }) => {
        return (
          <div
            key={x.key}
            role="status"
            onMouseEnter={() => setHeld(x.key)}
            onMouseLeave={() => setHeld((h) => (h === x.key ? null : h))}
            onClick={() => close(x.key)}
            title="Click to close"
            className="pointer-events-auto cursor-pointer rounded-2xl rounded-br-sm border-2 border-[var(--line)] bg-[var(--panel)] px-3 py-2 text-sm shadow-lg"
            style={{ animation: "ctfade .2s ease-out" }}
          >
            <div>{cards.length ? lead : x.text}</div>
            {cards.length > 0 && (
              <div className="mt-1.5 flex items-end pl-1">
                {cards.map((n, i) => <FanCard key={`${n}-${i}`} name={n} first={i === 0} count={cards.length} />)}
              </div>
            )}
          </div>
        );
      })}
    </div>
    )}
    </>
  );
}

/** "Looking at cards in your library: A, B" → the lead text and the card names it lists (names may hold commas). */
function splitNotice(text: string, names: string[]): { lead: string; cards: string[] } {
  const i = text.lastIndexOf(": ");
  if (i < 0) return { lead: text, cards: [] };
  let tail = text.slice(i + 2);
  const byLength = [...new Set(names)].filter((n) => n.length > 2).sort((a, b) => b.length - a.length);
  const cards: string[] = [];
  while (tail.trim()) {
    tail = tail.replace(/^[\s,]+/, "");
    const n = byLength.find((x) => tail.startsWith(x));
    // Anything after the colon that isn't a card name means this is a sentence, not a list: keep it whole.
    if (!n) return { lead: text, cards: [] };
    cards.push(n);
    tail = tail.slice(n.length);
  }
  return { lead: text.slice(0, i), cards };
}

/** One card of a fanned row: overlaps the one before it, lifts to the front on hover. */
function FanCard({ name, first, count }: { name: string; first: boolean; count: number }) {
  const preview = useCardPreview();
  const src = preview?.images.get(name)?.[0];
  const overlap = count > 6 ? -30 : count > 3 ? -22 : -10;
  return (
    <span
      className="relative inline-block transition-transform hover:z-10 hover:-translate-y-1.5"
      style={{ marginLeft: first ? 0 : overlap }}
      onMouseEnter={(e) => preview?.show(name, e.clientX, e.clientY, e.currentTarget)}
      onMouseMove={(e) => preview?.move(e.clientX, e.clientY)}
      onMouseLeave={preview?.hide}
    >
      <CardImg
        src={src}
        name={name}
        width={52}
        height={72}
        className="h-[72px] w-[52px] rounded-[4px] border border-[var(--line)] object-cover shadow-md"
        fallback={<span className="flex h-[72px] w-[52px] items-center rounded-[4px] border border-[var(--line)] bg-[var(--bg)] p-1 text-[9px] leading-tight">{name}</span>}
      />
    </span>
  );
}

/** A small picture of a card on a choice row; hover it for the full card. */
function Thumb({ name }: { name?: string }) {
  const preview = useCardPreview();
  const img = name ? preview?.images.get(name)?.[0] : undefined;
  if (!name || !img || !preview) return null;
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={img}
      alt={name}
      width={30}
      height={42}
      className="h-[42px] w-[30px] shrink-0 rounded-[3px] border border-[var(--line)] object-cover"
      onMouseEnter={(e) => preview.show(name, e.clientX, e.clientY, e.currentTarget)}
      onMouseMove={(e) => preview.move(e.clientX, e.clientY)}
      onMouseLeave={preview.hide}
    />
  );
}

function AskDialog({ ask, act, coach }: { ask: TableAsk; act: (a: TableAction) => void; coach?: { mill?: MillAdvice; arrange?: ArrangeAdvice } }) {
  const [preset, setPreset] = useState<{ top: number[]; n: number } | undefined>();
  const [picked, setPicked] = useState<number[]>([]);
  const [num, setNum] = useState(String(ask.min ?? ask.initial ?? ""));
  const preview = useCardPreview();
  const answer = (value: string) => act({ kind: "answer", id: ask.id, value });
  const opts = ask.options ?? [];
  const min = ask.min ?? 0;
  const max = ask.max ?? 1;
  const single = ask.kind === "choose" && max === 1;
  const toggle = (i: number) => {
    if (single) return answer(String(i));
    setPicked((xs) => (xs.includes(i) ? xs.filter((x) => x !== i) : ask.kind === "order" || xs.length < max ? [...xs, i] : xs));
  };
  const hover = (name: string) =>
    preview?.images.has(name)
      ? { onMouseEnter: (e: React.MouseEvent) => preview.show(name, e.clientX, e.clientY, e.currentTarget as Element), onMouseMove: (e: React.MouseEvent) => preview.move(e.clientX, e.clientY), onMouseLeave: preview.hide }
      : {};
  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/40 p-4">
      <div role="dialog" aria-modal className="max-h-[85vh] w-[min(560px,100%)] overflow-y-auto rounded-xl border border-[var(--line)] bg-[var(--panel)] p-4 shadow-2xl">
        <h2 className="mb-3 whitespace-pre-line font-semibold">{retraceAsk(ask) ? "Retrace: cast it from your graveyard?" : ask.title}</h2>
        {coach && retraceAsk(ask) && (
          <div className="mb-3 rounded-md border border-[var(--coach)]/50 bg-[var(--coach-soft)] px-3 py-2 text-sm">
            <span className="font-semibold">Coach:</span> pick <b>Retrace – Discard a land card</b> (glowing). Retrace is how a card is cast from your
            graveyard: you pay its mana and discard a land card from your hand. Choose None only if you meant to cast a copy from your hand.
          </div>
        )}
        {coach?.mill && ask.kind === "confirm" && <MillBox advice={coach.mill} />}
        {coach?.arrange && ask.kind === "arrange" && (
          <ArrangeBox
            advice={coach.arrange}
            away={ask.away ?? "bottom"}
            onUse={() => {
              // Map the suggested names back to options, each option used once (two copies of a card are two options).
              const left = [...opts];
              const top = coach.arrange!.top.map((n) => {
                const k = left.findIndex((o) => cardLabel(o.label) === n);
                return k < 0 ? -1 : left.splice(k, 1)[0]!.i;
              }).filter((i) => i >= 0);
              setPreset((p) => ({ top, n: (p?.n ?? 0) + 1 }));
            }}
          />
        )}
        {ask.kind === "confirm" && (
          <div className="flex justify-end gap-2">
            {(() => {
              const pick = coach?.mill && !coach.mill.close ? (coach.mill.mill ? "1" : "0") : undefined;
              const g = (v: string) => (pick === v ? { className: "ct-coach-glow", style: { animation: "ctcoach 1.6s ease-in-out infinite" } } : { className: "", style: undefined });
              return (
                <>
                  <button onClick={() => answer("0")} className={`rounded-md border border-[var(--line)] px-4 py-1.5 ${g("0").className}`} style={g("0").style}>{ask.no ?? "No"}</button>
                  <button onClick={() => answer("1")} className={`rounded-md bg-[var(--accent)] px-4 py-1.5 font-semibold text-[var(--on-accent)] ${g("1").className}`} style={g("1").style}>{ask.yes ?? "Yes"}</button>
                </>
              );
            })()}
          </div>
        )}
        {(ask.kind === "number" || ask.kind === "text") && (
          <form onSubmit={(e) => (e.preventDefault(), answer(num))} className="flex items-center gap-2">
            <input autoFocus value={num} onChange={(e) => setNum(e.target.value)} inputMode={ask.kind === "number" ? "numeric" : "text"} className="w-40 rounded border border-[var(--line)] bg-[var(--bg)] px-2 py-1" />
            {ask.kind === "number" && ask.max !== undefined && <span className="text-xs text-[var(--muted)]">{ask.min ?? 0}–{ask.max}</span>}
            <button className="ml-auto rounded-md bg-[var(--accent)] px-4 py-1.5 font-semibold text-[var(--on-accent)]">OK</button>
          </form>
        )}
        {ask.kind === "arrange" && <ArrangeList ask={ask} answer={answer} hover={hover} preset={preset} />}
        {(ask.kind === "choose" || ask.kind === "order") && (
          <>
            {ask.kind === "order" && <p className="mb-2 text-xs text-[var(--muted)]">Click them in order; the first you click is first. Anything left goes after, in the order shown.</p>}
            {!single && ask.kind === "choose" && <p className="mb-2 text-xs text-[var(--muted)]">Choose {min === max ? min : `${min}–${max}`}.</p>}
            <ul className="space-y-1">
              {opts.map((o) => {
                const pos = picked.indexOf(o.i);
                return (
                  <li key={o.i}>
                    <button
                      onClick={() => toggle(o.i)}
                      {...(o.card !== undefined && !o.name ? hover(o.label.split(" - ")[0]!) : {})}
                      className={`flex w-full items-start gap-2 rounded-md border px-3 py-1.5 text-left text-sm ${pos >= 0 ? "border-[var(--accent)] bg-[var(--accent-soft)]" : "border-[var(--line)] hover:border-[var(--accent)]"} ${coach && retraceAsk(ask) && /^retrace/i.test(o.label) ? "ct-coach-glow" : ""}`}
                      style={coach && retraceAsk(ask) && /^retrace/i.test(o.label) ? { animation: "ctcoach 1.6s ease-in-out infinite" } : undefined}
                    >
                      {!single && <span className="w-5 shrink-0 font-semibold tabular-nums text-[var(--accent)]">{pos >= 0 ? (ask.kind === "order" ? pos + 1 : "✓") : ""}</span>}
                      <Thumb name={o.name} />
                      <span className="whitespace-pre-line">{o.label}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
            {!single && (
              <div className="mt-3 flex justify-end gap-2">
                {picked.length > 0 && <button onClick={() => setPicked([])} className="rounded-md border border-[var(--line)] px-3 py-1.5 text-sm">Clear</button>}
                <button
                  disabled={ask.kind === "choose" && picked.length < min}
                  onClick={() => answer(picked.join(","))}
                  className="rounded-md bg-[var(--accent)] px-4 py-1.5 font-semibold text-[var(--on-accent)] disabled:opacity-40"
                >
                  Done
                </button>
              </div>
            )}
            {single && min === 0 && (
              <div className="mt-3 flex justify-end">
                <button onClick={() => answer("")} className="rounded-md border border-[var(--line)] px-3 py-1.5 text-sm">None</button>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}

const TESTER_COUNTS = [1, 2, 3, 4, 5, 6, 7, 10];

/** Play tester tools: Forge does the rest (untap, upkeep, draw, triggers, counters). */
function TesterBar({ live, act, deckId, tableId }: { live: boolean; act: (a: TableAction) => void; deckId?: number; tableId: number }) {
  const [n, setN] = useState(1);
  const [starting, setStarting] = useState(false);
  const btn = "rounded-md border border-[var(--line)] bg-[var(--bg)] px-2.5 py-1 text-sm hover:border-[var(--accent)] disabled:opacity-40";
  const restart = async () => {
    if (!deckId) return;
    setStarting(true);
    try {
      // End this game first (only two games run at once), then shuffle up a new one.
      await fetch(`/api/table/${tableId}/control`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "stop" }) }).catch(() => {});
      const r = await fetch("/api/table", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ deckIds: [deckId], goldfish: true }) });
      const j = (await r.json()) as { table?: { id: number }; error?: string };
      if (!j.table) throw new Error(j.error ?? "Couldn't start a new game.");
      window.location.assign(`/table/${j.table.id}`);
    } catch (e) {
      alert((e as Error).message);
      setStarting(false);
    }
  };
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-lg border border-[var(--line)] bg-[var(--panel)] px-3 py-1.5" aria-label="Play tester tools">
      <span className="text-[11px] font-semibold uppercase tracking-wide text-[var(--muted)]" title="Your deck against a goldfish that only plays lands. Forge runs every turn step and rule.">Play tester</span>
      <label className="flex items-center gap-1 text-xs text-[var(--muted)]">
        Cards
        <select value={n} onChange={(e) => setN(Number(e.target.value))} className="rounded border border-[var(--line)] bg-[var(--panel)] px-1 py-0.5 text-sm text-[var(--ink)]" aria-label="How many cards">
          {TESTER_COUNTS.map((k) => <option key={k} value={k}>{k}</option>)}
        </select>
      </label>
      <button disabled={!live} onClick={() => act({ kind: "draw", n })} className={btn} title="Draw cards (draw triggers happen)">Draw {n}</button>
      <button disabled={!live} onClick={() => act({ kind: "peek", n })} className={btn} title="Look at the top cards without moving them">Look at top {n}</button>
      <button disabled={!live} onClick={() => act({ kind: "scry", n })} className={btn} title="Keep any on top in any order, the rest go to the bottom">Scry {n}</button>
      <button disabled={!live} onClick={() => act({ kind: "surveil", n })} className={btn} title="Keep any on top in any order, the rest go to your graveyard">Surveil {n}</button>
      <button disabled={!live} onClick={() => act({ kind: "library" })} className={btn} title="Find any card in your library, put it in your hand, then shuffle">Search library</button>
      <button disabled={!live} onClick={() => act({ kind: "shuffle" })} className={btn}>Shuffle</button>
      <button disabled={starting || !deckId} onClick={() => void restart()} className="ml-auto rounded-md bg-[var(--accent)] px-3 py-1 text-sm font-semibold text-[var(--on-accent)] disabled:opacity-50">
        {starting ? "Shuffling…" : "↻ New game"}
      </button>
    </div>
  );
}

/** The top of your library (look) or all of it (search, sorted by name so the order stays hidden). */
function PileDialog({ pile, live, onClose, onTutor }: { pile: { kind: "peek" | "library"; cards: TableCard[] }; live: boolean; onClose: () => void; onTutor: (id: number) => void }) {
  const [q, setQ] = useState("");
  const search = pile.kind === "library";
  const shown = search
    ? [...pile.cards].sort((a, b) => a.name.localeCompare(b.name)).filter((c) => c.name.toLowerCase().includes(q.trim().toLowerCase()))
    : pile.cards;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/40 p-4" onClick={onClose}>
      <div role="dialog" aria-modal aria-label={search ? "Search your library" : "Top of your library"} onClick={(e) => e.stopPropagation()} className="flex max-h-[85vh] w-[min(720px,100%)] flex-col rounded-xl border border-[var(--line)] bg-[var(--panel)] p-4 shadow-2xl">
        <div className="mb-3 flex items-center gap-3">
          <h2 className="font-semibold">{search ? `Search your library (${pile.cards.length} cards)` : `Top ${pile.cards.length} of your library`}</h2>
          <button onClick={onClose} className="ml-auto rounded-md border border-[var(--line)] px-3 py-1 text-sm">Close</button>
        </div>
        {search ? (
          <>
            <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Card name" className="mb-2 rounded border border-[var(--line)] bg-[var(--bg)] px-2 py-1" aria-label="Filter by name" />
            <p className="mb-2 text-xs text-[var(--muted)]">Pick a card to put it into your hand. Your library is shuffled afterwards.</p>
            <ul className="min-h-0 flex-1 space-y-1 overflow-y-auto">
              {shown.map((c) => (
                <li key={c.id}>
                  <button disabled={!live} onClick={() => onTutor(c.id)} className="flex w-full items-center gap-2 rounded-md border border-[var(--line)] px-3 py-1.5 text-left text-sm hover:border-[var(--accent)] disabled:opacity-50">
                    <span className="truncate">{c.name}</span>
                    {c.land && <span className="ml-auto text-xs text-[var(--muted)]">land</span>}
                  </button>
                </li>
              ))}
              {!shown.length && <li className="text-sm text-[var(--muted)]">No card by that name in your library.</li>}
            </ul>
          </>
        ) : (
          <>
            <p className="mb-2 text-xs text-[var(--muted)]">Left is the top card. Nothing moved.</p>
            <div className="flex flex-wrap gap-2 overflow-y-auto">
              {shown.map((c, i) => (
                <div key={c.id} className="flex flex-col items-center gap-1">
                  <CardTile card={c} size="lg" fly={false} />
                  <span className="text-xs tabular-nums text-[var(--muted)]">{i + 1}</span>
                </div>
              ))}
              {!shown.length && <span className="text-sm text-[var(--muted)]">Your library is empty.</span>}
            </div>
          </>
        )}
      </div>
    </div>
  );
}

/** Scry and surveil: each card stays on top (in the order you keep them) or goes away. */
function ArrangeList({ ask, answer, hover, preset }: { ask: TableAsk; answer: (value: string) => void; hover: (name: string) => object; preset?: { top: number[]; n: number } }) {
  const opts = ask.options ?? [];
  const [top, setTop] = useState<number[]>(() => opts.map((o) => o.i));
  // "Set it up" from the suggestion: arrange the list as suggested; you still press Done.
  useEffect(() => {
    if (preset) setTop(preset.top);
  }, [preset]);
  const away = opts.map((o) => o.i).filter((i) => !top.includes(i));
  const awayLabel = ask.away === "graveyard" ? "Graveyard" : "Bottom";
  const label = (i: number) => opts.find((o) => o.i === i)?.label ?? "";
  const move = (i: number, d: number) =>
    setTop((xs) => {
      const k = xs.indexOf(i);
      const j = k + d;
      if (k < 0 || j < 0 || j >= xs.length) return xs;
      const out = [...xs];
      [out[k], out[j]] = [out[j]!, out[k]!];
      return out;
    });
  const row = "flex items-center gap-2 rounded-md border border-[var(--line)] px-3 py-1.5 text-sm";
  const small = "rounded border border-[var(--line)] px-2 py-0.5 text-xs hover:border-[var(--accent)] disabled:opacity-30";
  return (
    <div className="space-y-3">
      <div>
        <div className="mb-1 text-xs font-semibold uppercase tracking-wide text-[var(--muted)]">On top (1 is drawn first)</div>
        <ul className="space-y-1">
          {top.map((i, k) => (
            <li key={i} className={row}>
              <span className="w-5 font-semibold tabular-nums text-[var(--accent)]">{k + 1}</span>
              <span className="min-w-0 flex-1 truncate" {...hover(label(i))}>{label(i)}</span>
              <button onClick={() => move(i, -1)} disabled={k === 0} className={small} aria-label={`Move ${label(i)} up`}>↑</button>
              <button onClick={() => move(i, 1)} disabled={k === top.length - 1} className={small} aria-label={`Move ${label(i)} down`}>↓</button>
              <button onClick={() => setTop((xs) => xs.filter((x) => x !== i))} className={small}>{awayLabel} →</button>
            </li>
          ))}
          {!top.length && <li className="text-sm text-[var(--muted)]">Nothing stays on top.</li>}
        </ul>
      </div>
      <div>
        <div className="mb-1 text-xs font-semibold uppercase tracking-wide text-[var(--muted)]">{ask.away === "graveyard" ? "To your graveyard" : "To the bottom"}</div>
        <ul className="space-y-1">
          {away.map((i) => (
            <li key={i} className={row}>
              <span className="min-w-0 flex-1 truncate" {...hover(label(i))}>{label(i)}</span>
              <button onClick={() => setTop((xs) => [...xs, i])} className={small}>← Top</button>
            </li>
          ))}
          {!away.length && <li className="text-sm text-[var(--muted)]">None.</li>}
        </ul>
      </div>
      <div className="flex justify-end">
        <button onClick={() => answer(`${top.join(",")}|${away.join(",")}`)} className="rounded-md bg-[var(--accent)] px-4 py-1.5 font-semibold text-[var(--on-accent)]">Done</button>
      </div>
    </div>
  );
}

/** A card's name from a question option's label (Forge may add an id or details after it). */
function cardLabel(label: string): string {
  return label.split(" - ")[0]!.replace(/\s*\(\d+\)$/, "").trim();
}
