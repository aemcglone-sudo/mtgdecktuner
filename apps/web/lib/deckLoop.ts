import { type SimFinding, winRateInterval } from "@commander-tuner/core";
import { getDb } from "./db";
import { getDeck } from "./decks";
import { listSims } from "./forge";
import { insightsFor } from "./simReport";
import { pooledEvidence } from "./simPool";
import { compareSims } from "./simCompare";
import { latestSuggestion } from "./tune";

/**
 * Where a deck stands in the improvement loop: Measure (latest run), Diagnose (its findings),
 * Improve (swaps waiting), Verify (did accepted swaps get tested, and the verdict).
 */
export interface DeckLoop {
  run?: {
    id: number;
    status: string;
    games: number;
    requested: number;
    wins: number;
    rate: number;
    low: number;
    high: number;
    startedAt: string;
    opponents: string[];
    hasLogs: boolean;
    /** The deck was edited after this run. */
    changedSince: boolean;
  };
  /** Problems the latest run supports (moderate or strong), most severe first. */
  findings: Array<Pick<SimFinding, "id" | "severity" | "title" | "detail" | "confidence" | "support" | "roles" | "cards">>;
  /** Games behind the findings (the latest run pooled with other runs of the same version), and games still needed to act on them. */
  sample?: { games: number; runs: number; needed: number };
  /** Runs this deck played, oldest first. */
  history: Array<{ id: number; startedAt: string; games: number; wins: number; rate: number; repeatOf?: number }>;
  suggestion?: { id: number; createdAt: string; pending: number; accepted: number; simId?: number };
  verify: { state: "waiting" | "untested" | "running" | "done"; runId?: number; baseRunId?: number; verdict?: string; verdictText?: string };
}

export function deckLoop(deckId: number): DeckLoop | undefined {
  const deck = getDeck(getDb(), deckId);
  if (!deck) return undefined;
  const runs = listSims(undefined, 200)
    .map((s) => ({ s, seat: s.seats.findIndex((x) => x.deckId === deckId) + 1 }))
    .filter((x) => x.seat > 0);
  const history = runs
    .filter((x) => x.s.games.length > 0)
    .map(({ s, seat }) => ({ id: s.id, startedAt: s.startedAt, games: s.games.length, wins: s.wins[seat - 1] ?? 0, rate: (s.wins[seat - 1] ?? 0) / s.games.length, repeatOf: s.request.repeatOf }))
    .reverse()
    .slice(-8);

  const latest = runs[0];
  let run: DeckLoop["run"];
  let findings: DeckLoop["findings"] = [];
  let sample: DeckLoop["sample"];
  if (latest) {
    const { s, seat } = latest;
    const wins = s.wins[seat - 1] ?? 0;
    const w = winRateInterval(wins, s.games.length);
    run = {
      id: s.id,
      status: s.status,
      games: s.games.length,
      requested: s.request.games,
      wins,
      rate: w.rate,
      low: w.low,
      high: w.high,
      startedAt: s.startedAt,
      opponents: s.seats.filter((_, i) => i !== seat - 1).map((x) => x.name),
      hasLogs: !!s.seatInfo,
      changedSince: s.seats[seat - 1]!.deckUpdatedAt !== deck.updatedAt,
    };
    // Findings come from the latest finished run with game logs.
    const withLogs = runs.find((x) => x.s.seatInfo && x.s.games.length > 0);
    if (withLogs) {
      // Pooled with the deck's other runs of the same version, as tuning will use them.
      const pool = pooledEvidence(deckId, withLogs.s.id);
      sample = pool ? { games: pool.insights.games, runs: pool.runs.length, needed: pool.needed } : undefined;
      const ins = pool?.insights ?? insightsFor(withLogs.s).find((i) => i.seat === withLogs.seat);
      const order = { bad: 0, warn: 1, info: 2, good: 3 } as const;
      findings = (ins?.findings ?? [])
        .filter((f) => (f.severity === "bad" || f.severity === "warn") && f.confidence !== "hint" && f.id !== "losing")
        .sort((a, b) => order[a.severity] - order[b.severity] || (b.confidence === "strong" ? 1 : 0) - (a.confidence === "strong" ? 1 : 0))
        .slice(0, 4)
        .map(({ id, severity, title, detail, confidence, support, roles, cards }) => ({ id, severity, title, detail, confidence, support, roles, cards }));
    }
  }

  const sug = latestSuggestion(deckId);
  const suggestion = sug
    ? {
        id: sug.id,
        createdAt: sug.createdAt,
        pending: sug.swaps.filter((x) => x.status === "ok" && x.decision === "pending").length,
        accepted: sug.swaps.filter((x) => x.decision === "accepted").length,
        simId: sug.sim?.id,
      }
    : undefined;

  // Verify: after swaps were accepted, a later run that repeats the evidence run gives the verdict.
  let verify: DeckLoop["verify"] = { state: "waiting" };
  if (suggestion && suggestion.accepted > 0) {
    const base = suggestion.simId ?? runs.find((x) => new Date(x.s.startedAt) < new Date(suggestion.createdAt))?.s.id;
    // A later run that replays the evidence run (same seed) is the fair test; otherwise any later run.
    const later = runs.filter((x) => new Date(x.s.startedAt) > new Date(suggestion.createdAt));
    const after = later.find((x) => base !== undefined && x.s.request.repeatOf === base) ?? later[0];
    if (!after) verify = { state: "untested", baseRunId: base };
    else if (after.s.status === "running") verify = { state: "running", runId: after.s.id, baseRunId: base };
    else if (base !== undefined && after.s.games.length) {
      try {
        const c = compareSims(base, after.s.id, deckId).comparison;
        verify = { state: "done", runId: after.s.id, baseRunId: base, verdict: c.verdict, verdictText: c.verdictText };
      } catch {
        verify = { state: "done", runId: after.s.id, baseRunId: base };
      }
    } else verify = { state: "untested", baseRunId: base };
  }

  return { run, findings, ...(sample ? { sample } : {}), history, suggestion, verify };
}
