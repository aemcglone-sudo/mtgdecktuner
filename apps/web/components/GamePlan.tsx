"use client";

import { useEffect, useMemo, useState } from "react";
import { type AuditReport, type GamePlan, type ResolvedEntry, type WinCon, type WinProfile, gamePlan } from "@commander-tuner/core";
import { adviceCards } from "./PlayAdvice";

type Extra = { winCons: WinCon[]; chosen: boolean; record?: { profile: WinProfile; games: number } };

/** The deck's game plan, built in the browser from its cards plus its win plans and simulation record. */
export function useGamePlan(deckId: number | undefined, entries: ResolvedEntry[] | undefined, audit: AuditReport | undefined): GamePlan | undefined {
  const [extra, setExtra] = useState<Extra | null>(null);
  useEffect(() => {
    if (!deckId) return;
    let stop = false;
    fetch(`/api/decks/${deckId}/gameplan`)
      .then((r) => r.json())
      .then((j: Extra) => !stop && setExtra(j))
      .catch(() => !stop && setExtra({ winCons: [], chosen: false }));
    return () => {
      stop = true;
    };
  }, [deckId]);
  return useMemo(() => {
    if (!entries || !extra) return undefined;
    const cards = adviceCards(entries, audit);
    const counts = new Map<string, number>();
    for (const e of entries) if (e.card) counts.set(e.card.name, (counts.get(e.card.name) ?? 0) + e.quantity);
    return gamePlan(
      {
        commanders: entries.filter((e) => e.isCommander && e.card).map((e) => e.card!.name),
        cards: [...counts].map(([name, quantity]) => ({ name, quantity })),
        winCons: extra.winCons ?? [],
        chosen: extra.chosen,
        combos: (audit?.combos ?? []).map((c) => ({ cards: c.cards, produces: c.produces })),
        ...(extra.record ? { record: extra.record } : {}),
      },
      cards,
    );
  }, [entries, audit, extra]);
}

const KIND_HINT: Record<string, string> = {
  Static: "always on",
  Trigger: "happens on its own when something occurs: watch for it",
  Ability: "you choose when to use it",
  Condition: "only while the condition holds",
};

/**
 * "Game plan": how this deck wins and how to play it, phase by phase. `open` starts it expanded;
 * collapsed it's one line with the main plan.
 */
export function GamePlanView({ plan, open: startOpen = true, deckHref, narrow }: { plan: GamePlan; open?: boolean; deckHref?: string; narrow?: boolean }) {
  const [open, setOpen] = useState(startOpen);
  useEffect(() => setOpen(startOpen), [startOpen]);
  return (
    <div className="text-sm" aria-label="Game plan">
      <div className="flex flex-wrap items-baseline gap-x-2">
        <span className="font-semibold">Game plan:</span>
        <span className={`min-w-0 font-medium ${narrow ? "order-last basis-full" : "flex-1"}`}>{plan.headline}</span>
        <button onClick={() => setOpen(!open)} className={`text-xs text-[var(--coach)] hover:underline ${narrow ? "ml-auto" : ""}`} aria-expanded={open}>
          {open ? "Hide" : "Show the plan"}
        </button>
      </div>
      {open && (
        <div className={`mt-2 grid gap-3 ${narrow ? "[&>section+section]:border-t [&>section+section]:border-[var(--coach)]/25 [&>section+section]:pt-2" : "md:grid-cols-2 xl:grid-cols-3"}`}>
          <section>
            <h4 className="text-xs font-bold uppercase tracking-wide text-[var(--muted)]">How it wins</h4>
            {plan.plans.length ? (
              <ul className="mt-1 space-y-1.5">
                {plan.plans.map((p, i) => (
                  <li key={i}>
                    <span className="mr-1 whitespace-nowrap rounded bg-[var(--coach)] px-1.5 py-0.5 text-[10px] font-bold uppercase text-white">{p.role}</span>
                    <span className="font-semibold">{p.title}.</span> <How text={p.how} />
                    {p.finishers.length > 0 && <div className="text-xs">Finishers: {p.finishers.join(", ")}</div>}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-1 text-xs text-[var(--muted)]">No win plans yet. Pick them on the deck page (Overview, How this deck wins).</p>
            )}
            {plan.source === "suggested" && (
              <p className="mt-1 text-[11px] text-[var(--muted)]">
                The app&apos;s reading of the deck. {deckHref ? <a href={deckHref} className="underline">Choose your own plans</a> : "Choose your own plans on the deck page"} to make this yours.
              </p>
            )}
            {plan.record && <p className="mt-2 text-xs"><span className="font-semibold">In simulations:</span> {plan.record}</p>}
          </section>

          {plan.commanders.some((c) => c.abilities.length) && (
            <section>
              <h4 className="text-xs font-bold uppercase tracking-wide text-[var(--muted)]">Your commander</h4>
              {plan.commanders.map((c) => (
                <div key={c.name} className="mt-1">
                  <div className="font-semibold">{c.name}</div>
                  <ul className="space-y-1 text-xs">
                    {c.abilities.map((a, i) => (
                      <li key={i} className="flex gap-1.5">
                        <span className="h-fit shrink-0 rounded border border-[var(--coach)] px-1 text-[10px] font-semibold text-[var(--coach)]" title={KIND_HINT[a.kind]}>{a.kind}</span>
                        <span>{a.text}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </section>
          )}

          {plan.phases.map((ph) => (
            <section key={ph.name}>
              <h4 className="text-xs font-bold uppercase tracking-wide text-[var(--muted)]">{ph.name}</h4>
              <ul className="mt-1 list-disc space-y-0.5 pl-4 text-xs">
                {ph.steps.map((s, i) => <li key={i}>{s}</li>)}
              </ul>
            </section>
          ))}

          <section>
            <h4 className="text-xs font-bold uppercase tracking-wide text-[var(--muted)]">Keep or mulligan</h4>
            <ul className="mt-1 list-disc space-y-0.5 pl-4 text-xs">
              {plan.mulligan.map((s, i) => <li key={i}>{s}</li>)}
            </ul>
          </section>
        </div>
      )}
    </div>
  );
}

/** A plan's description, clipped to two lines until clicked. */
function How({ text }: { text: string }) {
  const [full, setFull] = useState(false);
  return (
    <button type="button" onClick={() => setFull(!full)} className={`w-full text-left text-[var(--muted)] ${full ? "" : "line-clamp-2"}`} title={full ? "Show less" : "Show all"}>
      {text}
    </button>
  );
}
