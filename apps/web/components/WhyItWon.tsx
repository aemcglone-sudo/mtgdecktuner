"use client";

import type { GameExplanation, WinMethod } from "@commander-tuner/core";
import { CardName } from "./CardPreview";

/**
 * Why a deck won and why it lost, in plain sentences: a summary for each side, then one line per
 * game naming the cards and opponents responsible. Everything here is counted from the game logs.
 */

const METHOD: Record<WinMethod, { short: string; long: string }> = {
  "combat damage": { short: "attacking with creatures", long: "" },
  "non-combat damage": { short: "damage from spells and abilities, not attacks", long: "" },
  "mixed damage": { short: "a mix of attacks and spells", long: "" },
  "commander damage": { short: "commander damage", long: "Its commander dealt 21 combat damage to a player." },
  poison: { short: "poison counters", long: "It gave a player 10 poison counters." },
  decking: { short: "opponents running out of cards", long: "Opponents had to draw from an empty library." },
  combo: { short: "an infinite combo", long: "It put an infinite combo together and won with it." },
  "alternate win": { short: "an alternate win card", long: "A card said it wins the game." },
  "outlasted the table": { short: "outlasting the table", long: "It survived while the other decks knocked each other out; it dealt little of the damage itself." },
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
  const name = (seat: number, g: G) => `the ${fullName(seat, g).replace(/ \([^)]*\)$/, "")} deck`;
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
              {topWin.length > 0 && (
                <p className="text-sm">
                  <span className="text-[var(--muted)]">Cards that won it (damage in its wins): </span>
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
                  <span className="font-medium">{pct(takenCombat / takenTotal)}</span> of the damage it took came from{" "}
                  {takenCombat / takenTotal >= 0.5 ? "creatures attacking it" : "spells and abilities, not attacks"}.
                  {worst && (
                    <>
                      {" "}Most came from <span className="font-medium">{worst[0]}</span> ({worst[1].total} damage), mainly{" "}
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
                    {" "}· won in round {g.round} by {METHOD[g.method!].short}
                    {g.methodDetail && ` (${g.methodDetail})`}.
                    {g.dealt.top.length > 0 && (
                      <>
                        {" "}It dealt {g.dealt.total} damage{g.dealt.total ? `, ${pct(g.dealt.combat / g.dealt.total)} in combat` : ""}: <Cards items={g.dealt.top} />.
                      </>
                    )}
                    {g.knockedOut.length > 0 ? (
                      <> It knocked out {list(g.knockedOut.map((k) => `${name(k.seat, g)}${k.round ? ` (round ${k.round}${k.card ? `, ${k.card}` : ""})` : ""}`))}.</>
                    ) : (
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
                          : `It took ${g.taken.total} damage (${pct(g.taken.combat / g.taken.total)} from attacks): `}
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
