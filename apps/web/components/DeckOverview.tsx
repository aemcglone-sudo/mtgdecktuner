"use client";

import { useState } from "react";
import type { Check } from "@commander-tuner/core";
import type { DeckLoop } from "@/lib/deckLoop";
import { CardName } from "./CardPreview";

const pct = (x: number) => `${Math.round(x * 100)}%`;
const COLOR_STYLE: Record<string, { bg: string; border: string; name: string }> = {
  W: { bg: "#f4efd8", border: "#c9c0a0", name: "white" },
  U: { bg: "#3a7bd5", border: "#7fb0f0", name: "blue" },
  B: { bg: "#2a2530", border: "#6e6178", name: "black" },
  R: { bg: "#d9583b", border: "#f08a6f", name: "red" },
  G: { bg: "#2f8a55", border: "#6cc492", name: "green" },
};

export function ColorDots({ colors, splash = [] }: { colors: string[]; splash?: string[] }) {
  const all = [...colors, ...splash.filter((c) => !colors.includes(c))];
  if (!all.length) return null;
  const label = `Colors: ${colors.map((c) => COLOR_STYLE[c]?.name).join(", ") || "colorless"}${splash.length ? `, splashing ${splash.map((c) => COLOR_STYLE[c]?.name).join(" and ")}` : ""}`;
  return (
    <span className="inline-flex items-center gap-1" role="img" aria-label={label} title={label}>
      {all.map((c) => (
        <span
          key={c}
          aria-hidden
          className="inline-block h-[18px] w-[18px] rounded-full border"
          style={{ background: COLOR_STYLE[c]?.bg, borderColor: COLOR_STYLE[c]?.border, opacity: colors.includes(c) ? 1 : 0.85, outline: colors.includes(c) ? undefined : "1px dashed #8a90a0", outlineOffset: 1 }}
        />
      ))}
    </span>
  );
}

/** Scryfall's art crop for a card image URL (same path, different size folder). */
export const artCrop = (url?: string) => (url ? url.replace("/normal/", "/art_crop/").replace("/large/", "/art_crop/") : undefined);

/** Deck header: commander art behind the name, colors, bracket, and the latest win rate. */
export function DeckHero({
  art,
  commander,
  colors,
  splash,
  badges,
  title,
  meta,
  loop,
  controls,
}: {
  art?: string;
  commander: string;
  colors: string[];
  splash: string[];
  badges: React.ReactNode;
  title: React.ReactNode;
  meta: string;
  loop: DeckLoop | null;
  controls: React.ReactNode;
}) {
  const run = loop?.run;
  return (
    <section aria-label="Deck" className="relative -mx-4 overflow-hidden border-b border-[var(--line)] bg-[var(--panel-2)] sm:mx-0 sm:rounded-xl sm:border">
      {art && (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={art} alt={`${commander} art`} className="absolute inset-y-0 right-0 h-full w-full object-cover object-[center_25%] sm:w-3/4" />
      )}
      <div aria-hidden className="absolute inset-0" style={{ background: "linear-gradient(90deg, var(--bg) 0%, color-mix(in srgb, var(--bg) 88%, transparent) 42%, color-mix(in srgb, var(--bg) 25%, transparent) 100%)" }} />
      <div className="relative flex min-h-[220px] flex-col justify-end gap-2.5 px-5 pb-6 pt-14 sm:px-7">
        <div className="flex flex-wrap items-center gap-2">
          {badges}
          <ColorDots colors={colors} splash={splash} />
        </div>
        <div className="flex flex-wrap items-end gap-x-8 gap-y-3">
          <div className="min-w-0">
            {title}
            <p className="mt-1 text-sm text-[var(--muted)]">{meta}</p>
          </div>
          <div className="ml-auto flex flex-wrap items-end gap-x-6 gap-y-2">
            {run && run.games > 0 && (
              <div className="flex items-baseline gap-2.5">
                <span className="font-display text-4xl font-bold" style={{ color: run.low > 0.25 ? "var(--ok)" : run.high < 0.25 ? "var(--bad)" : "var(--ink)" }}>
                  {pct(run.rate)}
                </span>
                <span className="text-xs leading-snug text-[var(--muted)]">
                  won {run.wins} of {run.games} games
                  <br />
                  likely {pct(run.low)}–{pct(run.high)} · fair share 25%
                </span>
              </div>
            )}
            {controls}
          </div>
        </div>
      </div>
    </section>
  );
}

type Step = { n: number; label: string; state: "done" | "current" | "todo"; title: string; detail: string; action?: React.ReactNode };

function StepIcon({ state }: { state: Step["state"] }) {
  return state === "done" ? (
    <svg aria-hidden width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><path d="M5 12l5 5 9-11" /></svg>
  ) : (
    <svg aria-hidden width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="12" cy="12" r="8" /></svg>
  );
}

const btn = "inline-flex items-center rounded-lg px-3.5 py-1.5 text-sm font-semibold";
const primary = `${btn} bg-[var(--accent)] text-[var(--on-accent)] disabled:opacity-50`;
const secondary = `${btn} border border-[var(--accent)] text-[var(--ink)] hover:bg-[var(--accent-soft)]`;
const link = "text-sm text-[var(--accent)] hover:underline";

/** Measure → Diagnose → Improve → Verify, with the next action highlighted. */
export function ImprovementLoop({
  loop,
  onRun,
  onImprove,
  onReview,
  onTest,
  testing,
}: {
  loop: DeckLoop | null;
  onRun: () => void;
  onImprove: () => void;
  onReview: () => void;
  onTest: () => void;
  testing: boolean;
}) {
  if (!loop) return <section className="h-[178px] animate-pulse rounded-xl border border-[var(--line)] bg-[var(--panel)]" aria-label="Loading the improvement steps" />;
  const run = loop.run;
  const measured = !!run && run.games > 0 && run.status !== "running";
  const diagnosed = measured && !!run.hasLogs;
  // Too few games (pooled across runs of this version) to act on what they show.
  const needMore = diagnosed && loop.sample && loop.sample.needed > 0 ? loop.sample.needed : 0;
  const pending = loop.suggestion?.pending ?? 0;
  const accepted = loop.suggestion?.accepted ?? 0;
  const v = loop.verify;

  const steps: Step[] = [
    {
      n: 1,
      label: "Measure",
      state: measured ? "done" : "current",
      title: !run ? "Not tested yet" : run.status === "running" ? `Running: ${run.games} of ${run.requested} games` : `Run #${run.id}: won ${run.wins} of ${run.games}`,
      detail: run ? `vs ${run.opponents.join(", ")}${run.changedSince ? " · deck changed since" : ""}` : "Play games against your gauntlet to see how it performs.",
      action: !run ? (
        <button type="button" onClick={onRun} className={primary}>Run games</button>
      ) : (
        <a href={`/sims/${run.id}`} className={link}>Open the report</a>
      ),
    },
    needMore
      ? {
          n: 2,
          label: "Diagnose",
          state: "current" as const,
          title: `${needMore} more game${needMore === 1 ? "" : "s"} needed`,
          detail: `${loop.sample!.games} game${loop.sample!.games === 1 ? "" : "s"} so far${loop.sample!.runs > 1 ? ` across ${loop.sample!.runs} runs` : ""}. Under 16 the patterns could be luck, so tuning follows the deck checks until then. New runs of this version add up.${
            loop.findings.length ? ` Early reads: ${loop.findings.map((f) => f.title).join(" · ")}.` : ""
          }`,
          action: <button type="button" onClick={onRun} className={primary}>Run more games</button>,
        }
      : {
          n: 2,
          label: "Diagnose",
          state: diagnosed ? ("done" as const) : ("todo" as const),
          title: !diagnosed ? "Waiting for games" : loop.findings.length ? `${loop.findings.length} finding${loop.findings.length === 1 ? "" : "s"} to act on` : "No clear problems",
          detail: loop.findings.length ? loop.findings.map((f) => f.title).join(" · ") : diagnosed ? "Nothing strong enough to act on. More games give clearer signals." : "The games show what goes wrong.",
          action: diagnosed && loop.findings.length ? <a href="#health" className={link}>See them below</a> : undefined,
        },
    {
      n: 3,
      label: "Improve",
      state: accepted > 0 && pending === 0 ? "done" : diagnosed && !needMore ? "current" : "todo",
      title: pending ? `${pending} swap${pending === 1 ? "" : "s"} waiting for you` : accepted ? `${accepted} swap${accepted === 1 ? "" : "s"} accepted` : "No swaps yet",
      detail: "Claude picks from verified cards; the app adds basic land swaps for a short splash.",
      action: pending ? (
        <button type="button" onClick={onReview} className={primary}>Review swaps</button>
      ) : diagnosed ? (
        <button type="button" onClick={onImprove} className={accepted ? secondary : primary}>{accepted ? "Get more swaps" : "Get swaps"}</button>
      ) : undefined,
    },
    {
      n: 4,
      label: "Verify",
      state: v.state === "done" ? "done" : v.state === "untested" ? "current" : "todo",
      title:
        v.state === "done"
          ? v.verdict === "better" ? "Better" : v.verdict === "worse" ? "Worse" : v.verdict === "leaning-better" ? "Probably better" : v.verdict === "leaning-worse" ? "Possibly worse" : "Can't tell yet"
          : v.state === "running" ? "Testing now" : v.state === "untested" ? "Swaps not tested yet" : "Waiting for changes",
      detail: v.state === "done" ? (v.verdictText ?? "").replace(/^[^.]+\.\s*/, "") : "Replays the last run with the same shuffles and gives a verdict.",
      action:
        v.state === "untested" && v.baseRunId ? (
          <button type="button" onClick={onTest} disabled={testing} className={primary}>{testing ? "Starting…" : `Test them: replay run #${v.baseRunId}`}</button>
        ) : v.state === "running" && v.runId ? (
          <a href={`/sims/${v.runId}`} className={link}>Watch it run</a>
        ) : v.state === "done" && v.runId && v.baseRunId ? (
          <a href={`/sims/compare?a=${v.baseRunId}&b=${v.runId}`} className={link}>See the comparison</a>
        ) : undefined,
    },
  ];
  const next = steps.find((s) => s.state === "current");

  return (
    <section aria-labelledby="loop-h" className="rounded-xl border border-[var(--line)] bg-[var(--panel)] p-4 sm:p-5">
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="loop-h" className="text-lg font-semibold">Improve this deck</h2>
        {next && <span className="text-sm text-[var(--muted)]">Next: {next.label.toLowerCase()}</span>}
      </div>
      <ol className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {steps.map((s) => (
          <li
            key={s.n}
            className={`flex flex-col gap-1.5 rounded-xl p-4 ${s.state === "current" ? "border-2 border-[var(--accent)] bg-[var(--accent-soft)]" : "border border-[var(--line)]"} ${s.state === "todo" ? "opacity-75" : ""}`}
          >
            <div className={`flex items-center gap-2 text-xs font-semibold uppercase tracking-wider ${s.state === "done" ? "text-[var(--ok)]" : s.state === "current" ? "text-[var(--accent)]" : "text-[var(--muted)]"}`}>
              <StepIcon state={s.state} /> {s.n} · {s.label}
            </div>
            <div className="font-semibold">{s.title}</div>
            <div className="text-sm text-[var(--muted)]">{s.detail}</div>
            {s.action && <div className="mt-auto pt-1.5">{s.action}</div>}
          </li>
        ))}
      </ol>
    </section>
  );
}

const ROLE_ACTION: Record<string, string> = { removal: "Find removal", wipe: "Find board wipes", ramp: "Find ramp", draw: "Find card draw", protection: "Find protection", land: "Find lands" };

/** The few things most worth fixing, each in a sentence with one action. */
export function DeckHealth({ loop, checks, onFix }: { loop: DeckLoop | null; checks: Check[]; onFix: (useSim: boolean) => void }) {
  type Item = { key: string; tone: "bad" | "warn"; title: string; meta: string; body: string; cards?: string[]; action: string; useSim: boolean };
  const items: Item[] = [];
  for (const f of loop?.findings ?? []) {
    items.push({
      key: `f-${f.id}`,
      tone: f.severity === "bad" ? "bad" : "warn",
      title: f.title,
      meta: f.support ? `seen in ${f.support.games} of ${f.support.of} ${f.id === "dies-to-combat" || f.id === "dies-early" ? "losses" : "games"} · ${f.confidence}` : (f.confidence ?? ""),
      body: f.detail,
      cards: f.cards?.slice(0, 5),
      action: ROLE_ACTION[f.roles?.[0] ?? ""] ?? "Get swaps for this",
      useSim: true,
    });
  }
  const rules = checks.filter((c) => c.status === "fail" && !c.direction);
  const splash = checks.filter((c) => c.id.startsWith("splash") && c.status === "warn");
  const gaps = checks.filter((c) => c.direction === "below" && c.status === "fail");
  for (const c of [...rules, ...splash, ...gaps]) {
    items.push({
      key: `c-${c.id}`,
      tone: c.status === "fail" ? "bad" : "warn",
      title: c.direction === "below" ? `${c.label}: ${c.value}, below ${c.target}` : c.label,
      meta: c.id.startsWith("splash") ? "mana check" : c.direction ? "deck check" : "rule",
      body: c.note ?? `${c.value} (target ${c.target})`,
      action: c.id.startsWith("splash") ? "Fix the mana" : "Get swaps for this",
      useSim: false,
    });
  }
  const shown = items.slice(0, 5);
  return (
    <section id="health" aria-labelledby="health-h" className="flex flex-col gap-3 scroll-mt-4">
      <h2 id="health-h" className="text-lg font-semibold">Deck health</h2>
      {!loop && <div className="h-28 animate-pulse rounded-xl border border-[var(--line)] bg-[var(--panel)]" />}
      {loop && !shown.length && (
        <p className="rounded-xl border border-[var(--line)] bg-[var(--panel)] p-4 text-sm text-[var(--muted)]">
          Nothing urgent. {loop.run ? "The games and checks don't show a clear problem." : "Run games to find out how the deck really plays."}
        </p>
      )}
      {shown.map((it) => (
        <article key={it.key} className="flex gap-3.5 rounded-xl border border-[var(--line)] bg-[var(--panel)] p-4">
          <span
            aria-hidden
            className="flex h-9 w-9 flex-none items-center justify-center rounded-lg"
            style={{ background: `color-mix(in srgb, var(--${it.tone}) 18%, transparent)`, color: `var(--${it.tone})` }}
          >
            {it.tone === "bad" ? (
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M12 4v16M5 13l7 7 7-7" /></svg>
            ) : (
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M12 3l9 16H3z" /><path d="M12 10v4M12 17h.01" /></svg>
            )}
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <h3 className="text-base font-semibold">{it.title}</h3>
              <span className="text-xs text-[var(--muted)]">{it.meta}</span>
            </div>
            <p className="mb-2.5 mt-1 text-sm text-[var(--ink)] opacity-90">{it.body}</p>
            {it.cards && it.cards.length > 0 && (
              <p className="mb-2.5 text-xs text-[var(--muted)]">
                {it.cards.map((c, i) => (
                  <span key={c + i}>{i > 0 && ", "}<CardName name={c} /></span>
                ))}
              </p>
            )}
            <button type="button" onClick={() => onFix(it.useSim)} className={secondary}>{it.action}</button>
          </div>
        </article>
      ))}
      {items.length > shown.length && <p className="text-xs text-[var(--muted)]">{items.length - shown.length} more under All checks.</p>}
    </section>
  );
}

function parseTarget(t: string): { min?: number; max?: number } {
  const r = /([\d.]+)\s*[–-]\s*([\d.]+)/.exec(t);
  if (r) return { min: Number(r[1]), max: Number(r[2]) };
  const ge = /≥\s*([\d.]+)/.exec(t);
  if (ge) return { min: Number(ge[1]) };
  const le = /≤\s*([\d.]+)/.exec(t);
  if (le) return { max: Number(le[1]) };
  return {};
}

/** Roles as bars against their range, mana per color, and win rate by run. */
export function DeckGlance({
  checks,
  colors,
  loop,
}: {
  checks: Check[];
  colors: Array<{ color: string; allSources: number; recommended?: number; splash?: boolean; pips: number }>;
  loop: DeckLoop | null;
}) {
  const [open, setOpen] = useState(true);
  const roles = ["lands", "ramp", "draw", "interaction", "wipes"]
    .map((id) => checks.find((c) => c.id === id))
    .filter((c): c is Check => !!c);
  const mana = colors.filter((c) => c.pips > 0);
  const hist = loop?.history ?? [];
  return (
    <aside aria-label="Deck at a glance" className="flex flex-col gap-4">
      <section aria-labelledby="roles-h" className="rounded-xl border border-[var(--line)] bg-[var(--panel)] p-4">
        <h2 id="roles-h" className="mb-3 text-base font-semibold">Roles</h2>
        <ul className="flex flex-col gap-2.5 text-sm">
          {roles.map((c) => {
            const v = Number(c.value);
            const t = parseTarget(c.target);
            const top = Math.max(t.max ?? t.min ?? v, v, 1);
            const color = c.direction === "below" ? "var(--bad)" : c.direction === "above" ? "var(--warn)" : "var(--ok)";
            return (
              <li key={c.id} className="grid grid-cols-[92px_minmax(0,1fr)_auto] items-center gap-2.5">
                <span className="truncate">{c.label.replace(" / interaction", "")}</span>
                <span className="relative h-2 rounded bg-[var(--panel-2)]" aria-hidden>
                  <span className="absolute inset-y-0 left-0 rounded" style={{ width: `${Math.min(100, (v / top) * 100)}%`, background: color }} />
                  {t.min !== undefined && <span className="absolute -top-0.5 h-3 w-px bg-[var(--muted)]" style={{ left: `${(t.min / top) * 100}%` }} />}
                </span>
                <span className="whitespace-nowrap text-right font-semibold tabular-nums" style={{ color }}>
                  {c.direction === "below" ? "↓ " : c.direction === "above" ? "↑ " : "✓ "}
                  {c.value}
                  <span className="font-normal text-[var(--muted)]"> /{c.target}</span>
                </span>
              </li>
            );
          })}
        </ul>
      </section>

      {mana.length > 0 && (
        <section aria-labelledby="mana-h" className="rounded-xl border border-[var(--line)] bg-[var(--panel)] p-4">
          <h2 id="mana-h" className="mb-2 text-base font-semibold">Mana</h2>
          <table className="w-full text-sm tabular-nums">
            <thead>
              <tr className="text-left text-[var(--muted)]">
                <th scope="col" className="py-1 font-medium">Color</th>
                <th scope="col" className="py-1 text-right font-medium">Sources</th>
                <th scope="col" className="py-1 text-right font-medium">Needs</th>
              </tr>
            </thead>
            <tbody>
              {mana.map((c) => {
                const short = c.recommended !== undefined && c.allSources < c.recommended;
                return (
                  <tr key={c.color} className="border-t border-[var(--line)]">
                    <td className="py-1.5">
                      <span className="inline-flex items-center gap-1.5">
                        <ColorDots colors={[c.color]} />
                        {COLOR_STYLE[c.color]?.name}
                        {c.splash && <span className="text-[11px] text-[var(--warn)]">splash</span>}
                      </span>
                    </td>
                    <td className="py-1.5 text-right">{c.allSources}</td>
                    <td className="py-1.5 text-right" style={{ color: short ? "var(--bad)" : "var(--ok)" }}>
                      {c.recommended ?? "–"} {short ? "↓" : "✓"}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </section>
      )}

      <section aria-labelledby="hist-h" className="rounded-xl border border-[var(--line)] bg-[var(--panel)] p-4">
        <div className="flex items-baseline justify-between">
          <h2 id="hist-h" className="text-base font-semibold">Win rate by run</h2>
          {hist.length > 0 && (
            <button type="button" onClick={() => setOpen(!open)} className="text-xs text-[var(--muted)] hover:underline">{open ? "hide" : "show"}</button>
          )}
        </div>
        {!hist.length && <p className="mt-1 text-sm text-[var(--muted)]">No runs yet.</p>}
        {open && hist.length > 0 && (
          <>
            <div
              role="img"
              aria-label={`Win rate by run: ${hist.map((h) => `run ${h.id} ${pct(h.rate)} in ${h.games} games`).join(", ")}`}
              className="mt-3 flex h-28 items-end gap-3 border-b border-[var(--line)] px-1"
            >
              {hist.map((h, i) => (
                <a key={h.id} href={`/sims/${h.id}`} className="flex flex-1 flex-col items-center gap-1" title={`Run #${h.id}: won ${h.wins} of ${h.games}`}>
                  <span className="text-[11px] tabular-nums text-[var(--muted)]">{pct(h.rate)}</span>
                  <span className="w-full max-w-[34px] rounded-t" style={{ height: `${Math.max(4, h.rate * 90)}px`, background: i === hist.length - 1 ? "var(--accent)" : "color-mix(in srgb, var(--accent) 45%, transparent)" }} />
                </a>
              ))}
            </div>
            <div className="mt-1 flex gap-3 px-1 text-[11px] text-[var(--muted)]">
              {hist.map((h) => (
                <span key={h.id} className="flex-1 text-center">#{h.id}<br />{h.games}g</span>
              ))}
            </div>
            <p className="mt-2 text-[11px] text-[var(--muted)]">A fair share at a four-player table is 25%. Runs against different opponents aren&apos;t directly comparable.</p>
          </>
        )}
      </section>
    </aside>
  );
}
