"use client";

import { type GameExplanation, type WinMethod, winPatterns } from "@commander-tuner/core";
import { CardName } from "./CardPreview";

/**
 * Why a deck won and why it lost, in plain sentences: a summary for each side, then one line per
 * game naming the cards and opponents responsible. Everything here is counted from the game logs.
 */

const METHOD: Record<WinMethod, { short: string; long: string }> = {
  "combat damage": { short: "attacking with creatures", long: "" },
  "non-combat damage": { short: "damage from spells and abilities, not attacks", long: "" },
  "life drain": { short: "draining life", long: "Its cards made opponents lose life (not damage), like “each opponent loses 1 life”." },
  "mixed damage": { short: "a mix of attacks and spells", long: "" },
  "commander damage": { short: "commander damage", long: "Its commander dealt 21 combat damage to a player." },
  poison: { short: "poison counters", long: "It gave a player 10 poison counters." },
  decking: { short: "opponents running out of cards", long: "Opponents had to draw from an empty library." },
  combo: { short: "an infinite combo", long: "It put an infinite combo together and won with it." },
  "alternate win": { short: "an alternate win card", long: "A card said it wins the game." },
  "finished the table": { short: "finishing off a worn-down table", long: "It dealt the final blow, but the other decks had done most of the damage." },
  "knocked each other out": { short: "the other decks knocking each other out", long: "Another deck knocked out the last opponent; this one dealt little of the damage." },
  "last one standing": { short: "being the last one standing", long: "It survived; the log doesn't show who knocked out the last opponent." },
};

/** Forge's loss reason in plain words. */
export function plainReason(reason?: string): string {
  if (!reason) return "of something the log doesn't say";
  if (/life total/i.test(reason)) return "its life reached 0";
  if (/poison/i.test(reason)) return "it got 10 poison counters";
  if (/commander/i.test(reason)) return "it took 21 damage from one commander";
  if (/empty library/i.test(reason)) return "it had to draw from an empty library";
  const spell = /won by spell '([^']+)'/i.exec(reason);
  if (spell) return `an opponent won with ${spell[1]}`;
  return reason;
}

const pct = (x: number) => `${Math.round(x * 100)}%`;
const list = (xs: string[]) => (xs.length <= 1 ? (xs[0] ?? "") : `${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}`);
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;

function Cards({ items }: { items: Array<{ card: string; amount: number }> }) {
  return (
    <>
      {items.map((x, i) => (
        <span key={x.card}>
          {i > 0 && (i === items.length - 1 ? " and " : ", ")}
          <CardName name={x.card} /> ({x.amount})
        </span>
      ))}
    </>
  );
}

const HOW: Record<string, string> = {
  poison: "poisoned out",
  decked: "ran out of cards",
  "commander damage": "took 21 commander damage",
  "alternate win": "lost to an alternate win",
  life: "lost all its life",
  other: "out",
};

function sum<T>(xs: T[], f: (x: T) => number) {
  return xs.reduce((a, x) => a + f(x), 0);
}

export function WhyItWon<G extends GameExplanation>({
  why,
  name: fullName,
  simId,
  watchHref,
}: {
  why: G[];
  /** A seat's deck name in a given game (seats can hold different decks from game to game in a store night). */
  name: (seat: number, game: G) => string;
  simId?: number;
  /** Where "Watch" goes for a game; defaults to this run's game. */
  watchHref?: (game: G) => string;
}) {
  // "Kaalia of the Vast (EDHREC average, Bracket 2)" reads as "the Kaalia of the Vast deck".
  // Front face only: "the Kefka, Court Mage deck", not both faces of a double-faced commander.
  const name = (seat: number, g: G) => `the ${fullName(seat, g).replace(/ \([^)]*\)$/, "").split(" // ")[0]} deck`;
  const won = why.filter((g) => g.result === "won");
  const lost = why.filter((g) => g.result === "lost");
  const draws = why.filter((g) => g.result === "draw");

  // Wins: methods and the cards that did the damage.
  const methods = new Map<WinMethod, number>();
  for (const g of won) methods.set(g.method!, (methods.get(g.method!) ?? 0) + 1);
  const ranked = [...methods].sort((a, b) => b[1] - a[1]);
  const winCards = new Map<string, number>();
  for (const g of won) for (const t of g.dealt.top) winCards.set(t.card, (winCards.get(t.card) ?? 0) + t.amount);
  const topWin = [...winCards].map(([card, amount]) => ({ card, amount })).sort((a, b) => b.amount - a.amount).slice(0, 3);
  const labels = new Map<string, number>();
  for (const g of won) if (g.label) labels.set(g.label, (labels.get(g.label) ?? 0) + 1);
  const patterns = winPatterns(why);

  // Losses: reasons, who did it, how.
  const reasons = new Map<string, number>();
  for (const g of lost) reasons.set(plainReason(g.reason), (reasons.get(plainReason(g.reason)) ?? 0) + 1);
  // Grouped by deck name, not seat: in a store night a seat holds a different deck at every table.
  const fromSeat = new Map<string, { total: number; cards: Map<string, number> }>();
  for (const g of lost)
    for (const s of g.taken.bySeat) {
      const cur = fromSeat.get(name(s.seat, g)) ?? { total: 0, cards: new Map<string, number>() };
      cur.total += s.total;
      for (const t of s.top) cur.cards.set(t.card, (cur.cards.get(t.card) ?? 0) + t.amount);
      fromSeat.set(name(s.seat, g), cur);
    }
  const worst = [...fromSeat].sort((a, b) => b[1].total - a[1].total)[0];
  const takenTotal = sum(lost, (g) => g.taken.total);
  const takenCombat = sum(lost, (g) => g.taken.combat);
  const takenDrain = sum(lost, (g) => g.taken.drain ?? 0);
  const avgRound = lost.length ? Math.round((sum(lost, (g) => g.round) / lost.length) * 10) / 10 : undefined;

  const box = "rounded-lg border border-[var(--line)] bg-[var(--panel)] p-3 space-y-2";
  return (
    <section className="space-y-3">
      <div className="grid gap-3 md:grid-cols-2">
        <div className={box} style={{ borderTop: "3px solid var(--ok)" }}>
          <h3 className="font-semibold">Why it won {won.length ? `(${won.length})` : ""}</h3>
          {won.length ? (
            <>
              <p className="text-sm">
                {ranked.length === 1
                  ? `${won.length === 1 ? "Its win" : won.length === 2 ? "Both wins" : `All ${won.length} wins`} came from ${METHOD[ranked[0]![0]].short}.`
                  : `${list(ranked.map(([m, n]) => `${n} by ${METHOD[m].short}`))}.`}{" "}
                {METHOD[ranked[0]![0]].long && <span className="text-[var(--muted)]">{METHOD[ranked[0]![0]].long}</span>}
              </p>
              {labels.size > 0 && (
                <ul className="flex flex-wrap gap-1.5">
                  {[...labels].sort((a, b) => b[1] - a[1]).map(([l, c]) => (
                    <li key={l} className="rounded-full border border-[var(--line)] px-2 py-0.5 text-xs">
                      {l}
                      {c > 1 && <span className="ml-1 text-[var(--muted)]">×{c}</span>}
                    </li>
                  ))}
                </ul>
              )}
              {topWin.length > 0 && (
                <p className="text-sm">
                  <span className="text-[var(--muted)]">Cards that won it (life taken in its wins): </span>
                  <Cards items={topWin} />
                </p>
              )}
            </>
          ) : (
            <p className="text-sm text-[var(--muted)]">It didn&apos;t win any of these games.</p>
          )}
        </div>
        <div className={box} style={{ borderTop: "3px solid var(--bad)" }}>
          <h3 className="font-semibold">Why it lost {lost.length ? `(${lost.length})` : ""}</h3>
          {lost.length ? (
            <>
              <p className="text-sm">
                {lost.length === 1 ? "It lost because " : `It lost ${plural(lost.length, "game")}: `}
                {list([...reasons].map(([r, n]) => (lost.length === 1 ? r : `${n} because ${r}`)))}, in round {avgRound} on average.
              </p>
              {takenTotal > 0 && (
                <p className="text-sm">
                  <span className="font-medium">{pct(takenCombat / takenTotal >= 0.5 ? takenCombat / takenTotal : 1 - takenCombat / takenTotal)}</span> of the life it lost came from{" "}
                  {takenCombat / takenTotal >= 0.5 ? "creatures attacking it" : "spells and abilities, not attacks"}
                  {takenDrain / takenTotal >= 0.15 && <> ({pct(takenDrain / takenTotal)} was drained, not damage)</>}.
                  {worst && (
                    <>
                      {" "}Most came from <span className="font-medium">{worst[0]}</span> ({worst[1].total} life), mainly{" "}
                      <Cards items={[...worst[1].cards].map(([card, amount]) => ({ card, amount })).sort((a, b) => b.amount - a.amount).slice(0, 2)} />.
                    </>
                  )}
                </p>
              )}
            </>
          ) : (
            <p className="text-sm text-[var(--muted)]">It wasn&apos;t knocked out in any of these games.</p>
          )}
        </div>
      </div>

      {patterns.length > 0 && (
        <div className={box}>
          <h3 className="font-semibold">Patterns across {why.length} games</h3>
          <ul className="space-y-1.5 text-sm">
            {patterns.map((p) => (
              <li key={p.id} className="flex gap-2">
                <span
                  aria-hidden
                  className="mt-1.5 h-2 w-2 shrink-0 rounded-full"
                  style={{ background: p.tone === "good" ? "var(--ok)" : p.tone === "bad" ? "var(--bad)" : "var(--accent)" }}
                />
                <span>
                  <span className="font-medium">{p.title}.</span> <span className="text-[var(--muted)]">{p.detail}</span>
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      <details className="rounded-lg border border-[var(--line)] px-3 py-2" open={why.length <= 8}>
        <summary className="cursor-pointer text-sm font-medium">Game by game</summary>
        <ol className="mt-2 space-y-2 text-sm">
          {why.map((g) => (
            <li key={g.game} className="flex gap-3">
              <span
                className="mt-0.5 w-12 shrink-0 rounded px-1 text-center text-xs font-semibold"
                style={{ background: g.result === "won" ? "var(--ok)" : g.result === "lost" ? "var(--bad)" : "var(--line)", color: g.result === "draw" ? "var(--ink)" : "var(--bg)" }}
              >
                {g.result === "won" ? "WON" : g.result === "lost" ? "LOST" : "DRAW"}
              </span>
              <span className="min-w-0 flex-1">
                <span className="font-medium">Game {g.game}</span>
                {g.result === "won" && (
                  <>
                    {g.label && <span className="ml-2 rounded-full border border-[var(--line)] px-2 py-0.5 text-xs">{g.label}</span>}
                    {" "}· won in round {g.round} by {METHOD[g.method!].short}
                    {g.methodDetail && ` (${g.methodDetail.replace(/seat (\d+)/g, (_, k) => name(Number(k), g))})`}.
                    {g.dealt.top.length > 0 && (
                      <>
                        {" "}It took {g.dealt.total} life from opponents
                        {g.dealt.total ? ` (${[g.dealt.combat && `${pct(g.dealt.combat / g.dealt.total)} in combat`, g.dealt.drain && `${pct(g.dealt.drain / g.dealt.total)} drained`].filter(Boolean).join(", ") || "all from spells and abilities"})` : ""}: <Cards items={g.dealt.top} />.
                      </>
                    )}
                    {g.knockedOut.length > 0 ? (
                      <> It knocked out {list(g.knockedOut.map((k) => `${name(k.seat, g)}${k.round ? ` (round ${k.round}${k.card ? `, ${k.card}` : ""})` : ""}`))}.</>
                    ) : g.method === "knocked each other out" || g.method === "last one standing" ? null : (
                      <> The other decks knocked each other out.</>
                    )}
                  </>
                )}
                {g.result === "lost" && (
                  <>
                    {" "}· out in round {g.round} because {plainReason(g.reason)}.
                    {g.finalBlow?.seat && (
                      <> Final blow: {g.finalBlow.card ? <><CardName name={g.finalBlow.card} />, from </> : "from "}{name(g.finalBlow.seat, g)}.</>
                    )}
                    {g.taken.total > 0 && (
                      <>
                        {" "}
                        {/poison/i.test(g.reason ?? "")
                          ? "Cards that hit it (poison and damage): "
                          : `It lost ${g.taken.total} life to opponents (${pct(g.taken.combat / g.taken.total)} from attacks${g.taken.drain ? `, ${pct(g.taken.drain / g.taken.total)} drained` : ""}): `}
                        {g.taken.bySeat.slice(0, 2).map((s, i) => (
                          <span key={s.seat}>
                            {i > 0 && "; "}
                            {name(s.seat, g)} {s.total} (<Cards items={s.top.slice(0, 2)} />)
                          </span>
                        ))}
                        .
                      </>
                    )}
                  </>
                )}
                {g.result === "draw" && <> · no winner (the game hit its time limit or ended in a draw).</>}{" "}
                {g.eliminations && g.eliminations.length > 0 && (
                  <span className="mt-0.5 block text-xs text-[var(--muted)]">
                    Knockouts:{" "}
                    {g.eliminations.map((e, i) => (
                      <span key={e.seat}>
                        {i > 0 && " · "}R{e.round} {name(e.seat, g)} {HOW[e.how]}
                        {e.bySeat !== undefined && (
                          <>
                            {" "}to {e.card ? <><CardName name={e.card} /> ({name(e.bySeat, g)})</> : name(e.bySeat, g)}
                            {e.inferred && <span title="Forge doesn't log who did it; it was the only other player left."> (inferred)</span>}
                          </>
                        )}
                      </span>
                    ))}
                  </span>
                )}
                <a href={watchHref ? watchHref(g) : `/sims/${simId}?game=${g.game}`} className="whitespace-nowrap text-xs text-[var(--accent)] hover:underline">
                  Watch
                </a>
              </span>
            </li>
          ))}
        </ol>
        {draws.length > 0 && <p className="mt-2 text-xs text-[var(--muted)]">Draws count as neither a win nor a loss.</p>}
      </details>
    </section>
  );
}
