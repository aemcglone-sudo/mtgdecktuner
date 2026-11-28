"use client";

import { useState } from "react";
import type { Check, FinalGate } from "@commander-tuner/core";
import type { Suggestion, StoredSwap } from "@/lib/tune";
import { Badge, StatusPill, panel } from "./ui";
import { CardName, useCardPreview } from "./CardPreview";
import { ProgressBar } from "./ProgressBar";
import { TUNING_MODELS, formatUsd, runCost } from "@/lib/models";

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
  simRuns = [],
  simId = null,
  onSimChange,
}: {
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
  /** Simulation runs this deck played in, to learn from. */
  simRuns?: SimRun[];
  simId?: number | null;
  onSimChange?: (id: number | null) => void;
}) {
  const [filter, setFilter] = useState<string | null>(null);
  const cost = suggestion ? runCost(suggestion.model, suggestion.usage) : undefined;
  const ok = suggestion?.swaps.filter((s) => s.status === "ok") ?? [];
  const blocked = suggestion?.swaps.filter((s) => s.status === "rejected") ?? [];
  const anyAccepted = ok.some((s) => s.decision === "accepted");

  return (
    <section id="tuning" className={`${panel} p-4 space-y-4 scroll-mt-4`}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="font-semibold">Tuning suggestions</h2>
          <p className="text-sm text-[var(--muted)] max-w-2xl">
            The app searches Scryfall for cards that fit your colors, legality and bracket, and fill the roles where checks fail.
            Claude chooses swaps only from that list; anything else is rejected automatically. Accept or reject each swap; the
            audit re-runs after every change.
          </p>
        </div>
        <div className="flex flex-col items-end gap-1 shrink-0">
          <button
            onClick={onGenerate}
            disabled={generating}
            className="rounded-md bg-[var(--accent)] px-4 py-2 text-sm font-medium text-[var(--on-accent)] disabled:opacity-50"
          >
            {generating ? "Working…" : suggestion ? "Suggest again" : "Suggest swaps with Claude"}
          </button>
          <label className="text-xs text-[var(--muted)]">
            Model{" "}
            <select
              value={model}
              disabled={generating}
              onChange={(e) => onModelChange(e.target.value)}
              className="rounded border border-[var(--line)] bg-[var(--panel)] px-1 py-0.5 text-[var(--ink)]"
            >
              {TUNING_MODELS.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label} · {m.blurb} (${m.inputPerM} / ${m.outputPerM} per M tokens)
                </option>
              ))}
            </select>
          </label>
          {simRuns.length > 0 && (
            <label className="text-xs text-[var(--muted)]">
              Learn from simulated games{" "}
              <select
                value={simId ?? ""}
                disabled={generating}
                onChange={(e) => onSimChange?.(e.target.value ? Number(e.target.value) : null)}
                className="max-w-[22rem] rounded border border-[var(--line)] bg-[var(--panel)] px-1 py-0.5 text-[var(--ink)]"
              >
                <option value="">no</option>
                {simRuns.map((r) => (
                  <option key={r.id} value={r.id}>
                    Run #{r.id}: won {r.wins} of {r.games} vs {r.opponents.join(", ")}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
      </div>

      {settingsSlot}

      {generating && <ProgressBar pct={progress.pct} stage={progress.stage} />}
      {error && <p className="text-sm text-[var(--bad)]">{error}</p>}

      <GateBanner gate={gate} />

      {suggestion && (
        <>
          <div className="rounded bg-[var(--bg)] p-3 text-sm">
            <span className="font-medium">Claude&apos;s summary: </span>
            {suggestion.summary}
            {suggestion.sim && (
              <span className="block mt-1 text-xs">
                Used evidence from{" "}
                <a className="underline" href={`/sims/${suggestion.sim.id}`}>simulation #{suggestion.sim.id}</a> ({suggestion.sim.games} games)
                {suggestion.sim.problems.length ? `: ${suggestion.sim.problems.map((p) => p.split(":")[0]).join("; ")}` : ""}.
              </span>
            )}
            {suggestion.sim && anyAccepted && <RepeatRun simId={suggestion.sim.id} />}
            <span className="block mt-1 text-xs text-[var(--muted)]">
              {TUNING_MODELS.find((m) => suggestion.model.startsWith(m.id))?.label ?? suggestion.model}
              {cost !== undefined && ` · this run cost about ${formatUsd(cost)}`}
            </span>
          </div>

          {suggestion.needed !== undefined && ok.length < suggestion.needed && (
            <p className="text-sm text-[var(--warn)]">
              {ok.length} usable swap{ok.length === 1 ? "" : "s"}; closing the gaps takes about {suggestion.needed}. Decide on these, then
              click “Suggest again” for more.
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
          {!ok.length && <p className="text-sm text-[var(--muted)]">No usable swaps this time. Try “Suggest again”.</p>}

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
  const hover = img && preview ? { onMouseEnter: (e: React.MouseEvent) => preview.show(name, e.clientX, e.clientY), onMouseMove: (e: React.MouseEvent) => preview.move(e.clientX, e.clientY), onMouseLeave: preview.hide } : {};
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
          {s.computed && <Badge tone="accent" title="Worked out by the app from your mana sources, not chosen by Claude">computed by the app</Badge>}
          {s.decision === "accepted" && <Badge tone="ok">applied</Badge>}
          {s.decision === "rejected" && <Badge tone="muted">rejected by you</Badge>}
        </div>
        <p className="text-sm">{s.reason}</p>
        {!s.computed && (
          <div className="text-sm">
            <span className="text-[var(--muted)]">Why this card: </span>
            {s.verifiedQuote ? (
              <>
                <q className="italic">{s.verifiedQuote}</q> <span className="text-xs text-[var(--muted)]">(Scryfall text)</span>
              </>
            ) : (
              <span className="text-[var(--muted)]">{s.quoteRejected ? "Claude's quote did not match the card, so it is not shown." : "No quote given."}</span>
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
