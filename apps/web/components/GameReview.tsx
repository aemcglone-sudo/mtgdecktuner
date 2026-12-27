"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { type Advice, type AttackAdvice, type BlockAdvice, type GamePlan, type GameRecord, type GameReview, type KeepAdvice, type MillAdvice, type ShockAdvice, reviewGame } from "@commander-tuner/core";
import type { TableAction, TablePrompt, TableState } from "@/lib/table";
import { CoachTag, adviceSteps } from "./PlayAdvice";

type Pair = GameRecord["blocks"][number]["coach"]["pairs"][number];

/** What the recorder keeps while the game runs. Plain data, so it survives a page reload (session storage). */
interface Tape {
  myTurns: number;
  lastTurn: number;
  log: string[];
  keeps: GameRecord["keeps"];
  plays: Array<GameRecord["plays"][number] & { captured: boolean }>;
  attacks: Array<GameRecord["attacks"][number] & { at: number }>;
  blocks: Array<GameRecord["blocks"][number] & { at: number }>;
  mills: GameRecord["mills"];
  shocks: NonNullable<GameRecord["shocks"]>;
  cast: GameRecord["cast"];
  drawn: string[];
  life: GameRecord["life"];
}

const blank = (): Tape => ({ myTurns: 0, lastTurn: -1, log: [], keeps: [], plays: [], attacks: [], blocks: [], mills: [], shocks: [], cast: [], drawn: [], life: [] });

/** Forge sends the last 60 log lines each time: add only the ones after the overlap with what we have. */
function newLines(have: string[], got: string[]): string[] {
  for (let k = Math.min(have.length, got.length); k > 0; k--) {
    let same = true;
    for (let i = 0; i < k; i++) if (have[have.length - k + i] !== got[i]) { same = false; break; }
    if (same) return got.slice(k);
  }
  return got;
}

const CAST = /^You (?:cast|casts) (.+?)(?: targeting .*)?\.?$/;
const PLAYED = /^You (?:played|plays) (.+?)\.?$/;

/**
 * Records the game for the review: each time the Coach advises (keep, plays, attack, block, mill), what it said, and
 * what you then did. Call `onAct` with every action you send so keep and mill answers are seen.
 */
export function useGameRecorder(o: {
  /** One game, uniquely: the table id plus when it started (table ids start again at 1 when the app restarts). */
  game: string | undefined;
  state: TableState | null;
  prompt: TablePrompt | null;
  you: number | undefined;
  advice?: Advice;
  keep?: KeepAdvice;
  mill?: MillAdvice;
  shock?: { land: string; advice: ShockAdvice };
  attack?: AttackAdvice;
  block?: BlockAdvice;
}) {
  const key = o.game ? `ct-review-${o.game}` : undefined;
  const tape = useRef<Tape>(blank());
  const loaded = useRef<string | undefined>(undefined);
  if (key && loaded.current !== key && typeof window !== "undefined") {
    // A new game starts from a blank tape: never from another game's (an earlier table with the same number).
    loaded.current = key;
    tape.current = blank();
    try {
      for (let i = sessionStorage.length - 1; i >= 0; i--) {
        const k = sessionStorage.key(i);
        if (k?.startsWith("ct-review-") && k !== key) sessionStorage.removeItem(k);
      }
      const s = sessionStorage.getItem(key);
      if (s) tape.current = { ...blank(), ...(JSON.parse(s) as Tape) };
    } catch {
      /* private mode: record in memory only */
    }
  }
  const save = () => {
    if (!key) return;
    try {
      sessionStorage.setItem(key, JSON.stringify(tape.current));
    } catch {
      /* ignore */
    }
  };
  const t = tape.current;
  const turnEntry = (n: number) => {
    let e = t.plays.find((p) => p.turn === n);
    if (!e) {
      e = { turn: n, suggested: [], summary: "", played: [], landInHand: false, landPlayed: false, captured: false };
      t.plays.push(e);
    }
    return e;
  };

  // Each new state: turns, your plays from the log, cards seen in hand, and what actually attacked or blocked.
  useEffect(() => {
    const s = o.state;
    if (!s || o.you == null || !key) return;
    const me = s.players.find((p) => p.id === o.you);
    if (!me) return;
    if (s.turn !== t.lastTurn && s.turn >= 1) {
      // The turn before is over: who died in its combat, and your life after it.
      const alive = new Set(me.battlefield.map((c) => c.id));
      for (const a of t.attacks) if (a.at === t.lastTurn) a.died = a.you.names.filter((_, i) => !alive.has(a.you.ids[i]!));
      for (const b of t.blocks) {
        if (b.at !== t.lastTurn) continue;
        b.lifeAfter = me.life;
        b.died = b.you.pairs.filter((p) => !alive.has(p.blockerId)).map((p) => p.blocker);
      }
      if (t.lastTurn >= 1) {
        const turn = Math.max(1, t.myTurns);
        t.life = [...t.life.filter((x) => x.turn !== turn), { turn, life: me.life }];
      }
      t.lastTurn = s.turn;
      if (s.activePlayer === o.you) t.myTurns++;
    }
    const mine = s.activePlayer === o.you;
    for (const line of newLines(t.log, s.log)) {
      const c = CAST.exec(line);
      const p = PLAYED.exec(line);
      const name = c?.[1] ?? p?.[1];
      if (!name || !mine) continue;
      t.cast.push({ turn: t.myTurns, name });
      const e = turnEntry(t.myTurns);
      e.played.push(name);
      if (p) e.landPlayed = true;
    }
    t.log = [...t.log, ...newLines(t.log, s.log)].slice(-400);
    for (const c of me.hand) if (!t.drawn.includes(c.name)) t.drawn.push(c.name);
    // A land drop was there to make: your main phase, a land in hand, none played yet.
    if (mine && /main/i.test(s.phase ?? "") && (me.landsPlayed ?? 0) === 0 && me.hand.some((c) => c.land) && t.myTurns >= 1) turnEntry(t.myTurns).landInHand = true;
    if (mine) {
      const a = t.attacks.find((x) => x.at === s.turn);
      // The latest attackers seen (you can click one in and out while declaring); the flags clear after combat.
      const now = me.battlefield.filter((c) => c.attacking);
      if (a && now.length) a.you = { ids: now.map((c) => c.id), names: now.map((c) => c.name) };
    } else {
      const b = t.blocks.find((x) => x.at === s.turn);
      if (b) {
        const names = new Map(s.players.flatMap((p) => p.battlefield.map((c) => [c.id, c.name] as const)));
        const now = me.battlefield.flatMap((c) => (c.blocking ?? []).map((aid) => ({ blocker: c.name, attacker: names.get(aid) ?? "?", blockerId: c.id, attackerId: aid })));
        if (now.length) b.you = { pairs: now };
      }
    }
    save();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [o.state]);

  // The Coach's first suggestion of your turn, attack and block advice as they come up.
  useEffect(() => {
    const s = o.state;
    if (!s || o.you == null) return;
    if (o.advice && s.activePlayer === o.you && t.myTurns >= 1) {
      // The first suggestion of the turn that names a play (the very first can come before anything is playable).
      const e = turnEntry(t.myTurns);
      const steps = adviceSteps(o.advice).map((x) => x.name);
      if (!e.captured && steps.length) {
        e.captured = true;
        e.suggested = steps;
        e.summary = o.advice.summary;
      }
    }
    if (o.attack && !t.attacks.some((a) => a.at === s.turn)) {
      t.attacks.push({
        at: s.turn,
        turn: Math.max(1, t.myTurns),
        coach: { names: o.attack.attack.map((x) => x.name), ids: o.attack.attack.map((x) => x.id), target: o.attack.target?.name, headline: o.attack.headline, lethal: o.attack.lethal },
        you: { names: [], ids: [] },
        died: [],
      });
    }
    if (o.block && !t.blocks.some((b) => b.at === s.turn)) {
      const me = s.players.find((p) => p.id === o.you);
      const pairs: Pair[] = o.block.blocks.map((b) => ({ blocker: b.blocker.name, attacker: b.attacker.name, blockerId: b.blocker.id, attackerId: b.attacker.id }));
      t.blocks.push({
        at: s.turn,
        turn: Math.max(1, t.myTurns),
        coach: { pairs, headline: o.block.headline, damage: o.block.damage, dead: !!o.block.dead },
        you: { pairs: [] },
        lifeBefore: me?.life ?? 0,
        lifeAfter: me?.life ?? 0,
        died: [],
      });
    }
    save();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [o.advice, o.attack, o.block]);

  /** Every action you send: catches the keep/mulligan and mill answers. */
  const onAct = (a: TableAction) => {
    const yes = a.kind === "ok" || (a.kind === "answer" && a.value === "1");
    const no = a.kind === "cancel" || (a.kind === "answer" && a.value === "0");
    if (!yes && !no) return;
    if (o.keep && (a.kind === "ok" || a.kind === "cancel")) {
      const why = o.keep.reasons.find((r) => r.tone !== "info")?.text ?? o.keep.headline;
      t.keeps.push({ mulligans: t.keeps.length, coach: o.keep.keep ? "keep" : "mulligan", close: o.keep.close, why, you: yes ? "keep" : "mulligan" });
    } else if (o.shock && (a.kind === "ok" || a.kind === "cancel")) {
      t.shocks.push({ turn: Math.max(1, t.myTurns), land: o.shock.land, coach: o.shock.advice.close ? null : o.shock.advice.pay, headline: o.shock.advice.headline, you: yes });
    } else if (o.mill) {
      t.mills.push({ turn: Math.max(1, t.myTurns), coach: o.mill.close ? null : o.mill.mill, headline: o.mill.headline, you: yes });
    } else return;
    save();
  };

  /** The record so far, for the review. */
  const record = (won: boolean | null, plan?: GamePlan): GameRecord => {
    const main = plan?.plans[0];
    return {
      won,
      turns: t.myTurns,
      keeps: t.keeps,
      plays: t.plays.map(({ captured: _c, ...p }) => p),
      attacks: t.attacks.map(({ at: _a, ...a }) => a),
      blocks: t.blocks.map(({ at: _a, ...b }) => b),
      mills: t.mills,
      shocks: t.shocks,
      cast: t.cast,
      drawn: t.drawn,
      life: t.life,
      plan: main && plan ? { title: main.title, keyCards: main.keyCards, finishers: main.finishers, commanders: plan.commanders.map((c) => ({ name: c.name, mv: c.mv })) } : undefined,
    };
  };
  return { onAct, record };
}

const KIND: Record<GameReview["items"][number]["kind"], string> = { keep: "Opening hand", plays: "Plays", attack: "Attack", block: "Blocks", mill: "Mill", shock: "Shockland" };

/** The after-game review, in the Coach's colors. */
export function GameReviewView({ review, deckHref }: { review: GameReview; deckHref?: string }) {
  const [all, setAll] = useState(false);
  const [open, setOpen] = useState(true);
  const shown = useMemo(() => (all ? review.items : review.items.filter((i) => !i.agree)), [all, review.items]);
  const pct = review.total ? Math.round((review.agreed / review.total) * 100) : 0;
  return (
    <section className="rounded-lg border-2 border-[var(--coach)] bg-[var(--coach-soft)] px-3 py-2" aria-label="Game review">
      <div className="flex flex-wrap items-center gap-2">
        <CoachTag />
        <h2 className="text-sm font-semibold">Game review</h2>
        <button onClick={() => setOpen(!open)} className="ml-auto text-xs text-[var(--coach)] hover:underline">{open ? "Hide" : "Show the review"}</button>
      </div>
      <p className="mt-1 text-sm font-medium">{review.headline}</p>
      {open && (
        <div className="mt-2 max-h-[28vh] space-y-3 overflow-y-auto pr-1 text-sm">
          <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
            <div>
              <h3 className="text-xs font-semibold uppercase tracking-wide text-[var(--muted)]">Next game, try this</h3>
              <ol className="mt-1 list-decimal space-y-1 pl-5">
                {review.lessons.map((l, i) => <li key={i}>{l}</li>)}
              </ol>
            </div>
            <div className="space-y-2">
              {review.total > 0 && (
                <div>
                  <div className="flex items-baseline justify-between text-xs"><span className="font-semibold uppercase tracking-wide text-[var(--muted)]">Matched the Coach</span><span className="tabular-nums">{review.agreed} of {review.total}</span></div>
                  <div className="mt-1 h-2 overflow-hidden rounded-full bg-[var(--panel)]" role="img" aria-label={`${pct}% of decisions matched the Coach`}>
                    <div className="h-full rounded-full bg-[var(--coach)]" style={{ width: `${pct}%` }} />
                  </div>
                </div>
              )}
              <div className="text-xs">
                <span className="font-semibold uppercase tracking-wide text-[var(--muted)]">Land drops</span>{" "}
                {review.landDrops.made} made{review.landDrops.missed.length ? `, missed on turn ${review.landDrops.missed.join(", ")}` : ", none missed"}
              </div>
              {review.plan && (
                <div className="text-xs">
                  <div className="font-semibold uppercase tracking-wide text-[var(--muted)]">Plan: {review.plan.title}</div>
                  <ul className="mt-1 flex flex-wrap gap-1">
                    {review.plan.commanders.map((c) => (
                      <li key={c.name} className="rounded border border-[var(--line)] bg-[var(--panel)] px-1.5 py-0.5">
                        <span className="font-semibold">{c.name}</span> {c.turn !== undefined ? `· cast turn ${c.turn}` : "· never cast"}
                      </li>
                    ))}
                    {review.plan.cards.filter((c) => c.status !== "unseen").map((c) => (
                      <li key={c.name} className="rounded border border-[var(--line)] bg-[var(--panel)] px-1.5 py-0.5" style={c.status === "unseen" ? { opacity: 0.6 } : undefined}>
                        {c.name}{c.finisher ? " (finisher)" : ""} · {c.status === "cast" ? `cast turn ${c.turn}` : c.status === "drawn" ? <span style={{ color: "var(--warn)" }}>in hand, not cast</span> : "not drawn"}
                      </li>
                    ))}
                  </ul>
                  {review.plan.cards.some((c) => c.status === "unseen") && (
                    <p className="mt-1 text-[var(--muted)]">
                      Not drawn: {review.plan.cards.filter((c) => c.status === "unseen").length} other key cards
                      {review.plan.cards.some((c) => c.status === "unseen" && c.finisher) && ` (finishers: ${review.plan.cards.filter((c) => c.status === "unseen" && c.finisher).map((c) => c.name).join(", ")})`}.
                    </p>
                  )}
                </div>
              )}
            </div>
          </div>
          <div>
            <div className="flex items-baseline gap-2">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-[var(--muted)]">{all ? "Every decision" : "Where you and the Coach differed"}</h3>
              {review.total > 0 && (
                <button onClick={() => setAll(!all)} className="text-xs text-[var(--coach)] hover:underline">{all ? "Only the differences" : `Show all ${review.total}`}</button>
              )}
            </div>
            {shown.length ? (
              <div className="overflow-x-auto">
              <table className="mt-1 w-full min-w-[36rem] text-left text-xs">
                <thead className="text-[var(--muted)]">
                  <tr><th className="py-0.5 pr-2 font-medium">Turn</th><th className="pr-2 font-medium">Decision</th><th className="pr-2 font-medium">The Coach</th><th className="pr-2 font-medium">You</th><th className="font-medium">What happened</th></tr>
                </thead>
                <tbody>
                  {shown.map((i, k) => (
                    <tr key={k} className="border-t border-[var(--coach)]/20 align-top">
                      <td className="py-1 pr-2 tabular-nums">{i.turn || "—"}</td>
                      <td className="pr-2 whitespace-nowrap">{KIND[i.kind]}</td>
                      <td className="pr-2">{i.coach}</td>
                      <td className="pr-2"><span aria-hidden style={{ color: i.agree ? "var(--ok)" : "var(--warn)" }}>{i.agree ? "✓ " : "≠ "}</span>{i.you}</td>
                      <td className="text-[var(--muted)]">{i.outcome ?? (i.agree ? "Same as the Coach." : "")}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              </div>
            ) : (
              <p className="mt-1 text-xs text-[var(--muted)]">{review.total ? "None: you made the same call as the Coach every time." : "The Coach had nothing to compare this game."}</p>
            )}
          </div>
          <p className="text-[11px] text-[var(--muted)]">
            The Coach can't see hidden cards or combat tricks, so a difference isn't always a mistake: check what happened next.{deckHref && <> <a href={deckHref} className="text-[var(--coach)] hover:underline">Back to the deck</a></>}
          </p>
        </div>
      )}
    </section>
  );
}
