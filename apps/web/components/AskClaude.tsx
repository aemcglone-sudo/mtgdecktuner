"use client";

import { useEffect, useState } from "react";
import type { GameRecord, GameReview } from "@commander-tuner/core";
import { DEFAULT_TUNING_MODEL, TUNING_MODELS, formatUsd } from "@/lib/models";
import type { ClaudeReview, CoachWhy } from "@/lib/coachAi";

/** The model picked on the deck page (Claude features share one choice), else the default. */
function savedModel(): string {
  try {
    const m = localStorage.getItem("ct.tuningModel");
    if (m && TUNING_MODELS.some((x) => x.id === m)) return m;
  } catch {}
  return DEFAULT_TUNING_MODEL;
}
const label = (id: string) => TUNING_MODELS.find((m) => id.startsWith(m.id))?.label ?? id;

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
      const r = await post<CoachWhy>(`/api/table/${tableId}/why`, { coachSays: coachText(), prompt, question, log: log.slice(-60), plan, model: savedModel() });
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
        <button onClick={() => setOpen(true)} className="text-xs font-medium text-[var(--coach)] hover:underline" title="Claude looks at the board, your hand and the Coach's advice, and explains it or suggests something better">
          Ask Claude why…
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
              aria-label="Question for Claude"
            />
            <button onClick={ask} disabled={busy} className="rounded bg-[var(--coach)] px-2 py-1 text-xs font-medium text-white disabled:opacity-50">
              {busy ? "Asking…" : "Ask Claude"}
            </button>
          </div>
          {busy && <Spinner text={`${label(savedModel())} is looking at the board…`} />}
          {error && <p className="text-xs text-[var(--bad)]">{error}</p>}
          {answer && (
            <div className={`rounded-md bg-[var(--coach-soft)] p-2 ${stale ? "opacity-60" : ""}`} aria-label="Claude's answer">
              <div className="mb-0.5 text-xs font-semibold" style={{ color: answer.data.verdict === "differ" ? "var(--warn)" : "var(--coach)" }}>
                {answer.data.verdict === "agree" ? "Claude agrees with the Coach" : answer.data.verdict === "differ" ? "Claude would play it differently" : "Claude's take"}
                {stale && <span className="ml-1 font-normal text-[var(--muted)]">(for an earlier spot)</span>}
              </div>
              <p>{answer.data.explanation}</p>
              {answer.data.instead && <p className="mt-1"><b>Instead:</b> {answer.data.instead}</p>}
              {answer.data.watchOut && <p className="mt-1 text-xs"><b>Watch out:</b> {answer.data.watchOut}</p>}
              <p className="mt-1 text-[10px] text-[var(--muted)]">{label(answer.model)}{answer.cost != null ? ` · ${formatUsd(answer.cost)}` : ""} · Claude can be wrong too.</p>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/** After the game: a review written by Claude from your decisions, the Coach's review and the log. On request only. */
export function ClaudeGameReview({ record, review, log, deckName, plan }: { record: GameRecord; review: GameReview; log: string[]; deckName?: string; plan?: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [res, setRes] = useState<{ data: ClaudeReview; model: string; cost?: number } | null>(null);
  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      setRes(await post<ClaudeReview>("/api/coach/review", { record, review, log, deckName, plan, model: savedModel() }));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="mt-2 rounded-lg border border-[var(--coach)]/40 bg-[var(--panel)] p-3 text-sm" aria-label="Claude's review">
      <div className="flex items-center gap-2">
        <h3 className="font-semibold">Claude's review</h3>
        {!res && (
          <button onClick={run} disabled={busy} className="ml-auto rounded bg-[var(--coach)] px-2 py-1 text-xs font-medium text-white disabled:opacity-50">
            {busy ? "Writing…" : "Ask Claude to review this game"}
          </button>
        )}
      </div>
      {!res && !busy && !error && <p className="mt-1 text-xs text-[var(--muted)]">What you did well, the turns that decided the game, and what to try next time.</p>}
      {busy && <div className="mt-2"><Spinner text={`${label(savedModel())} is reading the game (this can take a minute)…`} /></div>}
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
