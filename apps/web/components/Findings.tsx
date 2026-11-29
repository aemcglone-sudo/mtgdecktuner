"use client";

import { useState } from "react";
import type { Role, SimFinding } from "@commander-tuner/core";
import { CardName } from "./CardPreview";

/**
 * Simulation findings in plain language, shared by the simulation report and the Tune tab:
 * grouped by what to do with them, with "how sure" in words instead of statistics jargon.
 */

type Finding = Pick<SimFinding, "id" | "severity" | "title" | "detail" | "confidence" | "support" | "roles" | "cards">;

/** Games needed before the report's patterns are worth acting on (tuning uses the same number). */
export { RELIABLE_GAMES } from "@commander-tuner/core";
import { RELIABLE_GAMES } from "@commander-tuner/core";

/** Why each finding matters, in a sentence. */
const WHY: Record<string, string> = {
  losing: "Over these games the deck won less often than an average deck at this table would.",
  winning: "Over these games the deck won more often than an average deck at this table would.",
  "missed-lands": "Without lands early, the deck falls behind before it can do anything.",
  "slow-start": "The deck spends its first turns doing nothing while opponents develop.",
  "no-commander": "The deck is built around its commander, and it often never got it out.",
  "late-commander": "The commander arrives late, so the deck's engine starts late.",
  "commander-removed": "Opponents keep killing the commander, so it costs more each time and the deck loses tempo.",
  flood: "The deck draws more lands than it can use and has to throw them away.",
  "stuck-cards": "Spells sit in hand uncast until they're discarded: usually they cost too much for the mana available.",
  "dies-to-combat": "Most of the damage that killed it came from creature attacks it couldn't stop.",
  "dies-early": "The deck gets knocked out before it can carry out its plan.",
  decked: "The deck drew its whole library and lost.",
  "board-lost": "Lots of its permanents die each game: wipes or removal hit it hard.",
  "never-cast": "Forge doesn't record draws, so most of these were simply never drawn. Over a few games this means little.",
};

const HELP: Partial<Record<Role, string>> = {
  land: "lands",
  ramp: "ramp",
  draw: "card draw",
  removal: "removal",
  wipe: "board wipes",
  protection: "protection",
};

export function helpText(roles?: Role[]): string | undefined {
  const words = (roles ?? []).map((r) => HELP[r]).filter((x): x is string => !!x);
  if (!words.length) return undefined;
  return `More ${words.length === 1 ? words[0] : `${words.slice(0, -1).join(", ")} or ${words.at(-1)}`}`;
}

const SURE: Record<NonNullable<SimFinding["confidence"]>, { label: string; dots: number; tip: string }> = {
  strong: { label: "Clear pattern", dots: 3, tip: "Seen in most of 8 or more games." },
  moderate: { label: "Likely", dots: 2, tip: "Seen in at least half of 4 or more games. Could still be luck." },
  hint: { label: "Too early to tell", dots: 1, tip: "Seen too rarely or in too few games. Tuning doesn't act on it." },
};

export function HowSure({ f }: { f: Finding }) {
  if (!f.confidence) return null;
  const s = SURE[f.confidence];
  const of = f.id === "dies-to-combat" || f.id === "dies-early" ? "losses" : "games";
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-xs text-[var(--muted)]" title={s.tip}>
      <span aria-hidden className="flex gap-0.5">
        {[1, 2, 3].map((i) => (
          <span key={i} className="h-1.5 w-1.5 rounded-full" style={{ background: i <= s.dots ? "var(--ink)" : "var(--line)" }} />
        ))}
      </span>
      <span className="font-medium text-[var(--ink)]">{s.label}</span>
      {f.support && <span>· {f.support.games} of {f.support.of} {of}</span>}
    </span>
  );
}

export function groupFindings<F extends Finding>(findings: F[]) {
  const problem = (f: F) => f.severity === "bad" || f.severity === "warn";
  return {
    fix: findings.filter((f) => problem(f) && f.confidence !== "hint").sort((a, b) => Number(b.severity === "bad") - Number(a.severity === "bad")),
    early: findings.filter((f) => problem(f) && f.confidence === "hint"),
    working: findings.filter((f) => f.severity === "good"),
    background: findings.filter((f) => f.severity === "info"),
  };
}

function Cards({ cards, max = 8 }: { cards: string[]; max?: number }) {
  const [all, setAll] = useState(false);
  const shown = all ? cards : cards.slice(0, max);
  return (
    <span>
      {shown.map((c, i) => (
        <span key={c + i}>
          {i > 0 && ", "}
          <CardName name={c} />
        </span>
      ))}
      {cards.length > max && (
        <button type="button" onClick={() => setAll(!all)} className="ml-1 text-[var(--accent)] hover:underline">
          {all ? "less" : `+${cards.length - max} more`}
        </button>
      )}
    </span>
  );
}

/** One finding as a card: what happened, why it matters, how sure, what would help. */
export function FindingCard({ f, compact = false }: { f: Finding; compact?: boolean }) {
  const tone = f.severity === "bad" ? "var(--bad)" : f.severity === "warn" ? "var(--warn)" : f.severity === "good" ? "var(--ok)" : "var(--line)";
  const help = f.severity === "bad" || f.severity === "warn" ? helpText(f.roles) : undefined;
  const why = WHY[f.id];
  return (
    <li className="rounded-lg border border-[var(--line)] border-l-4 bg-[var(--panel)] px-3 py-2" style={{ borderLeftColor: tone }}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <span className="font-semibold">{f.title}</span>
        {f.severity !== "good" && f.severity !== "info" && <HowSure f={f} />}
      </div>
      <p className="text-sm">{f.detail.replace(/ \(few games so far: treat as a hint\)/, "").replace(/ \(Forge doesn't log draws[^)]*\)/, "")}</p>
      {!compact && why && <p className="mt-0.5 text-sm text-[var(--muted)]">{why}</p>}
      {(help || (!compact && f.cards?.length)) && (
        <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-xs">
          {help && (
            <span>
              <span className="text-[var(--muted)]">What would help: </span>
              <span className="font-medium">{help}</span>
            </span>
          )}
          {!compact && f.cards && f.cards.length > 0 && f.id !== "win-cards" && (
            <span className="text-[var(--muted)]">
              Cards: <Cards cards={f.cards} />
            </span>
          )}
        </div>
      )}
    </li>
  );
}

/** Warns that a small run's patterns may be luck. */
export function SampleNote({ games, className = "" }: { games: number; className?: string }) {
  if (games >= RELIABLE_GAMES) return null;
  return (
    <p className={`rounded-lg bg-[var(--panel-2)] px-3 py-2 text-sm ${className}`}>
      <span className="font-semibold">{games} game{games === 1 ? " is" : "s is"} a small sample.</span>{" "}
      <span className="text-[var(--muted)]">
        Patterns this early can be luck. Runs of about {RELIABLE_GAMES} games or more give a reliable read.
      </span>
    </p>
  );
}
