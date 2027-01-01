"use client";

import { useEffect, useState } from "react";
import type { GameRecord, GameReview } from "@commander-tuner/core";
import { formatUsd, modelLabel } from "@/lib/models";
import type { ClaudeReview, CoachWhy, WinPlan } from "@/lib/coachAi";
import { useAi, useModelChoice } from "@/components/useAi";

async function post<T>(url: string, body: unknown): Promise<{ data: T; model: string; cost?: number }> {
  const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({ error: `Request failed (${r.status})` }));
  if (!r.ok || j.error) throw new Error(j.error ?? `Request failed (${r.status})`);
  return j;
}

function Spinner({ text }: { text: string }) {
  return (
    <div className="flex items-center gap-2 text-xs text-[var(--muted)]" role="status">
      <span className="inline-block h-3 w-3 animate-spin rounded-full border-2 border-[var(--coach)] border-t-transparent" />
      {text}
    </div>
  );
}

/**
 * "Ask Claude why": sends the board, your hand and what the Coach says now; Claude explains it or suggests a better
 * play. Only runs when you press the button. `spot` resets the answer when the game moves on (a new turn or phase).
 */
export function AskClaudeWhy({ tableId, spot, coachText, prompt, log, plan }: { tableId: number; spot: string; coachText: () => string; prompt?: string; log: string[]; plan?: string }) {
  const ai = useAi();
  const [model] = useModelChoice();
  const label = (id: string) => ai.models.find((m) => m.id === id)?.label ?? modelLabel(id);
  const [open, setOpen] = useState(false);
  const [question, setQuestion] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [answer, setAnswer] = useState<{ data: CoachWhy; model: string; cost?: number; spot: string } | null>(null);
  useEffect(() => setError(null), [spot]);
  const ask = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await post<CoachWhy>(`/api/table/${tableId}/why`, { coachSays: coachText(), prompt, question, log: log.slice(-60), plan, model });
      setAnswer({ ...r, spot });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const stale = answer && answer.spot !== spot;
  return (
    <div className="mt-2 border-t border-[var(--coach)]/30 pt-2 text-sm">
      {!open && !answer ? (
        <button onClick={() => setOpen(true)} className="text-xs font-medium text-[var(--coach)] hover:underline" title={`${ai.Name} looks at the board, your hand and the Coach's advice, and explains it or suggests something better`}>
          Ask {ai.name} why…
        </button>
      ) : (
        <div className="space-y-1.5">
          <div className="flex gap-1">
            <input
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && !busy && ask()}
              placeholder="Why this play? (or ask anything about this spot)"
              className="min-w-0 flex-1 rounded border border-[var(--line)] bg-[var(--bg)] px-2 py-1 text-xs"
              aria-label="Question for the AI"
            />
            <button onClick={ask} disabled={busy} className="rounded bg-[var(--coach)] px-2 py-1 text-xs font-medium text-white disabled:opacity-50">
              {busy ? "Asking…" : `Ask ${ai.name}`}
            </button>
          </div>
          {busy && <Spinner text={`${label(model)} is looking at the board…`} />}
          {error && <p className="text-xs text-[var(--bad)]">{error}</p>}
          {answer && (
            <div className={`rounded-md bg-[var(--coach-soft)] p-2 ${stale ? "opacity-60" : ""}`} aria-label="AI answer">
              <div className="mb-0.5 text-xs font-semibold" style={{ color: answer.data.verdict === "differ" ? "var(--warn)" : "var(--coach)" }}>
                {answer.data.verdict === "agree" ? `${ai.Name} agrees with the Coach` : answer.data.verdict === "differ" ? `${ai.Name} would play it differently` : `${ai.Name}'s take`}
                {stale && <span className="ml-1 font-normal text-[var(--muted)]">(for an earlier spot)</span>}
              </div>
              <p>{answer.data.explanation}</p>
              {answer.data.instead && <p className="mt-1"><b>Instead:</b> {answer.data.instead}</p>}
              {answer.data.watchOut && <p className="mt-1 text-xs"><b>Watch out:</b> {answer.data.watchOut}</p>}
              <p className="mt-1 text-[10px] text-[var(--muted)]">{label(answer.model)}{answer.cost != null ? ` · ${formatUsd(answer.cost)}` : ""} · {ai.Name} can be wrong too.</p>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

const OUTLOOK: Record<WinPlan["outlook"], { label: string; color: string }> = {
  winning: { label: "You're winning", color: "var(--ok)" },
  ahead: { label: "You're ahead", color: "var(--ok)" },
  even: { label: "An even game", color: "var(--coach)" },
  behind: { label: "You're behind", color: "var(--warn)" },
  long_shot: { label: "A long shot", color: "var(--bad)" },
};

/**
 * "How do I win from here?": any time in a game, the AI reads the board, your hand, what's left in your library and
 * your deck's plan, and lays out a route to victory, its steps, and who stands in the way. Only runs when you press it.
 */
export function AskWinPlan({ tableId, turn, log, plan }: { tableId: number; turn: number; log: string[]; plan?: string }) {
  const ai = useAi();
  const [model] = useModelChoice();
  const label = (id: string) => ai.models.find((m) => m.id === id)?.label ?? modelLabel(id);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [res, setRes] = useState<{ data: WinPlan; model: string; cost?: number; turn: number } | null>(null);
  const [open, setOpen] = useState(true);
  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await post<WinPlan>(`/api/table/${tableId}/win`, { log: log.slice(-60), plan, model });
      setRes({ ...r, turn });
      setOpen(true);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const o = res ? OUTLOOK[res.data.outlook] : undefined;
  return (
    <div className="mt-2 border-t border-[var(--coach)]/30 pt-2 text-sm">
      <button
        onClick={run}
        disabled={busy}
        className="w-full rounded-md border border-[var(--coach)] px-2 py-1.5 text-sm font-semibold text-[var(--coach)] hover:bg-[var(--coach-soft)] disabled:opacity-50"
        title={`${ai.Name} reads the board, your hand, what's left in your library and your deck's plan, and tells you how to win from here`}
      >
        {busy ? "Working out a plan…" : res ? "🏆 Ask again: how do I win from here?" : "🏆 How do I win from here?"}
      </button>
      {busy && <div className="mt-1.5"><Spinner text={`${label(model)} is planning your win (up to a minute)…`} /></div>}
      {error && <p className="mt-1 text-xs text-[var(--bad)]">{error}</p>}
      {res && o && (
        <div className={`mt-2 rounded-md bg-[var(--coach-soft)] p-2 ${res.turn !== turn ? "opacity-70" : ""}`} aria-label="How to win">
          <div className="flex items-baseline justify-between gap-2">
            <span className="text-xs font-bold" style={{ color: o.color }}>{o.label}</span>
            <button onClick={() => setOpen((x) => !x)} className="text-[10px] text-[var(--muted)] hover:underline">
              {res.turn !== turn ? `from turn ${res.turn} · ` : ""}{open ? "hide" : "show"}
            </button>
          </div>
          {open && (
            <div className="mt-1 space-y-1.5">
              <p className="font-medium">{res.data.summary}</p>
              <p>{res.data.route}</p>
              {res.data.steps.length > 0 && (
                <ol className="space-y-0.5">
                  {res.data.steps.map((s, i) => (
                    <li key={i} className="flex gap-1.5">
                      <span className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-[var(--coach)] text-[10px] font-bold text-white">{i + 1}</span>
                      <span><b>{s.when}:</b> {s.what}</span>
                    </li>
                  ))}
                </ol>
              )}
              {res.data.stopThem.length > 0 && (
                <div>
                  <div className="text-xs font-semibold text-[var(--warn)]">In your way</div>
                  <ul className="space-y-0.5 text-xs">
                    {res.data.stopThem.map((t, i) => <li key={i}><b>{t.player}:</b> {t.why} <span className="text-[var(--muted)]">→ {t.answer}</span></li>)}
                  </ul>
                </div>
              )}
              {res.data.backup && <p className="text-xs"><b>Backup plan:</b> {res.data.backup}</p>}
              {res.data.dontDo && <p className="text-xs"><b>Don&apos;t:</b> {res.data.dontDo}</p>}
              <p className="text-[10px] text-[var(--muted)]">{label(res.model)}{res.cost != null ? ` · ${formatUsd(res.cost)}` : ""} · {ai.Name} can be wrong too.</p>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/** After the game: a review written by Claude from your decisions, the Coach's review and the log. On request only. */
export function ClaudeGameReview({ record, review, log, deckName, plan }: { record: GameRecord; review: GameReview; log: string[]; deckName?: string; plan?: string }) {
  const ai = useAi();
  const [model] = useModelChoice();
  const label = (id: string) => ai.models.find((m) => m.id === id)?.label ?? modelLabel(id);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [res, setRes] = useState<{ data: ClaudeReview; model: string; cost?: number } | null>(null);
  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      setRes(await post<ClaudeReview>("/api/coach/review", { record, review, log, deckName, plan, model }));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="mt-2 rounded-lg border border-[var(--coach)]/40 bg-[var(--panel)] p-3 text-sm" aria-label="AI review">
      <div className="flex items-center gap-2">
        <h3 className="font-semibold">{ai.provider === "anthropic" ? "Claude's review" : "AI review"}</h3>
        {!res && (
          <button onClick={run} disabled={busy} className="ml-auto rounded bg-[var(--coach)] px-2 py-1 text-xs font-medium text-white disabled:opacity-50">
            {busy ? "Writing…" : `Ask ${ai.name} to review this game`}
          </button>
        )}
      </div>
      {!res && !busy && !error && <p className="mt-1 text-xs text-[var(--muted)]">What you did well, the turns that decided the game, and what to try next time.</p>}
      {busy && <div className="mt-2"><Spinner text={`${label(model)} is reading the game (this can take a minute)…`} /></div>}
      {error && <p className="mt-1 text-xs text-[var(--bad)]">{error}</p>}
      {res && (
        <div className="mt-2 space-y-2">
          <p>{res.data.summary}</p>
          {res.data.wellDone.length > 0 && (
            <div>
              <div className="text-xs font-semibold text-[var(--ok)]">Done well</div>
              <ul className="ml-4 list-disc">{res.data.wellDone.map((x, i) => <li key={i}>{x}</li>)}</ul>
            </div>
          )}
          {res.data.turningPoints.length > 0 && (
            <div>
              <div className="text-xs font-semibold">Turning points</div>
              <ul className="space-y-0.5">{res.data.turningPoints.map((t, i) => <li key={i}><span className="font-medium">Turn {t.turn}:</span> {t.what}</li>)}</ul>
            </div>
          )}
          {res.data.tryNext.length > 0 && (
            <div>
              <div className="text-xs font-semibold text-[var(--coach)]">Try next game</div>
              <ol className="ml-4 list-decimal">{res.data.tryNext.map((x, i) => <li key={i}>{x}</li>)}</ol>
            </div>
          )}
          <p className="text-[10px] text-[var(--muted)]">{label(res.model)}{res.cost != null ? ` · ${formatUsd(res.cost)}` : ""}</p>
        </div>
      )}
    </section>
  );
}
