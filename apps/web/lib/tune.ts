import { planText, winConCards } from "./wincons";
import { nearComboCandidates } from "./nearCombos";
import {
  DEFAULT_NEVER_CUT,
  newFailuresAfterSwap,
  swapsNeeded,
  type Card,
  type CheckStatus,
  type CheckedSwap,
  applySwapToText,
  buildCandidates,
  buildTuningPrompt,
  checkSwaps,
  getPreset,
  forgeCardName,
  isVerified,
  planCandidateQueries,
  simEvidence,
  basicCounts,
  basicLandColors,
  planBasicSwaps,
  type Color,
  type Role,
  type SimEvidence,
} from "@commander-tuner/core";
import { pooledEvidence } from "./simPool";
import { blockedBy, historyLines, ledger, recordSwap } from "./ledger";
import type Anthropic from "@anthropic-ai/sdk";
import { getDb } from "./db";
import { type DeckRow, getDeck, updateDeck } from "./decks";
import { getScryfall } from "./scryfall";
import { analysisJob } from "./jobs";
import type { Progress } from "./analyze";
import { askForSwapPlan } from "./claude";
import { getTuningModel } from "./models";
import { listVersions, saveVersion } from "./versions";

export type Decision = "pending" | "accepted" | "rejected";

export interface StoredSwap extends CheckedSwap {
  decision: Decision;
  /** Image URLs of the added card, for hover previews (it is not in the deck yet). */
  addImages?: string[];
  addManaCost?: string;
  addTypeLine?: string;
  /** Computed by the app (e.g. a basic land swap for a short splash color), not chosen by the model. */
  computed?: boolean;
  /** Set when the swap doesn't name a real problem it fixes, or rests only on "never cast". */
  weak?: string;
}

/** A swap is weak when it names nothing it fixes, or only that the card wasn't cast in simulations. */
export function weakness(s: { fixes?: string; reason: string }): { weak?: string } {
  const f = (s.fixes ?? "").trim();
  if (!f || /^none\b/i.test(f)) return { weak: "It doesn't name a problem or a deck check it fixes." };
  if (/\b(never|rarely|not|wasn't|was not) (been )?cast\b|\bunused\b/i.test(f)) return { weak: "Its only reason is that the card wasn't cast in simulations, which is weak evidence (it may never have been drawn)." };
  return {};
}

export interface Suggestion {
  /** The list before this batch's swaps has been saved as a version. */
  snapshotSaved?: boolean;
  id: number;
  deckId: number;
  createdAt: string;
  summary: string;
  swaps: StoredSwap[];
  /** Check values when the suggestion was made, for before/after comparison. */
  baseline: Array<{ id: string; label: string; value: string; status: CheckStatus; target: string; direction?: "below" | "above"; range?: boolean }>;
  candidateCount: number;
  /** Swaps the gaps call for (computed by the app). */
  needed?: number;
  queries: string[];
  model: string;
  usage: { inputTokens: number; outputTokens: number };
  /** The simulation run whose evidence was used, if any (pooled with `runs`; `reliable` = enough games to act on). */
  sim?: { id: number; seat: number; games: number; problems: string[]; runs?: number[]; reliable?: boolean };
  /** Made by the auto-tuner (not on request). */
  auto?: boolean;
}

const imagesOf = (c: Card) => (c.faceImageUris?.length ? c.faceImageUris : c.imageUri ? [c.imageUri] : []);

/**
 * Candidates from Scryfall → Claude picks swaps from them → code checks every swap.
 * Nothing here asks the model for numbers or card text.
 */
export async function generateSuggestion(
  deck: DeckRow,
  onProgress: (p: Progress) => void,
  opts: { model?: string; client?: Anthropic; simId?: number } = {},
): Promise<Suggestion> {
  const model = getTuningModel(opts.model);
  const job = analysisJob(deck);
  const relay = (p: Progress) => onProgress({ pct: Math.round(p.pct * 0.2), stage: `Auditing: ${p.stage}` });
  job.listeners.add(relay);
  let a;
  try {
    a = await job.promise;
  } finally {
    job.listeners.delete(relay);
  }
  const preset = getPreset(deck.settings.bracketId);
  const identity = a.validation.commanderIdentity;
  const onlyNames = deck.settings.arenaOnly ? { names: await getScryfall().arenaNames(), label: "MTG Arena" } : undefined;
  const ctx = { deck: a.entries, preset, identity, rules: a.rules, gameChangers: a.audit.metrics.gameChangers!.value, ...(onlyNames ? { onlyNames } : {}) };

  // Evidence from simulated games this deck played (any seat), computed from the Forge logs.
  let sim: { evidence: SimEvidence; roles: Role[]; meta: NonNullable<Suggestion["sim"]> } | undefined;
  const rolesOf = (n: string) => a.audit.cards.find((c) => c.name === n)?.classification.roles;
  // Key cards of the chosen win conditions are protected like rule-protected cards, with the reason shown.
  const winCons = winConCards(deck.settings);
  const protectedCards: Array<[string, string]> = [...winCons, ...a.protectedCards];
  const protectedBy = new Map<string, string>();
  for (const [n, why] of protectedCards) if (!protectedBy.has(n)) protectedBy.set(n, why);
  const keep = [...new Set([...DEFAULT_NEVER_CUT, ...(deck.settings.keep ?? [])])];
  if (opts.simId) {
    const pool = pooledEvidence(deck.id, opts.simId);
    if (!pool) throw new Error("That simulation run has no recorded games of this deck to learn from yet.");
    const byForge = new Map(a.entries.filter(isVerified).map((e) => [forgeCardName(e.card), e.card.name]));
    // Held cards look unused: reactive cards, combo pieces and protected cards are never "never cast" evidence.
    const comboCards = new Set(a.audit.combos.flatMap((c) => c.cards));
    const exempt = (n: string) =>
      (rolesOf(n) ?? []).some((r) => r === "removal" || r === "wipe" || r === "protection") || comboCards.has(n) || protectedBy.has(n) || keep.includes(n);
    const { evidence, roles } = simEvidence(pool.insights, pool.seats, (n) => byForge.get(n) ?? n, { exempt, planCards: winCons.map(([n]) => n) });
    sim = { evidence, roles, meta: { id: opts.simId, seat: pool.seat, games: pool.insights.games, problems: evidence.problems, runs: pool.runs.map((r) => r.id), reliable: pool.reliable } };
  }

  const queries = planCandidateQueries({ audit: a.audit, preset, identity, rules: a.rules, extraRoles: sim?.roles, arenaOnly: !!deck.settings.arenaOnly });
  const scryfall = getScryfall();
  const results = [];
  for (const [i, q] of queries.entries()) {
    onProgress({ pct: 20 + Math.round((i / queries.length) * 25), stage: `Searching Scryfall for ${q.role} candidates (${i + 1} of ${queries.length})` });
    results.push({ query: q, cards: await scryfall.search(q.query, { maxResults: 60 }) });
  }
  const candidates = buildCandidates(results, ctx);
  // Cards that complete a combo the deck is one card away from (already checked against the deck's rules).
  let near: { cards: string[]; lines: string[] } = { cards: [], lines: [] };
  try {
    onProgress({ pct: 46, stage: "Checking Commander Spellbook for combos one card away" });
    near = await nearComboCandidates(deck);
    const missing = near.cards.filter((n) => !candidates.some((c) => c.card.name === n) && !a.entries.some((e) => e.card?.name === n));
    if (missing.length) {
      const { found } = await scryfall.resolveNames(missing);
      for (const card of found.values()) if (!candidates.some((c) => c.card.oracleId === card.oracleId)) candidates.push({ card, roles: ["wincon"] });
    }
  } catch {
    // Spellbook unreachable: tune without near-miss combos.
  }
  if (!candidates.length) throw new Error("Scryfall returned no candidate cards for this deck's needs.");

  const commanders = a.entries.filter((e) => e.isCommander).filter(isVerified).map((e) => e.card);
  const previous = latestSuggestion(deck.id);
  const avoid = previous?.swaps.filter((s) => s.decision === "rejected").map((s) => `${s.cutName ?? s.cut} -> ${s.addName ?? s.add}`);
  const needed = Math.max(swapsNeeded(a.audit, preset), sim?.evidence.minSwaps ?? 0);
  const prompt = buildTuningPrompt({
    commanders,
    entries: a.entries,
    audit: a.audit,
    preset,
    candidates,
    keep,
    avoid,
    plan: planText(deck.settings),
    protectedLines: [...protectedBy].map(([n, rule]) => `${n} (${rule})`),
    combos: a.audit.combos.map((c) => `${c.cards.join(" + ")}: ${c.produces.slice(0, 3).join(", ")}`),
    nearCombos: near.lines,
    simulation: sim?.evidence,
    history: historyLines(deck.id),
  });
  const asking = `Asking ${model.label} to choose from ${candidates.length} candidates`;
  onProgress({ pct: 50, stage: `${asking}…` });
  const clock = (sec: number) => `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")}`;
  const plan = await askForSwapPlan(prompt, model, opts.client, (p) =>
    onProgress({
      // Thinking fills 50–75%, writing the answer 75–90% (a typical answer is a few thousand characters).
      pct: p.phase === "writing" ? Math.min(90, 75 + Math.round(p.chars / 400)) : Math.min(75, 50 + Math.round(p.seconds / 8)),
      stage:
        p.phase === "writing"
          ? `${model.label} is writing the swaps · ${clock(p.seconds)}`
          : p.phase === "thinking"
            ? `${model.label} is thinking it over · ${clock(p.seconds)}${/opus/.test(model.id) ? " (Opus often takes 2–5 minutes)" : ""}`
            : `${asking} · waiting for a reply · ${clock(p.seconds)}`,
    }),
  );

  onProgress({ pct: 92, stage: "Checking every suggested card against Scryfall data" });
  // Look up any card Claude named outside the candidate list, so the rejection can say why.
  const outside = plan.swaps.map((s) => s.add).filter((n) => !candidates.some((c) => c.card.name.toLowerCase() === n.toLowerCase()));
  const extra = outside.length ? (await scryfall.resolveNames(outside)).found : new Map<string, Card>();
  const lookup = (n: string) => extra.get(n) ?? (scryfall.cache.getByName(n) as Card | undefined);
  const checked = checkSwaps(plan.swaps, { ...ctx, candidates, lookup, keep, rolesOf, protectedBy });
  // Re-audit each remaining swap on its own: reject any that would make a passing check fail.
  for (const s of checked) {
    if (s.status !== "ok") continue;
    const cand = candidates.find((c) => c.card.name === s.addName)!;
    const fails = newFailuresAfterSwap(a.audit, a.entries, preset, { cut: s.cutName!, add: cand.card, addRoles: cand.roles }, deck.settings.deck);
    if (fails.length) {
      s.status = "rejected";
      s.problems.push(...fails);
    }
  }
  // The deck's history: no flip-flopping on cards, no repeating swaps that were tried and failed.
  const past = ledger(deck.id);
  for (const s of checked) {
    if (s.status !== "ok") continue;
    const why = blockedBy(past, s.cutName!, s.addName!);
    if (why) {
      s.status = "rejected";
      s.problems.push(`Blocked by this deck's history: ${why}`);
    }
  }
  const byName = new Map(candidates.map((c) => [c.card.name, c.card]));
  const swaps: StoredSwap[] = checked.map((s) => {
    const card = s.addName ? byName.get(s.addName) : undefined;
    return { ...s, decision: "pending", ...weakness(s), addImages: card ? imagesOf(card) : undefined, addManaCost: card?.manaCost, addTypeLine: card?.typeLine };
  });

  // Basic land swaps for splash colors short of sources: computed by code from the audit's colors.
  const names: Partial<Record<Color, string>> = {};
  for (const e of a.entries) {
    if (!e.card) continue;
    for (const col of basicLandColors([e.card.name])) if (!names[col] || /^snow-covered/i.test(names[col]!)) names[col] = e.card.name;
  }
  const plans = planBasicSwaps(a.audit.colors, basicCounts(a.entries), 3, names);
  if (plans.length) {
    const found = (await scryfall.resolveNames([...new Set(plans.map((p) => p.add))])).found;
    const basicSwaps: StoredSwap[] = [];
    plans.forEach((p, i) => {
      const card = found.get(p.add);
      basicSwaps.push({
        id: `basic-${i}-${Date.now()}`,
        cut: p.cut,
        add: p.add,
        cutName: p.cut,
        addName: card?.name ?? p.add,
        role: `mana: ${p.color}`,
        reason: p.reason,
        status: "ok",
        problems: [],
        decision: "pending",
        computed: true,
        addImages: card ? imagesOf(card) : undefined,
        addManaCost: card?.manaCost,
        addTypeLine: card?.typeLine,
      });
    });
    swaps.unshift(...basicSwaps);
  }

  const createdAt = new Date().toISOString();
  const data = {
    summary: plan.summary,
    swaps,
    baseline: a.audit.checks.map((c) => ({ id: c.id, label: c.label, value: c.value, status: c.status, target: c.target, direction: c.direction, range: c.range })),
    candidateCount: candidates.length,
    needed,
    queries: queries.map((q) => q.query),
    model: plan.model,
    usage: plan.usage,
    ...(sim ? { sim: sim.meta } : {}),
  };
  const info = getDb().prepare("INSERT INTO suggestions (deck_id, json, created_at) VALUES (?, ?, ?)").run(deck.id, JSON.stringify(data), createdAt);
  return { id: Number(info.lastInsertRowid), deckId: deck.id, createdAt, ...data };
}

type Row = { id: number; deck_id: number; json: string; created_at: string };
const fromRow = (r: Row): Suggestion => ({ id: r.id, deckId: r.deck_id, createdAt: r.created_at, ...JSON.parse(r.json) });

/** Every suggestion made for a deck, oldest first. */
export function allSuggestions(deckId: number): Suggestion[] {
  return (getDb().prepare("SELECT * FROM suggestions WHERE deck_id = ? ORDER BY id").all(deckId) as Row[]).map(fromRow);
}

export function latestSuggestion(deckId: number): Suggestion | undefined {
  const r = getDb().prepare("SELECT * FROM suggestions WHERE deck_id = ? ORDER BY id DESC LIMIT 1").get(deckId) as Row | undefined;
  return r ? fromRow(r) : undefined;
}

/**
 * Accept (apply to the list), reject, or undo a swap. Accepting edits the deck text one-for-one;
 * undo reverses it. The caller re-runs the audit afterwards.
 */
export function decideSwap(deckId: number, suggestionId: number, swapId: string, action: "accept" | "reject" | "undo"): Suggestion {
  const db = getDb();
  const r = db.prepare("SELECT * FROM suggestions WHERE id = ? AND deck_id = ?").get(suggestionId, deckId) as Row | undefined;
  if (!r) throw new Error("Suggestion not found");
  const sug = fromRow(r);
  const swap = sug.swaps.find((s) => s.id === swapId);
  if (!swap) throw new Error("Swap not found");
  if (swap.status !== "ok") throw new Error("This swap was rejected by the app's checks and cannot be applied.");
  const deck = getDeck(db, deckId)!;

  if (action === "accept" && swap.decision !== "accepted") {
    // Keep the list as it was before this batch of swaps, so it can be compared or restored.
    // (The auto-tuner saves its own versions; skip lists that are already saved.)
    if (!sug.auto && !sug.snapshotSaved && !listVersions(deckId).some((v) => v.text === deck.text)) saveVersion(deck, "Before accepting suggested swaps");
    sug.snapshotSaved = true;
    updateDeck(db, deckId, { text: applySwapToText(deck.text, swap.cutName!, swap.addName!) });
    swap.decision = "accepted";
    if (!swap.computed) recordSwap(deckId, { cut: swap.cutName!, add: swap.addName!, source: sug.auto ? "auto" : "you", outcome: "accepted" });
  } else if (action === "undo" && swap.decision === "accepted") {
    updateDeck(db, deckId, { text: applySwapToText(deck.text, swap.addName!, swap.cutName!) });
    swap.decision = "pending";
    if (!swap.computed) recordSwap(deckId, { cut: swap.cutName!, add: swap.addName!, source: "you", outcome: "undone" });
  } else if (action === "reject") {
    swap.decision = "rejected";
    if (!swap.computed && swap.cutName && swap.addName) recordSwap(deckId, { cut: swap.cutName, add: swap.addName, source: "you", outcome: "rejected" });
  } else if (action === "undo" && swap.decision === "rejected") {
    swap.decision = "pending";
  }
  const { id: _id, deckId: _d, createdAt: _c, ...data } = sug;
  db.prepare("UPDATE suggestions SET json = ? WHERE id = ?").run(JSON.stringify(data), suggestionId);
  return sug;
}

/** Every swap you accepted for this deck, oldest first (across all suggestion runs). */
export function acceptedChanges(deckId: number): Array<{ cut: string; add: string; reason: string; role: string; at: string }> {
  const rows = getDb().prepare("SELECT * FROM suggestions WHERE deck_id = ? ORDER BY id").all(deckId) as Row[];
  return rows.flatMap((r) => {
    const sug = fromRow(r);
    return sug.swaps
      .filter((s) => s.decision === "accepted")
      .map((s) => ({ cut: s.cutName ?? s.cut, add: s.addName ?? s.add, reason: s.reason, role: s.role, at: sug.createdAt }));
  });
}
