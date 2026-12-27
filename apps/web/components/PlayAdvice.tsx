"use client";

import { useEffect, useState } from "react";
import { type Advice, type AdviceCard, type ArrangeAdvice, type AttackAdvice, type AuditReport, type BlockAdvice, type KeepAdvice, type MillAdvice, type ResolvedEntry, type ShockAdvice, type SylvanAdvice, castableCost } from "@commander-tuner/core";

/** The deck's cards as the play advisor reads them (cost, types, text, mana, roles). Keyed by full name and front face. */
export function adviceCards(entries: ResolvedEntry[], audit?: AuditReport): Map<string, AdviceCard> {
  const roles = new Map((audit?.cards ?? []).map((c) => [c.name, c.classification.roles]));
  const m = new Map<string, AdviceCard>();
  for (const e of entries) {
    if (!e.card) continue;
    const c = e.card;
    const a: AdviceCard = {
      name: c.name,
      manaCost: castableCost(c),
      mv: c.cmc,
      typeLine: c.faces[0]?.typeLine ?? c.typeLine,
      oracleText: c.faces[0]?.oracleText ?? c.oracleText,
      producedMana: c.producedMana,
      roles: roles.get(c.name) ?? [],
    };
    m.set(c.name, a);
    if (c.faces[0] && c.faces[0].name !== c.name) m.set(c.faces[0].name, { ...a, name: c.faces[0].name });
  }
  return m;
}

/** Hints on or off, remembered in this browser. */
export function useHints(): [boolean, (on: boolean) => void] {
  const [on, setOn] = useState(true);
  useEffect(() => {
    try {
      if (localStorage.getItem("ct-hints") === "off") setOn(false);
    } catch {
      /* default on */
    }
  }, []);
  return [
    on,
    (v: boolean) => {
      setOn(v);
      try {
        localStorage.setItem("ct-hints", v ? "on" : "off");
      } catch {
        /* not remembered */
      }
    },
  ];
}

/** Every piece of advice sits in one of these: the same color and "Coach" label everywhere, so it's easy to find. */
export function CoachFrame({ children, right, className = "" }: { children: React.ReactNode; right?: React.ReactNode; className?: string }) {
  return (
    <div className={`rounded-lg border-2 border-[var(--coach)] bg-[var(--coach-soft)] px-3 py-2 ${className}`} role="region" aria-label="Coach">
      <div className="mb-1 flex items-center gap-2">
        <CoachTag />
        <div className="ml-auto">{right}</div>
      </div>
      {children}
    </div>
  );
}

/** The "Coach" label, also used on the cards it points at. */
export function CoachTag({ n }: { n?: number }) {
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-[var(--coach)] px-2 py-0.5 text-[11px] font-bold uppercase tracking-wide text-white">
      <svg width="11" height="11" viewBox="0 0 24 24" fill="currentColor" aria-hidden>
        <path d="M9 21h6v-1.5H9V21zm3-19a7 7 0 0 0-4 12.74V17a1 1 0 0 0 1 1h6a1 1 0 0 0 1-1v-2.26A7 7 0 0 0 12 2z" />
      </svg>
      {n === undefined ? "Coach" : n}
    </span>
  );
}

/** The plays in order, as the cards on the table are numbered: lands first, then spells, then lands after. */
export function adviceSteps(advice: Advice): Array<{ name: string; why: string; land: boolean; fromTop?: boolean; fromExile?: boolean; fromCommand?: boolean; fromGrave?: boolean; afterCasts?: boolean }> {
  type Step = { name: string; why: string; land: boolean; fromTop?: boolean; fromExile?: boolean; fromCommand?: boolean; fromGrave?: boolean; afterCasts?: boolean };
  const land = (l: Advice["lands"][number]): Step => ({ name: l.name, why: l.why, land: true, fromTop: l.fromTop, fromExile: l.fromExile, afterCasts: l.afterCasts });
  const out: Step[] = advice.lands.filter((l) => !l.afterCasts && !l.afterCast).map(land);
  for (const c of advice.casts) {
    out.push({ name: c.name, why: c.why, land: false, fromTop: c.fromTop, fromExile: c.fromExile, fromCommand: c.fromCommand, fromGrave: c.fromGrave });
    // A land played right after this spell (its landfall triggers on it).
    out.push(...advice.lands.filter((l) => l.afterCast === c.name && !l.afterCasts).map(land));
  }
  out.push(...advice.lands.filter((l) => l.afterCasts).map(land));
  return out;
}

/** A numbered step chip, matching the number on the card. */
function Step({ n }: { n: number }) {
  return <span className="mr-1 inline-flex h-4 w-4 items-center justify-center rounded-full bg-[var(--coach)] text-[10px] font-bold text-white tabular-nums">{n}</span>;
}

/** "Suggested play": the advisor's plan for this turn, with the reason for each card. */
export function AdviceBox({ advice, onDo, compact }: { advice: Advice; onDo?: () => void; compact?: boolean }) {
  const [more, setMore] = useState(false);
  const has = advice.lands.length > 0 || advice.casts.length > 0;
  return (
    <div className="space-y-1.5 text-sm" aria-label="Suggested play">
      <div className="flex items-start gap-2">
        <p className="min-w-0 flex-1 font-medium">{advice.summary}</p>
        {onDo && has && (
          <button onClick={onDo} className="shrink-0 rounded-md bg-[var(--accent)] px-2.5 py-0.5 text-xs font-semibold text-[var(--on-accent)]">
            Play this
          </button>
        )}
      </div>
      {has && (
        <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs" aria-label="Plays in order">
          {adviceSteps(advice).map((st, i) => (
            <span key={i} className="inline-flex items-center font-semibold">
              <Step n={i + 1} />
              {st.name}
              {st.fromCommand ? <span className="ml-1 font-normal text-[var(--muted)]">(command zone)</span> : st.fromGrave ? <span className="ml-1 font-normal text-[var(--muted)]">(graveyard, retrace)</span> : st.fromTop ? <span className="ml-1 font-normal text-[var(--muted)]">(top of library)</span> : st.fromExile ? <span className="ml-1 font-normal text-[var(--muted)]">(exile)</span> : null}
            </span>
          ))}
        </div>
      )}
      {!compact && (
        <ul className="space-y-1 text-xs text-[var(--muted)]">
          {adviceSteps(advice).map((st, i) => (
            <li key={st.name + i}>
              <Step n={i + 1} />
              <span className="font-semibold text-[var(--ink)]">
                {st.land ? (st.afterCasts ? "Then land" : "Land") : st.name}
                {st.fromCommand ? " (command zone)" : st.fromGrave ? " (graveyard, retrace)" : st.fromTop ? " (top of library)" : st.fromExile ? " (exile)" : ""}:
              </span>{" "}
              {st.why}
            </li>
          ))}
          {advice.hold.map((h) => <li key={h.name}><span className="font-semibold text-[var(--ink)]">Hold:</span> {h.why}</li>)}
        </ul>
      )}
      {advice.waiting.length > 0 && (
        <div className="text-xs">
          <button onClick={() => setMore(!more)} className="text-[var(--accent)] hover:underline" aria-expanded={more}>
            {more ? "Hide" : "Why not"} the other {advice.waiting.length} card{advice.waiting.length === 1 ? "" : "s"}
          </button>
          {more && (
            <ul className="mt-1 space-y-0.5 text-[var(--muted)]">
              {advice.waiting.map((w) => <li key={w.name}><span className="text-[var(--ink)]">{w.name}</span>: {w.why}</li>)}
            </ul>
          )}
        </div>
      )}
      <p className="text-[11px] text-[var(--muted)]">
        {advice.manaAvailable} mana available{advice.manaUsed ? `, ${advice.manaUsed} used` : ""}. Rules of thumb (ramp early, commander on curve, then draw and threats, hold
        interaction); it can&apos;t see opponents&apos; boards.
      </p>
    </div>
  );
}

const TONE = { good: { mark: "+", color: "var(--ok)" }, bad: { mark: "−", color: "var(--bad)" }, info: { mark: "·", color: "var(--muted)" } } as const;

/** "Keep or mulligan?": the verdict, the reasons for and against, and turns 1–3 if you keep. */
export function KeepBox({ advice, compact }: { advice: KeepAdvice; compact?: boolean }) {
  const [open, setOpen] = useState(!compact);
  return (
    <div className="space-y-1.5 text-sm" aria-label="Keep or mulligan">
      <p className="font-semibold" style={{ color: advice.keep ? "var(--ok)" : "var(--bad)" }}>
        {advice.headline}
        {compact && (
          <button onClick={() => setOpen(!open)} className="ml-2 text-xs font-normal text-[var(--accent)] hover:underline" aria-expanded={open}>
            {open ? "Hide why" : "Why"}
          </button>
        )}
      </p>
      {open && (
        <>
          <ul className="space-y-0.5 text-xs">
            {advice.reasons.map((r, i) => (
              <li key={i} className="flex gap-1.5">
                <span className="w-3 shrink-0 text-center font-bold" style={{ color: TONE[r.tone].color }} aria-label={r.tone === "good" ? "For keeping" : r.tone === "bad" ? "Against keeping" : undefined}>
                  {TONE[r.tone].mark}
                </span>
                <span className={r.tone === "info" ? "text-[var(--muted)]" : ""}>{r.text}</span>
              </li>
            ))}
          </ul>
          <div className="text-xs text-[var(--muted)]">If you keep and draw nothing useful:</div>
          <ol className="space-y-0.5 text-xs">
            {advice.plan.map((p) => (
              <li key={p.turn}>
                <span className="font-semibold">Turn {p.turn}:</span> {p.summary}
              </li>
            ))}
          </ol>
        </>
      )}
    </div>
  );
}

/** "Should I mill?" advice, shown in the question dialog. Good marks argue for milling. */
export function MillBox({ advice, bare, early }: { advice: MillAdvice; bare?: boolean; early?: boolean }) {
  const body = (
    <div className="space-y-1.5 text-sm" aria-label="Mill or not">
      <p className="font-semibold" style={{ color: advice.close ? "var(--ink)" : advice.mill ? "var(--ok)" : "var(--bad)" }}>
        {advice.headline}
        {!advice.close && <span className="font-normal text-[var(--muted)]">{early ? ` Answer ${advice.mill ? "Yes" : "No"} when asked.` : ` The ${advice.mill ? "Yes" : "No"} button is glowing.`}</span>}
      </p>
      <ReasonList reasons={advice.reasons} good="For milling" bad="Against milling" />
    </div>
  );
  // Inside the table's Coach box it's already framed; in a dialog it brings its own frame.
  return bare ? body : <CoachFrame className="mb-3">{body}</CoachFrame>;
}

/** Shockland: pay 2 life to have it untapped, or let it enter tapped. */
export function ShockBox({ land, advice }: { land: string; advice: ShockAdvice }) {
  return (
    <div className="space-y-1 text-sm" aria-label="Pay 2 life or not">
      <p className="font-semibold" style={{ color: advice.close ? "var(--ink)" : advice.pay ? "var(--ok)" : "var(--bad)" }}>
        {land}: {advice.headline}
        {!advice.close && <span className="font-normal text-[var(--muted)]"> The {advice.pay ? "Yes" : "No"} button is glowing.</span>}
      </p>
      <ul className="list-disc space-y-0.5 pl-5 text-xs text-[var(--muted)]">
        {advice.reasons.map((r, i) => <li key={i}>{r}</li>)}
      </ul>
    </div>
  );
}

/** One Sylvan Library step, as Forge asks it. */
export type SylvanStep =
  | { step: "draw"; draw: { draw: boolean; headline: string; reasons: Array<{ tone: string; text: string }> } }
  | { step: "choose" | "order" | "pay" | "back"; advice?: SylvanAdvice; n?: number; pay?: boolean; pick?: string };

/** Sylvan Library, walked through Forge's questions: draw two, choose two, pay 4 life or put back, and in what order. */
export function SylvanBox({ s }: { s: SylvanStep }) {
  const a = s.step === "draw" ? undefined : s.advice;
  const n = s.step === "draw" ? 0 : (s.n ?? 0);
  const steps = [
    ["draw", "Draw 2 more?"],
    ["choose", "Choose 2 to pay for or put back"],
    ["pay", "Pay 4 life? (asked once per card)"],
    ["back", "Put back on top"],
  ] as const;
  const at = s.step === "order" ? 1 : steps.findIndex(([k]) => k === s.step);
  const now =
    s.step === "draw"
      ? s.draw.headline
      : !a
        ? "Sylvan Library: follow Forge's questions below."
        : s.step === "choose"
          ? a.choose.includes(a.keep)
            ? `Select ${a.choose.map((x) => (x === a.keep ? `one ${x}` : x)).join(" and ")} (the numbered cards). That keeps the other ${a.keep} for free.`
            : `Select ${a.choose.join(" and ")} (the numbered cards). That keeps ${a.keep} for free.`
          : s.step === "order"
            ? `Any order works: Forge asks about paying next, then which card goes back.`
            : s.step === "pay"
              ? s.pay
                ? `Yes: pay 4 life${a.pay.length === 2 ? (n === 0 ? " (1 of 2)" : " (2 of 2)") : ""} to keep ${a.pay[n] ?? a.pay[0]}.`
                : a.pay.length
                  ? `No: you've paid for ${a.pay.join(" and ")}; ${a.back.join(" and ")} goes back.`
                  : `No: put it back instead of paying 4 life.`
              : s.pick
                ? `Put back ${s.pick} (numbered)${a.back.length === 2 && s.pick === a.back[0] ? `; ${a.back[1] === a.back[0] ? "the other one" : a.back[1]} goes back after it and ends up on top as your next draw` : ""}.`
                : "Put back the card you need least.";
  const yesNo = s.step === "draw" ? s.draw.draw : s.step === "pay" && a ? !!s.pay : undefined;
  return (
    <div className="space-y-1.5 text-sm" aria-label="Sylvan Library advice">
      <ol className="flex flex-wrap gap-1 text-[11px]">
        {steps.map(([k, label], i) => (
          <li key={k} className={`rounded px-1.5 py-0.5 ${i === at ? "bg-[var(--coach)] font-semibold text-white" : i < at ? "text-[var(--muted)] line-through" : "text-[var(--muted)]"}`}>
            {i + 1}. {label}
          </li>
        ))}
      </ol>
      <p className="font-semibold">
        {now}
        {yesNo !== undefined && <span className="font-normal text-[var(--muted)]"> The {yesNo ? "Yes" : "No"} button is glowing.</span>}
      </p>
      {a && (
        <>
          <p className="text-xs"><span className="font-semibold">Plan:</span> {a.headline}</p>
          <ul className="list-disc space-y-0.5 pl-5 text-xs text-[var(--muted)]">
            {a.reasons.map((r, i) => <li key={i} style={{ color: r.tone === "bad" ? "var(--bad)" : undefined }}>{r.text}</li>)}
          </ul>
          <details className="text-xs">
            <summary className="cursor-pointer text-[var(--muted)]">Why each card</summary>
            {Object.entries(a.why).map(([name, rs]) => (
              <div key={name} className="mt-1">
                <span className="font-semibold">{name}</span>{" "}
                <span className="text-[var(--muted)]">→ {name === a.keep ? "keep (free)" : a.pay.includes(name) ? "pay 4 life" : "put back"}</span>
                <ul className="list-disc pl-5 text-[var(--muted)]">{rs.map((r, i) => <li key={i}>{r.text}</li>)}</ul>
              </div>
            ))}
          </details>
        </>
      )}
      {s.step === "draw" && (
        <ul className="list-disc space-y-0.5 pl-5 text-xs text-[var(--muted)]">
          {s.draw.reasons.map((r, i) => <li key={i}>{r.text}</li>)}
        </ul>
      )}
    </div>
  );
}

/** Surveil or scry advice: which cards to keep on top and which to send away. */
export function ArrangeBox({ advice, away, onUse }: { advice: ArrangeAdvice; away: "graveyard" | "bottom"; onUse?: () => void }) {
  return (
    <CoachFrame className="mb-3">
    <div className="space-y-1.5 text-sm" aria-label="Surveil or scry advice">
      <p className="font-semibold">
        {advice.headline}
        {onUse && (
          <button onClick={onUse} className="ml-2 rounded bg-[var(--coach)] px-2 py-0.5 text-xs font-semibold text-white">
            Set it up
          </button>
        )}
      </p>
      {Object.entries(advice.why).map(([name, reasons]) => (
        <div key={name}>
          <div className="text-xs font-semibold">
            {name} <span className="font-normal text-[var(--muted)]">→ {advice.away.includes(name) ? (away === "graveyard" ? "graveyard" : "bottom") : "keep on top"}</span>
          </div>
          <ReasonList reasons={reasons} good={away === "graveyard" ? "For the graveyard" : "For the bottom"} bad="For keeping it" />
        </div>
      ))}
    </div>
    </CoachFrame>
  );
}

function ReasonList({ reasons, good, bad }: { reasons: Array<{ tone: "good" | "bad" | "info"; text: string }>; good: string; bad: string }) {
  return (
    <ul className="space-y-0.5 text-xs">
      {reasons.map((r, i) => (
        <li key={i} className="flex gap-1.5">
          <span className="w-3 shrink-0 text-center font-bold" style={{ color: TONE[r.tone].color }} aria-label={r.tone === "good" ? good : r.tone === "bad" ? bad : undefined}>
            {TONE[r.tone].mark}
          </span>
          <span className={r.tone === "info" ? "text-[var(--muted)]" : ""}>{r.text}</span>
        </li>
      ))}
    </ul>
  );
}

/** Which creatures to attack with, and whom. Numbers match the glowing creatures. */
export function AttackBox({ advice }: { advice: AttackAdvice }) {
  return (
    <div className="space-y-1.5 text-sm" aria-label="Attack advice">
      <p className="font-semibold" style={advice.lethal ? { color: "var(--ok)" } : undefined}>{advice.headline}</p>
      <ul className="space-y-0.5 text-xs">
        {advice.attack.map((x, i) => (
          <li key={x.id}><Step n={i + 1} /><span className="font-semibold">{x.name}:</span> {x.why}</li>
        ))}
        {advice.hold.map((x) => (
          <li key={x.id} className="text-[var(--muted)]"><span className="font-semibold text-[var(--ink)]">Hold {x.name}:</span> {x.why}</li>
        ))}
      </ul>
      {advice.notes.map((n, i) => <p key={i} className="text-[11px] text-[var(--muted)]">{n}</p>)}
    </div>
  );
}

/** Which of your creatures block which attacker. Each pair shares a number on the table. */
export function BlockBox({ advice }: { advice: BlockAdvice }) {
  const KIND = { eat: "good block", trade: "trade", stall: "stall", chump: "chump" } as const;
  return (
    <div className="space-y-1.5 text-sm" aria-label="Block advice">
      <p className="font-semibold" style={advice.lifeAfter <= 0 ? { color: "var(--bad)" } : undefined}>{advice.headline}</p>
      <ul className="space-y-0.5 text-xs">
        {advice.blocks.map((b, i) => (
          <li key={b.blocker.id}>
            <Step n={i + 1} />
            <span className="font-semibold">{b.blocker.name} → {b.attacker.name}</span> <span className="text-[var(--muted)]">({KIND[b.kind]})</span>: {b.why}
          </li>
        ))}
        {advice.through.map((t) => (
          <li key={t.attacker.id} className="text-[var(--muted)]"><span className="font-semibold text-[var(--ink)]">Let {t.count > 1 ? `${t.count} × ${t.attacker.name}` : t.attacker.name} through:</span> {t.why}</li>
        ))}
      </ul>
      {advice.dead && <p className="text-[11px] text-[var(--muted)]">Still worth blocking well: a fog, lifegain or an instant could save you, and you keep the creatures that survive.</p>}
      {advice.blocks.length > 0 && <p className="text-[11px] text-[var(--muted)]">Under “Block which attacker?”, click the attacker, then the blocker with the same number. It can&apos;t see combat tricks in hand.</p>}
    </div>
  );
}
