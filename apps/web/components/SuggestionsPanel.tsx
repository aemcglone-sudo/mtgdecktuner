"use client";

import { useEffect, useState } from "react";
import type { Check, FinalGate, SeatInsights } from "@commander-tuner/core";
import { HowSure, RELIABLE_GAMES, groupFindings, helpText } from "./Findings";
import { fetchJson } from "./fetchJson";
import type { Suggestion, StoredSwap } from "@/lib/tune";
import { Badge, StatusPill, panel } from "./ui";
import { CardName, useCardPreview } from "./CardPreview";
import { ProgressBar } from "./ProgressBar";
import { formatUsd, modelLabel, runCost } from "@/lib/models";
import { useAi } from "@/components/useAi";

export interface SimRun {
  id: number;
  seat: number;
  games: number;
  wins: number;
  startedAt: string;
  opponents: string[];
  deckUpdatedAt: string;
}

export function SuggestionsPanel({
  deckId,
  suggestion,
  checks,
  gate,
  generating,
  progress,
  error,
  onGenerate,
  onDecide,
  busySwap,
  auditing,
  model,
  onModelChange,
  onKeep,
  settingsSlot,
  settingsSummary,
  simRuns = [],
  simId = null,
  onSimChange,
}: {
  deckId: string;
  suggestion: Suggestion | null;
  checks: Check[];
  gate: FinalGate;
  generating: boolean;
  progress: { pct: number; stage: string };
  error: string | null;
  onGenerate: () => void;
  onDecide: (swap: StoredSwap, action: "accept" | "reject" | "undo") => void | Promise<void>;
  busySwap: string | null;
  /** True while the report re-audits after a change. */
  auditing: boolean;
  model: string;
  onModelChange: (id: string) => void;
  onKeep: (name: string, keep: boolean) => void;
  /** The plan / protection / Keep settings block. */
  settingsSlot?: React.ReactNode;
  /** One line on the plan, protection and Keep list, shown while the settings are folded. */
  settingsSummary?: string;
  /** Simulation runs this deck played in, to learn from. */
  simRuns?: SimRun[];
  simId?: number | null;
  onSimChange?: (id: number | null) => void;
}) {
  const ai = useAi();
  const [filter, setFilter] = useState<string | null>(null);
  const cost = suggestion ? runCost(suggestion.model, suggestion.usage) : undefined;
  const ok = suggestion?.swaps.filter((s) => s.status === "ok") ?? [];
  const blocked = suggestion?.swaps.filter((s) => s.status === "rejected") ?? [];
  const anyAccepted = ok.some((s) => s.decision === "accepted");
  const offTarget = checks.filter((c) => c.status === "fail" || c.status === "warn");
  const latestRun = simRuns.length ? simRuns.reduce((a, b) => (b.id > a.id ? b : a)) : undefined;

  return (
    <section id="tuning" className={`${panel} p-4 space-y-4 scroll-mt-4`}>
      <div>
        <h2 className="font-display text-lg font-bold">Get card swaps</h2>
        <p className="text-sm text-[var(--muted)] max-w-2xl">
          {ai.Name} suggests cards to cut and add. It can only add cards the app found that fit your colors, legality and bracket; anything
          else is rejected automatically. You accept or reject each swap.
        </p>
      </div>

      <fieldset className="space-y-2" disabled={generating}>
        <legend className="mb-2 text-sm font-semibold">What should the swaps fix?</legend>
        <div className="grid gap-2 md:grid-cols-2">
          {simRuns.length > 0 && (
            <label className={`flex cursor-pointer gap-3 rounded-lg border p-3 ${simId !== null ? "border-[var(--accent)] bg-[var(--accent-soft)]" : "border-[var(--line)]"}`}>
              <input type="radio" name="fix-source" className="mt-1" checked={simId !== null} onChange={() => onSimChange?.(simId ?? latestRun?.id ?? null)} />
              <span className="min-w-0 flex-1 space-y-1.5">
                <span className="block font-medium">What the games showed</span>
                {simRuns.length > 1 ? (
                  <select
                    value={simId ?? latestRun?.id ?? ""}
                    onChange={(e) => onSimChange?.(Number(e.target.value))}
                    onClick={(e) => e.stopPropagation()}
                    className="max-w-full rounded border border-[var(--line)] bg-[var(--panel)] px-1 py-0.5 text-xs text-[var(--ink)]"
                  >
                    {simRuns.map((r) => (
                      <option key={r.id} value={r.id}>Run #{r.id}: won {r.wins} of {r.games}</option>
                    ))}
                  </select>
                ) : (
                  <span className="block text-xs text-[var(--muted)]">Run #{simRuns[0]!.id}: won {simRuns[0]!.wins} of {simRuns[0]!.games}</span>
                )}
                <RunFindings deckId={deckId} run={simRuns.find((r) => r.id === (simId ?? latestRun?.id)) ?? latestRun!} />
              </span>
            </label>
          )}
          <label className={`flex cursor-pointer gap-3 rounded-lg border p-3 ${simId === null ? "border-[var(--accent)] bg-[var(--accent-soft)]" : "border-[var(--line)]"}`}>
            <input type="radio" name="fix-source" className="mt-1" checked={simId === null} onChange={() => onSimChange?.(null)} />
            <span className="min-w-0 flex-1 space-y-1">
              <span className="block font-medium">{simRuns.length ? "Only the deck checks" : "The deck checks"}</span>
              {offTarget.length ? (
                <ul className="text-sm">
                  {offTarget.slice(0, 5).map((c) => (
                    <li key={c.id} className="flex items-center gap-2">
                      <StatusPill status={c.status} direction={c.direction} range={c.range} />
                      <span>{c.label}</span>
                      <span className="text-xs text-[var(--muted)]">{c.value} / {c.target}</span>
                    </li>
                  ))}
                  {offTarget.length > 5 && <li className="text-xs text-[var(--muted)]">and {offTarget.length - 5} more</li>}
                </ul>
              ) : (
                <span className="block text-sm text-[var(--muted)]">Every check is on target, so swaps would be fine-tuning only.</span>
              )}
              {simRuns.length === 0 && <span className="block text-xs text-[var(--muted)]">Run games in the Simulate tab to also fix what goes wrong in play.</span>}
            </span>
          </label>
        </div>
        {simId !== null && offTarget.length > 0 && <p className="text-xs text-[var(--muted)]">Swaps from the games also fix the {offTarget.length} deck check{offTarget.length === 1 ? "" : "s"} that are off target.</p>}
      </fieldset>

      <div className="flex flex-wrap items-center gap-3">
        <button
          onClick={onGenerate}
          disabled={generating}
          className="rounded-md bg-[var(--accent)] px-4 py-2 text-sm font-medium text-[var(--on-accent)] disabled:opacity-50"
        >
          {generating ? "Working…" : suggestion ? "Suggest new swaps" : "Suggest swaps"}
        </button>
        <label className="text-xs text-[var(--muted)]">
          with{" "}
          <select
            value={model}
            disabled={generating}
            onChange={(e) => onModelChange(e.target.value)}
            className="rounded border border-[var(--line)] bg-[var(--panel)] px-1 py-0.5 text-[var(--ink)]"
            title="Prices per million tokens; a suggestion uses about 10–30 thousand."
          >
            {ai.models.map((m) => (
              <option key={m.id} value={m.id}>
                {m.label}{m.blurb ? ` (${m.blurb})` : ""}
              </option>
            ))}
          </select>
        </label>
      </div>

      {settingsSlot && (
        <details className="rounded-lg border border-[var(--line)] px-3 py-2">
          <summary className="cursor-pointer text-sm">
            <span className="font-medium">Rules {ai.Name} follows</span>
            {settingsSummary && <span className="text-[var(--muted)]"> · {settingsSummary}</span>}
          </summary>
          <div className="mt-3">{settingsSlot}</div>
        </details>
      )}

      {generating && <ProgressBar pct={progress.pct} stage={progress.stage} />}
      {error && <p className="text-sm text-[var(--bad)]">{error}</p>}

      <GateBanner gate={gate} />

      {suggestion && (
        <>
          {generating && (
            <p className="text-sm text-[var(--muted)]">
              Below are your previous swaps from {new Date(suggestion.createdAt).toLocaleString()}; the new ones replace them when {ai.name} finishes.
            </p>
          )}
          <div className={`rounded bg-[var(--bg)] p-3 text-sm ${generating ? "opacity-60" : ""}`}>
            <span className="font-medium">Summary: </span>
            {suggestion.summary}
            {suggestion.sim && (
              <span className="block mt-1 text-xs">
                Based on{" "}
                <a className="underline" href={`/sims/${suggestion.sim.id}`}>run #{suggestion.sim.id}</a>
                {(suggestion.sim.runs?.length ?? 1) > 1 && ` and ${suggestion.sim.runs!.length - 1} more run${suggestion.sim.runs!.length === 2 ? "" : "s"} of this version`} ({suggestion.sim.games} games)
                {suggestion.sim.reliable === false
                  ? ": too few games to act on, so these follow the deck checks."
                  : (() => {
                      const acted = suggestion.sim.problems.filter((p) => !p.startsWith("(weak signal")).map((p) => p.split(":")[0]!.toLowerCase());
                      return acted.length ? `, fixing: ${acted.join("; ")}.` : ": no clear problem in the games, so these follow the deck checks.";
                    })()}
              </span>
            )}
            {suggestion.sim && anyAccepted && <RepeatRun simId={suggestion.sim.id} />}
            <span className="block mt-1 text-xs text-[var(--muted)]">
              {modelLabel(suggestion.model)}
              {cost !== undefined && ` · this run cost about ${formatUsd(cost)}`}
            </span>
          </div>

          {suggestion.needed !== undefined && ok.length < suggestion.needed && (
            <p className="text-sm text-[var(--warn)]">
              {ok.length} usable swap{ok.length === 1 ? "" : "s"}; closing the gaps takes about {suggestion.needed}. Decide on these, then
              click “Suggest new swaps” for more.
            </p>
          )}
          <SwapFilters swaps={ok} filter={filter} onFilter={setFilter} onAcceptAll={async (list) => {
            for (const x of list) await onDecide(x, "accept");
          }} busy={!!busySwap} />
          <ul className="space-y-3">
            {ok.filter((s) => !filter || swapCategory(s) === filter).map((s) => (
              <SwapRow
                key={s.id}
                swap={s}
                busy={busySwap === s.id}
                onDecide={onDecide}
                onNeverCut={() => {
                  onKeep(s.cutName ?? s.cut, true);
                  onDecide(s, "reject");
                }}
              />
            ))}
          </ul>
          {!ok.length && <p className="text-sm text-[var(--muted)]">No usable swaps this time. Try “Suggest new swaps”.</p>}

          {blocked.length > 0 && (
            <div>
              <h3 className="text-sm font-semibold mb-1">Rejected automatically ({blocked.length})</h3>
              <ul className="text-sm space-y-1">
                {blocked.map((s) => (
                  <li key={s.id} className="text-[var(--muted)]">
                    <span className="line-through">
                      Cut {s.cut} → Add {s.add}
                    </span>{" "}
                    <span className="text-[var(--bad)]">{s.problems.join("; ")}.</span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {anyAccepted && <BeforeAfter baseline={suggestion.baseline} checks={checks} auditing={auditing} />}

          <details className="text-xs text-[var(--muted)]">
            <summary className="cursor-pointer">How these were made</summary>
            <p className="mt-1">
              {suggestion.candidateCount} candidates from {suggestion.queries.length} Scryfall searches · model {suggestion.model} ·{" "}
              {suggestion.usage.inputTokens.toLocaleString()} input / {suggestion.usage.outputTokens.toLocaleString()} output tokens
              {cost !== undefined && ` (≈ ${formatUsd(cost)})`} ·{" "}
              {new Date(suggestion.createdAt).toLocaleString()}
            </p>
            <ul className="mt-1 font-mono">
              {suggestion.queries.map((q) => (
                <li key={q}>{q}</li>
              ))}
            </ul>
          </details>
        </>
      )}
    </section>
  );
}

/** What swaps from a run will target: its findings, pooled with the deck's other runs of the same version. */
function RunFindings({ deckId, run }: { deckId: string; run: SimRun }) {
  const [ev, setEv] = useState<{ runs: Array<{ id: number; games: number }>; insights: SeatInsights; reliable: boolean; needed: number } | null>(null);
  useEffect(() => {
    let live = true;
    setEv(null);
    fetchJson<{ runs: Array<{ id: number; games: number }>; insights: SeatInsights; reliable: boolean; needed: number }>(`/api/decks/${deckId}/sim-evidence?sim=${run.id}`)
      .then((r) => live && setEv(r))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [deckId, run.id]);
  if (!ev) return <span className="block h-10 animate-pulse rounded bg-[var(--panel-2)]" />;
  const g = groupFindings(ev.insights.findings);
  const pooled = ev.runs.length > 1;
  return (
    <span className="block space-y-1">
      <span className="block text-xs">
        <span className="font-medium">{ev.insights.games} game{ev.insights.games === 1 ? "" : "s"}</span>
        {pooled ? ` from ${ev.runs.length} runs of this version (#${ev.runs.map((r) => r.id).join(", #")})` : ""}
        {ev.reliable ? <span className="text-[var(--ok)]"> · enough to act on</span> : null}
      </span>
      {!ev.reliable ? (
        <span className="block rounded-md border-l-4 border-[var(--warn)] bg-[var(--panel-2)] px-2 py-1 text-sm">
          <span className="font-semibold">{ev.needed} more game{ev.needed === 1 ? "" : "s"} needed.</span> Under {RELIABLE_GAMES} games the patterns could be luck, so
          swaps will follow the deck checks only. Run more games of this version in the Simulate tab: they add up with this run.
        </span>
      ) : g.fix.length ? (
        <ul className="space-y-1 text-sm">
          {g.fix.map((f) => (
            <li key={f.id}>
              <span className="flex flex-wrap items-baseline gap-x-2">
                <span className="font-medium">{f.title}</span>
                <HowSure f={f} />
              </span>
              {helpText(f.roles) && <span className="block text-xs text-[var(--muted)]">Swaps will look for: {helpText(f.roles)!.replace(/^More /, "")}</span>}
            </li>
          ))}
        </ul>
      ) : (
        <span className="block text-sm text-[var(--muted)]">No clear problem in these games, so swaps will mostly follow the deck checks.</span>
      )}
      {ev.reliable && g.early.length > 0 && <span className="block text-xs text-[var(--muted)]">Ignored as too early to tell: {g.early.map((f) => f.title.toLowerCase()).join(", ")}.</span>}
      <a href={`/sims/${run.id}`} className="block text-xs text-[var(--accent)] hover:underline" onClick={(e) => e.stopPropagation()}>See the full report</a>
    </span>
  );
}

/** A swap's kind, for filtering: mana swaps together, otherwise its role. */
export const swapCategory = (s: StoredSwap) => (s.role.startsWith("mana") || s.computed ? "Mana" : s.role.charAt(0).toUpperCase() + s.role.slice(1));

function SwapFilters({
  swaps,
  filter,
  onFilter,
  onAcceptAll,
  busy,
}: {
  swaps: StoredSwap[];
  filter: string | null;
  onFilter: (f: string | null) => void;
  onAcceptAll: (list: StoredSwap[]) => Promise<void>;
  busy: boolean;
}) {
  const [working, setWorking] = useState(false);
  const cats = [...swaps.reduce((m, s) => m.set(swapCategory(s), (m.get(swapCategory(s)) ?? 0) + 1), new Map<string, number>())];
  const pending = swaps.filter((s) => s.decision === "pending" && (!filter || swapCategory(s) === filter));
  if (swaps.length < 2) return null;
  const chip = (on: boolean) => `rounded-full border px-3 py-1 text-sm ${on ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--ink)]" : "border-[var(--line)] text-[var(--muted)] hover:text-[var(--ink)]"}`;
  return (
    <div role="toolbar" aria-label="Filter swaps" className="flex flex-wrap items-center gap-2">
      <button type="button" aria-pressed={!filter} onClick={() => onFilter(null)} className={chip(!filter)}>All {swaps.length}</button>
      {cats.map(([c, n]) => (
        <button key={c} type="button" aria-pressed={filter === c} onClick={() => onFilter(filter === c ? null : c)} className={chip(filter === c)}>{c} {n}</button>
      ))}
      {pending.length > 1 && (
        <button
          type="button"
          disabled={busy || working}
          onClick={async () => {
            setWorking(true);
            try {
              await onAcceptAll(pending);
            } finally {
              setWorking(false);
            }
          }}
          className="ml-auto rounded-lg border border-[var(--line)] bg-[var(--panel-2)] px-3 py-1.5 text-sm disabled:opacity-50"
        >
          {working ? "Accepting…" : `Accept all ${pending.length}${filter ? ` ${filter.toLowerCase()}` : ""} swaps`}
        </button>
      )}
    </div>
  );
}

/** A card face for the swap view: its image when known, else a name tile. */
function SwapCard({ name, images, tone }: { name: string; images?: string[]; tone: "out" | "in" }) {
  const preview = useCardPreview();
  const img = images?.[0] ?? preview?.images.get(name)?.[0];
  const hover = img && preview ? { onMouseEnter: (e: React.MouseEvent) => preview.show(name, e.clientX, e.clientY, e.currentTarget as Element), onMouseMove: (e: React.MouseEvent) => preview.move(e.clientX, e.clientY), onMouseLeave: preview.hide } : {};
  return (
    <figure className="m-0 w-[92px] text-center">
      <div
        className="flex h-[128px] w-[92px] items-center justify-center overflow-hidden rounded-md border p-1 text-xs"
        style={{ borderColor: tone === "out" ? "color-mix(in srgb, var(--bad) 50%, var(--line))" : "color-mix(in srgb, var(--ok) 50%, var(--line))", opacity: tone === "out" ? 0.8 : 1 }}
        {...hover}
      >
        {img ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={img} alt={name} className="h-full w-full rounded object-cover" loading="lazy" />
        ) : (
          <span className={tone === "out" ? "line-through" : "font-semibold"}>{name}</span>
        )}
      </div>
      <figcaption className="mt-1 text-xs" style={{ color: tone === "out" ? "var(--bad)" : "var(--ok)" }}>{tone === "out" ? "Out" : "In"}</figcaption>
    </figure>
  );
}

function SwapRow({
  swap: s,
  busy,
  onDecide,
  onNeverCut,
}: {
  swap: StoredSwap;
  busy: boolean;
  onDecide: (s: StoredSwap, a: "accept" | "reject" | "undo") => void | Promise<void>;
  onNeverCut: () => void;
}) {
  const [showText, setShowText] = useState(false);
  const cut = s.cutName ?? s.cut;
  const add = s.addName ?? s.add;
  return (
    <li className={`flex flex-wrap items-center gap-4 rounded-xl border p-4 ${s.decision === "accepted" ? "border-[color-mix(in_srgb,var(--ok)_45%,var(--line))]" : "border-[var(--line)]"} ${s.decision === "rejected" ? "opacity-60" : ""}`}>
      <div className="flex flex-none items-center gap-3">
        <SwapCard name={cut} tone="out" />
        <svg aria-hidden width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="text-[var(--muted)]"><path d="M4 12h15M14 6l6 6-6 6" /></svg>
        <SwapCard name={add} images={s.addImages} tone="in" />
      </div>
      <div className="min-w-0 flex-[999_1_340px] space-y-1.5">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-sm">
            <CardName name={cut} /> <span className="text-[var(--muted)]">→</span> <CardName name={add} className="font-semibold" />
          </span>
          <Badge tone="muted">{s.role}</Badge>
          {s.computed && <Badge tone="accent" title="Worked out by the app from your mana sources, not chosen by the AI">computed by the app</Badge>}
          {s.weak && s.decision === "pending" && <Badge tone="warn" title={s.weak}>weak evidence</Badge>}
          {s.decision === "accepted" && <Badge tone="ok">applied</Badge>}
          {s.decision === "rejected" && <Badge tone="muted">rejected by you</Badge>}
        </div>
        <p className="text-sm">{s.reason}</p>
        {!s.computed && s.fixes && !s.weak && (
          <p className="text-sm">
            <span className="text-[var(--muted)]">Fixes: </span>
            <span className="font-medium">{s.fixes}</span>
          </p>
        )}
        {s.weak && (
          <p className="rounded-md border-l-4 border-[var(--warn)] bg-[var(--panel-2)] px-2 py-1 text-sm">
            <span className="font-semibold">Weak evidence.</span> {s.weak} Accept it only if you agree with the reason yourself.
          </p>
        )}
        {!s.computed && (
          <div className="text-sm">
            <span className="text-[var(--muted)]">Why this card: </span>
            {s.verifiedQuote ? (
              <>
                <q className="italic">{s.verifiedQuote}</q> <span className="text-xs text-[var(--muted)]">(Scryfall text)</span>
              </>
            ) : (
              <span className="text-[var(--muted)]">{s.quoteRejected ? "The quoted text did not match the card, so it is not shown." : "No quote given."}</span>
            )}{" "}
            <button className="text-xs text-[var(--accent)] hover:underline" onClick={() => setShowText(!showText)}>
              {showText ? "hide card text" : "show full card text"}
            </button>
          </div>
        )}
        {showText && s.addOracleText && (
          <p className="whitespace-pre-line rounded bg-[var(--bg)] p-2 text-xs">
            {s.addManaCost && <span className="font-mono">{s.addManaCost} · </span>}
            {s.addTypeLine && <span>{s.addTypeLine}{"\n"}</span>}
            {s.addOracleText}
          </p>
        )}
      </div>
      <div className="ml-auto flex flex-none flex-col items-end gap-1.5">
        {s.decision === "pending" ? (
          <>
            <span className="flex gap-2">
              <button disabled={busy} onClick={() => void onDecide(s, "accept")} className="rounded-lg bg-[var(--accent)] px-4 py-1.5 text-sm font-semibold text-[var(--on-accent)] disabled:opacity-50">
                {busy ? "Applying…" : "Accept"}
              </button>
              <button disabled={busy} onClick={() => void onDecide(s, "reject")} className="rounded-lg border border-[var(--line)] px-3 py-1.5 text-sm disabled:opacity-50">
                Reject
              </button>
            </span>
            <button
              disabled={busy}
              onClick={onNeverCut}
              title={`Reject this swap and never suggest cutting ${cut} in this deck`}
              className="text-xs text-[var(--muted)] hover:underline disabled:opacity-50"
            >
              Never cut {cut}
            </button>
          </>
        ) : (
          <button disabled={busy} onClick={() => void onDecide(s, "undo")} className="rounded-lg border border-[var(--line)] px-3 py-1.5 text-sm disabled:opacity-50">
            {busy ? "Working…" : s.decision === "accepted" ? "✓ Accepted · undo" : "Undo"}
          </button>
        )}
      </div>
    </li>
  );
}

function GateBanner({ gate }: { gate: FinalGate }) {
  if (gate.ready) {
    return (
      <p className="text-sm" style={{ color: "var(--ok)" }}>
        ✓ Ready as a final list: 100 cards, legal, inside color identity, Game Changers within the cap.
      </p>
    );
  }
  return (
    <div className="text-sm" style={{ color: "var(--bad)" }}>
      ✕ Not final yet:
      <ul className="list-disc pl-5">
        {gate.problems.map((p) => (
          <li key={p}>{p}</li>
        ))}
      </ul>
    </div>
  );
}

function BeforeAfter({ baseline, checks, auditing }: { baseline: Suggestion["baseline"]; checks: Check[]; auditing: boolean }) {
  const now = new Map(checks.map((c) => [c.id, c]));
  const rows = baseline.filter((b) => now.has(b.id));
  return (
    <div>
      <h3 className="text-sm font-semibold mb-1">
        Before → after {auditing && <span className="font-normal text-[var(--muted)]">· re-auditing, “Now” is updating…</span>}
      </h3>
      <table className={`w-full text-sm tabular-nums ${auditing ? "opacity-50" : ""}`}>
        <thead className="text-left text-[var(--muted)]">
          <tr className="border-b border-[var(--line)]">
            <th className="py-1">Check</th>
            <th className="py-1">Before</th>
            <th className="py-1">Now</th>
            <th className="py-1">Target</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((b) => {
            const c = now.get(b.id)!;
            const changed = c.value !== b.value || c.status !== b.status;
            return (
              <tr key={b.id} className={`border-b border-[var(--line)] last:border-0 ${changed ? "font-medium" : "text-[var(--muted)]"}`}>
                <td className="py-1">{b.label}</td>
                <td className="py-1">
                  <span className="inline-flex items-center gap-2">{b.value} <StatusPill status={b.status} direction={b.direction} range={b.range} /></span>
                </td>
                <td className="py-1">
                  <span className="inline-flex items-center gap-2">{c.value} <StatusPill status={c.status} direction={c.direction} range={c.range} /></span>
                </td>
                <td className="py-1">{c.target}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** After accepting swaps that came from a simulation, re-run it with the same seed to see if they helped. */
function RepeatRun({ simId }: { simId: number }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <span className="mt-2 flex flex-wrap items-center gap-2 text-xs">
      <button
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          try {
            const res = await fetch(`/api/sims/${simId}/repeat`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
            const j = (await res.json()) as { sim?: { id: number }; error?: string };
            if (!res.ok || !j.sim) throw new Error(j.error ?? `HTTP ${res.status}`);
            window.location.href = `/sims/${j.sim.id}`;
          } catch (e) {
            setError((e as Error).message);
            setBusy(false);
          }
        }}
        className="rounded border border-[var(--accent)] px-2 py-0.5 text-[var(--accent)] disabled:opacity-50"
      >
        {busy ? "Starting…" : `Test the accepted swaps: repeat simulation #${simId}`}
      </button>
      <span className="text-[var(--muted)]">Same opponents and shuffles, so the result shows whether the swaps helped.</span>
      {error && <span className="text-[var(--bad)]">{error}</span>}
    </span>
  );
}
