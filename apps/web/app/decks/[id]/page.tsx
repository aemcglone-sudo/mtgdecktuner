"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import Link from "next/link";
import { ROLES, ROLE_LABELS, type Role, describePredicate } from "@commander-tuner/core";
import type { Analysis } from "@/lib/analyze";
import type { DeckRow, StoredSettings } from "@/lib/decks";
import { Badge, CardRefList, StatusPill, panel } from "@/components/ui";
import { CurveChart } from "@/components/CurveChart";
import { ProgressBar } from "@/components/ProgressBar";
import { CardName, CardPreviewProvider } from "@/components/CardPreview";
import { CombosPanel } from "@/components/CombosPanel";
import { type SimRun, SuggestionsPanel } from "@/components/SuggestionsPanel";
import { DeckGlance, DeckHealth, DeckHero, ImprovementLoop, artCrop } from "@/components/DeckOverview";
import { BracketBadge, useBracketFits } from "@/components/BracketBadge";
import type { DeckLoop } from "@/lib/deckLoop";
import { TuningSettings } from "@/components/TuningSettings";
import { WinConsPanel } from "@/components/WinConsPanel";
import { ExportPanel } from "@/components/ExportPanel";
import { VersionsPanel } from "@/components/VersionsPanel";
import { VersionTestPanel } from "@/components/VersionTestPanel";
import { DeckSummary } from "@/components/DeckSummary";
import { AutoTestToggle } from "@/components/AutoTest";
import { AutoTunePanel } from "@/components/AutoTunePanel";
import { ProgressPanel } from "@/components/ProgressPanel";
import { ProxyPanel } from "@/components/ProxyPanel";
import { PrimerPanel } from "@/components/PrimerPanel";
import { BuildNotesPanel } from "@/components/BuildNotesPanel";
import { GoldfishPanel } from "@/components/GoldfishPanel";
import { OpeningHands } from "@/components/OpeningHands";
import { SimulationPanel } from "@/components/SimulationPanel";
import { readNdjson } from "@/components/ndjson";
import { fetchJson } from "@/components/fetchJson";
import type { Suggestion, StoredSwap } from "@/lib/tune";
import { DEFAULT_NEVER_CUT, winConProtection, addCardToText, removeCardFromText } from "@commander-tuner/core";
import { CardNameInput } from "@/components/CardNameInput";
import { DeckCards, groupCards, type CardGroup, type CardView, type GroupBy } from "@/components/DeckCards";
import { useModelChoice } from "@/components/useAi";

interface DeckResponse {
  deck: DeckRow;
  analysis?: Analysis;
  presets?: Array<{ id: string; name: string; description: string }>;
  error?: string;
}

const ROLE_SECTIONS: Array<{ role: Role | "other"; metric: string }> = [
  { role: "land", metric: "lands" },
  { role: "ramp", metric: "ramp" },
  { role: "draw", metric: "draw" },
  { role: "removal", metric: "removal" },
  { role: "wipe", metric: "wipes" },
  { role: "protection", metric: "protection" },
  { role: "tutor", metric: "tutors" },
  { role: "wincon", metric: "wincons" },
  { role: "extraTurn", metric: "extraTurns" },
  { role: "other", metric: "other" },
];

/** Problems first: broken rules, then gaps (below), then overs (above), then warnings, passes, info. */
const checkRank = (c: { status: string; direction?: string }) =>
  c.status === "fail" && !c.direction ? 0 : c.direction === "below" ? 1 : c.direction === "above" ? 2 : c.status === "warn" ? 3 : c.status === "pass" ? 4 : 5;

type Tab = "overview" | "cards" | "tuning" | "simulate" | "progress" | "history" | "share";
const TABS: Array<{ id: Tab; label: string }> = [
  { id: "overview", label: "Overview" },
  { id: "cards", label: "Cards" },
  { id: "tuning", label: "Tune" },
  { id: "simulate", label: "Simulate" },
  { id: "progress", label: "Progress" },
  { id: "history", label: "Versions" },
  { id: "share", label: "Share & print" },
];
const tabFromHash = (): Tab => {
  const h = typeof window === "undefined" ? "" : window.location.hash.slice(1);
  return TABS.find((t) => t.id === h)?.id ?? "overview";
};

function DeckTabs({ tab, onTab, counts }: { tab: Tab; onTab: (t: Tab) => void; counts: { failing: number; pending: number } }) {
  return (
    <nav className="flex gap-1 overflow-x-auto border-b border-[var(--line)]" role="tablist">
      {TABS.map((t) => {
        const badge = t.id === "overview" && counts.failing ? `${counts.failing} failing` : t.id === "tuning" && counts.pending ? `${counts.pending} to review` : null;
        return (
          <button
            key={t.id}
            role="tab"
            aria-selected={tab === t.id}
            onClick={() => onTab(t.id)}
            className={`-mb-px whitespace-nowrap border-b-2 px-3 py-2 text-sm ${tab === t.id ? "border-[var(--accent)] font-medium text-[var(--ink)]" : "border-transparent text-[var(--muted)] hover:text-[var(--ink)]"}`}
          >
            {t.label}
            {badge && <span className="ml-1.5 rounded-full bg-[var(--bg)] px-1.5 text-xs text-[var(--muted)]">{badge}</span>}
          </button>
        );
      })}
    </nav>
  );
}

function DeckTitle({ id, name, onRenamed }: { id: string; name: string; onRenamed: () => void }) {
  const [editing, setEditing] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const router = useRouter();
  const save = async () => {
    if (editing === null) return;
    if (!editing.trim()) return setError("Give the deck a name.");
    try {
      await fetchJson(`/api/decks/${id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: editing.trim() }) });
      setEditing(null);
      setError(null);
      onRenamed();
    } catch (e) {
      setError((e as Error).message);
    }
  };
  const remove = async () => {
    if (!window.confirm(`Delete “${name}”?\n\nThis also deletes its versions, suggestions and the simulation runs it started. It can't be undone.`)) return;
    await fetch(`/api/decks/${id}`, { method: "DELETE" });
    router.push("/");
  };
  if (editing !== null)
    return (
      <div className="space-y-1">
        <div className="flex items-center gap-2">
          <input
            autoFocus
            value={editing}
            maxLength={80}
            onChange={(e) => setEditing(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") void save();
              if (e.key === "Escape") setEditing(null);
            }}
            className="w-80 max-w-full rounded border border-[var(--accent)] bg-[var(--panel)] px-2 py-1 text-lg font-semibold"
          />
          <button onClick={() => void save()} className="text-sm text-[var(--accent)] hover:underline">Save</button>
          <button onClick={() => { setEditing(null); setError(null); }} className="text-sm text-[var(--muted)] hover:underline">Cancel</button>
        </div>
        {error && <p className="text-xs text-[var(--bad)]">{error}</p>}
      </div>
    );
  return (
    <span className="flex items-baseline gap-3">
      <h1 className="text-3xl font-bold leading-tight sm:text-4xl">{name}</h1>
      <button onClick={() => setEditing(name)} className="text-xs text-[var(--muted)] hover:underline">Rename</button>
      <button onClick={() => void remove()} className="text-xs text-[var(--bad)] hover:underline">Delete</button>
    </span>
  );
}

export default function DeckReportPage() {
  const { id } = useParams<{ id: string }>();
  const [tab, setTab] = useState<Tab>("overview");
  useEffect(() => {
    setTab(tabFromHash());
    const on = () => setTab(tabFromHash());
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  const chooseTab = (t: Tab) => {
    setTab(t);
    window.history.replaceState(null, "", `${window.location.pathname}${window.location.search}#${t}`);
  };
  const [data, setData] = useState<DeckResponse | null>(null);
  const [busy, setBusy] = useState(false);
  const [openCheck, setOpenCheck] = useState<string | null>(null);
  const [curveSel, setCurveSel] = useState<string | undefined>();
  const [editing, setEditing] = useState<string | null>(null);
  const [listText, setListText] = useState<string | null>(null);

  const [progress, setProgress] = useState<{ pct: number; stage: string }>({ pct: 0, stage: "Starting" });
  // Each load gets a number; only the newest one may update the page (accepting swaps quickly starts several).
  const loadSeq = useRef(0);
  const load = useCallback(
    async (patch?: { text?: string; name?: string; settings?: Partial<StoredSettings> }) => {
      const seq = ++loadSeq.current;
      const latest = () => seq === loadSeq.current;
      setBusy(true);
      setProgress({ pct: 0, stage: "Starting" });
      try {
        const res = await fetch(`/api/decks/${id}?stream=1`, {
          method: patch ? "PATCH" : "GET",
          headers: patch ? { "Content-Type": "application/json" } : undefined,
          body: patch ? JSON.stringify(patch) : undefined,
        });
        if (!res.body || !(res.headers.get("content-type") ?? "").includes("ndjson")) {
          const j = (await res.json()) as DeckResponse;
          if (latest()) setData(j);
          return;
        }
        // Progress lines arrive as the server works; the last line is the result.
        const reader = res.body.getReader();
        const dec = new TextDecoder();
        let buf = "";
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          buf += dec.decode(value, { stream: true });
          let nl: number;
          while ((nl = buf.indexOf("\n")) >= 0) {
            const line = buf.slice(0, nl).trim();
            buf = buf.slice(nl + 1);
            if (!line) continue;
            const msg = JSON.parse(line) as { type: string; pct?: number; stage?: string } & DeckResponse;
            if (!latest()) continue;
            if (msg.type === "progress") setProgress({ pct: msg.pct ?? 0, stage: msg.stage ?? "" });
            else if (msg.type === "result") setData(msg);
          }
        }
      } catch (e) {
        if (latest()) setData((d) => (d ? d : ({ error: (e as Error).message } as DeckResponse)));
      } finally {
        if (latest()) setBusy(false);
      }
    },
    [id],
  );
  useEffect(() => {
    void load();
  }, [load]);

  // Tuning suggestions
  const [suggestion, setSuggestion] = useState<Suggestion | null>(null);
  const [generating, setGenerating] = useState(false);
  const [sgProgress, setSgProgress] = useState({ pct: 0, stage: "Starting" });
  const [sgError, setSgError] = useState<string | null>(null);
  const [busySwap, setBusySwap] = useState<string | null>(null);
  const [groupBy, setGroupBy] = useStoredChoice<GroupBy>("ct-cards-group", "role", ["role", "mv", "type"]);
  const [cardView, setCardView] = useStoredChoice<CardView>("ct-cards-view", "text", ["stacks", "images", "text"]);
  // Remembered per browser; storage can be unavailable (private mode), so guard every access.
  const [model, chooseModel] = useModelChoice();
  // Simulation runs to learn from; "?sim=<id>" (from a simulation report) preselects one.
  const [simRuns, setSimRuns] = useState<SimRun[]>([]);
  const [simId, setSimId] = useState<number | null>(null);
  useEffect(() => {
    const want = Number(new URLSearchParams(window.location.search).get("sim")) || null;
    if (want) setSimId(want);
    fetchJson<{ runs: SimRun[] }>(`/api/decks/${id}/sim-runs`)
      .then((j) => {
        setSimRuns(j.runs);
        // Default to learning from the newest run: simulate, then improve from what the games showed.
        if (!want && j.runs.length) setSimId(Math.max(...j.runs.map((r) => r.id)));
      })
      .catch(() => {});
  }, [id]);
  useEffect(() => {
    fetchJson<{ suggestion: Suggestion | null }>(`/api/decks/${id}/suggest`)
      .then((j) => setSuggestion(j.suggestion))
      .catch((e: Error) => setSgError(e.message));
  }, [id]);
  // Where the deck stands in Measure → Diagnose → Improve → Verify; refreshed when swaps or the list change.
  const [loop, setLoop] = useState<DeckLoop | null>(null);
  const fitIds = useMemo(() => [Number(id)], [id]);
  const fits = useBracketFits(fitIds);
  const deckVersion = data?.deck?.updatedAt;
  const swapState = suggestion ? `${suggestion.id}:${suggestion.swaps.map((x) => x.decision).join(",")}` : "";
  useEffect(() => {
    fetchJson<DeckLoop>(`/api/decks/${id}/loop`)
      .then(setLoop)
      .catch(() => setLoop({ findings: [], history: [], verify: { state: "waiting" } }));
  }, [id, deckVersion, swapState]);
  const startImprove = () => {
    if (loop?.run?.hasLogs) setSimId(loop.run.id);
    chooseTab("tuning");
    setTimeout(() => document.getElementById("tuning")?.scrollIntoView({ behavior: "smooth" }), 50);
  };
  const generate = useCallback(async () => {
    setGenerating(true);
    setSgError(null);
    setSgProgress({ pct: 0, stage: "Starting" });
    try {
      const res = await fetch(`/api/decks/${id}/suggest`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ model, simId: simId ?? undefined }),
      });
      const out = await readNdjson<{ suggestion?: Suggestion }>(res, setSgProgress);
      if (out.error || !out.suggestion) throw new Error(out.error ?? "No suggestion returned");
      setSuggestion(out.suggestion);
    } catch (e) {
      setSgError((e as Error).message);
    } finally {
      setGenerating(false);
    }
  }, [id, model, simId]);
  // Decisions go to the server one at a time, in click order, so a slower reply can't undo a newer one.
  const decideQueue = useRef<Promise<unknown>>(Promise.resolve());
  const decide = useCallback(
    (swap: StoredSwap, action: "accept" | "reject" | "undo") => {
      const run = decideQueue.current.then(() => decideNow(swap, action));
      decideQueue.current = run.catch(() => {});
      return run;
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [id, suggestion, load],
  );
  const decideNow = async (swap: StoredSwap, action: "accept" | "reject" | "undo") => {
      if (!suggestion) return;
      setBusySwap(swap.id);
      setSgError(null);
      try {
        const res = await fetch(`/api/decks/${id}/suggest/decide`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ suggestionId: suggestion.id, swapId: swap.id, action }),
        });
        const j = (await res.json().catch(() => ({}))) as { suggestion?: Suggestion; error?: string };
        if (!res.ok || !j.suggestion) throw new Error(j.error ?? `Couldn't save that (HTTP ${res.status}). Try again.`);
        setSuggestion(j.suggestion);
        // The list changed: re-audit in the background. The button is free at once; "Before → after" shows it updating.
        if (action !== "reject") void load();
      } catch (e) {
        setSgError((e as Error).message);
      } finally {
        setBusySwap(null);
      }
  };
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    if (data) return;
    const t = setInterval(() => setElapsed((e) => e + 1), 1000);
    return () => clearInterval(t);
  }, [data]);

  if (!data)
    return (
      <div className="max-w-xl space-y-3 pt-4">
        <h1 className="text-lg font-semibold">Building the audit report</h1>
        <ProgressBar pct={progress.pct} stage={progress.stage} elapsed={elapsed} />
        <p className="text-sm text-[var(--muted)]">
          Checking every card with Scryfall and looking up each card&apos;s role (ramp, draw, removal…). For cards the app has
          not seen before this takes about 10–20 seconds; after that they are cached for 7 days and reports open instantly.
        </p>
      </div>
    );
  const { deck, analysis: a } = data;
  if (!deck || !a) return <p className="text-sm text-[var(--bad)]">{data.error ?? "Could not analyze this deck."}</p>;
  const r = a.audit;
  const settings = deck.settings;
  const overrides = settings.overrides ?? {};
  const cardsByName = new Map(r.cards.map((c) => [c.name, c]));
  const removeCard = (name: string) => {
    const res = removeCardFromText(deck.text, name);
    if (res.ok) void load({ text: res.text });
  };
  const cardGroups = (): CardGroup[] => {
    if (groupBy !== "role") return groupCards(a.entries, groupBy);
    const byCard = new Map(a.entries.filter((e) => e.card).map((e) => [e.card!.name, e]));
    const cmd = a.entries.filter((e) => e.isCommander);
    const roles = ROLE_SECTIONS.flatMap(({ role, metric }) => {
      const es = (r.metrics[metric]?.cards ?? []).map((ref) => byCard.get(ref.name)).filter((e): e is NonNullable<typeof e> => !!e);
      return es.length ? [{ key: role, label: role === "other" ? "Other" : ROLE_LABELS[role], entries: es }] : [];
    });
    return [...(cmd.length ? [{ key: "commander", label: "Commander", entries: cmd }] : []), ...roles];
  };

  const toggleKeep = (name: string, keep: boolean) => {
    const cur = new Set(settings.keep ?? []);
    if (keep) cur.add(name);
    else cur.delete(name);
    void load({ settings: { keep: [...cur] } });
  };
  const keepSet = new Set([...DEFAULT_NEVER_CUT, ...(settings.keep ?? [])]);
  const protectedMap = new Map(a.protectedCards);
  for (const [n, why] of winConProtection(settings.winCons ?? [])) if (!protectedMap.has(n)) protectedMap.set(n, why);

  const saveOverride = (name: string, roles: Role[] | null) => {
    const next = { ...overrides };
    if (roles) next[name] = roles;
    else delete next[name];
    setEditing(null);
    void load({ settings: { overrides: next } });
  };

  return (
    <CardPreviewProvider entries={a.entries} extra={suggestion?.swaps.map((s) => ({ name: s.addName ?? s.add, images: s.addImages }))}>
    <div className="space-y-5">
      <Link href="/" className="text-sm text-[var(--muted)] hover:underline">← My decks</Link>
      <DeckHero
        art={artCrop(a.entries.find((e) => e.isCommander)?.card?.imageUri)}
        commander={a.entries.filter((e) => e.isCommander).map((e) => e.card?.name ?? e.inputName).join(" + ")}
        colors={a.validation.commanderIdentity}
        splash={r.colors.filter((c) => c.splash).map((c) => c.color)}
        badges={
          <>
            <Badge tone={a.validation.valid ? "ok" : "bad"}>{a.validation.valid ? "legal deck" : "not legal yet"}</Badge>
            <BracketBadge fit={fits[Number(id)]} />
            {a.rules.filter((x) => x.enabled).map((x) => (
              <span key={x.id} className="text-xs text-[var(--muted)]">{x.label}</span>
            ))}
          </>
        }
        title={<DeckTitle id={id} name={deck.name} onRenamed={() => void load()} />}
        meta={`${a.entries.filter((e) => e.isCommander).map((e) => e.card?.name ?? e.inputName).join(" + ")} · ${a.validation.totalCards} cards · edited ${new Date(deck.updatedAt).toLocaleDateString()}`}
        loop={loop}
        controls={
          <div className="flex flex-wrap items-center justify-end gap-x-4 gap-y-2">
          {deck.settings.arenaOnly && (
            <span className="rounded-full bg-[var(--accent-soft)] px-2 py-0.5 text-xs font-semibold" title="Built from cards on MTG Arena; tuning suggests only Arena cards.">
              MTG Arena
            </span>
          )}
          {!deck.settings.gauntlet && <Link href={`/decks/${id}/sandbox`} className="text-sm text-[var(--accent)] hover:underline" title="A tabletop for this deck: move the cards yourself">Sandbox</Link>}
          {!deck.settings.gauntlet && <Link href={`/play?test=${id}`} className="text-sm text-[var(--accent)] hover:underline" title="Goldfish this deck: play it alone with draw, scry, surveil and search tools">Play tester</Link>}
          {!deck.settings.gauntlet && <AutoTestToggle deckId={id} />}
          <label className="text-xs text-[var(--muted)]">
            Rules{" "}
            <select
              className="rounded border border-[var(--line)] bg-[var(--panel)] px-1 py-0.5 text-sm text-[var(--ink)]"
              value={r.presetId}
              onChange={(e) => load({ settings: { bracketId: e.target.value } })}
            >
              {data.presets?.map((p) => (
                <option key={p.id} value={p.id}>{p.name}</option>
              ))}
            </select>
          </label>
          </div>
        }
      />
      {busy && (
        <div className="w-full sm:w-96">
          <ProgressBar pct={progress.pct} stage={progress.stage} />
        </div>
      )}

      {(a.warnings.length > 0 || r.notes.length > 0) && (
        <ul className="text-sm space-y-0.5">
          {a.warnings.map((w, i) => <li key={`w${i}`} className="text-[var(--warn)]">⚠ {w}</li>)}
          {r.notes.map((n, i) => <li key={`n${i}`} className="text-[var(--muted)]">{n}</li>)}
        </ul>
      )}

      {a.validation.sizeDelta !== 0 && (
        <p className="rounded-md border border-[var(--warn)]/50 bg-[var(--panel)] px-3 py-2 text-sm">
          <b className="text-[var(--warn)]">{a.validation.totalCards} cards</b>{" "}
          {a.validation.sizeDelta > 0
            ? `· ${a.validation.sizeDelta} over ${a.validation.expectedSize}: remove ${a.validation.sizeDelta === 1 ? "a card" : `${a.validation.sizeDelta} cards`} to get back to ${a.validation.expectedSize}.`
            : `· ${-a.validation.sizeDelta} short of ${a.validation.expectedSize}: add ${a.validation.sizeDelta === -1 ? "a card" : `${-a.validation.sizeDelta} cards`}.`}{" "}
          {tab !== "cards" && <button className="text-[var(--accent)] hover:underline" onClick={() => chooseTab("cards")}>Go to Cards</button>}
        </p>
      )}

      <DeckTabs tab={tab} onTab={chooseTab} counts={{ failing: r.checks.filter((c) => c.status === "fail").length, pending: suggestion?.swaps.filter((x) => x.status === "ok" && x.decision === "pending").length ?? 0 }} />

      {tab === "overview" && (
        <>
        <DeckSummary deckId={Number(id)} model={model} refreshKey={`${deck.updatedAt}|${loop?.run?.id ?? "-"}`} />
        <WinConsPanel
          deckId={Number(id)}
          chosen={settings.winCons ?? []}
          deckNames={a.entries.filter((e) => e.card).map((e) => e.card!.name)}
          model={model}
          onSave={(winCons) => void load({ settings: { winCons } })}
        />
        <ImprovementLoop loop={loop} onRun={() => chooseTab("simulate")} onImprove={startImprove} onReview={() => chooseTab("tuning")} onTest={() => chooseTab("progress")} testing={false} />
        <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
          <DeckHealth loop={loop} checks={r.checks} onFix={(useSim) => (useSim ? startImprove() : (chooseTab("tuning"), setTimeout(() => document.getElementById("tuning")?.scrollIntoView({ behavior: "smooth" }), 50)))} />
          <DeckGlance checks={r.checks} colors={r.colors} loop={loop} />
        </div>
        <OpeningHands entries={a.entries} audit={r} identity={a.validation.commanderIdentity} />
        <details className="group rounded-xl border border-[var(--line)] bg-[var(--panel)] [&>*:not(summary)]:mt-4">
          <summary className="cursor-pointer select-none px-4 py-3 font-semibold">
            All checks and details <span className="font-normal text-[var(--muted)]">({r.checks.length} checks, combos, land target, curve, colors)</span>
          </summary>
          <div className="space-y-5 px-4 pb-4">
        <section className={panel}>
          <div className="flex items-baseline justify-between border-b border-[var(--line)] px-4 py-2">
            <h2 className="font-semibold">{r.presetName}: checks</h2>
            <span className="text-xs text-[var(--muted)]">Click a row to see the cards behind the number.</span>
          </div>
          <table className="w-full text-sm">
            <thead className="text-left text-[var(--muted)]">
              <tr className="border-b border-[var(--line)]">
                <th className="px-4 py-2 w-24">Status</th>
                <th className="py-2">Check</th>
                <th className="py-2 text-right">Value</th>
                <th className="px-4 py-2">Target</th>
              </tr>
            </thead>
            <tbody>
              {[...r.checks].sort((x, y) => checkRank(x) - checkRank(y)).map((c) => (
                <FragmentRow key={c.id}>
                  <tr
                    className="border-b border-[var(--line)] cursor-pointer hover:bg-[var(--bg)]"
                    onClick={() => setOpenCheck(openCheck === c.id ? null : c.id)}
                    aria-expanded={openCheck === c.id}
                  >
                    <td className="px-4 py-2"><StatusPill status={c.status} direction={c.direction} range={c.range} /></td>
                    <td className="py-2">
                      {c.label}
                      {c.note && openCheck !== c.id && <span className="block text-xs text-[var(--muted)] truncate max-w-md">{c.note}</span>}
                    </td>
                    <td className="py-2 text-right tabular-nums font-medium">{c.value}</td>
                    <td className="px-4 py-2 text-[var(--muted)] tabular-nums">{c.target}</td>
                  </tr>
                  {openCheck === c.id && (
                    <tr className="border-b border-[var(--line)] bg-[var(--bg)]">
                      <td />
                      <td colSpan={3} className="py-3 pr-4">
                        {c.note && <p className="text-sm text-[var(--muted)] mb-2">{c.note}</p>}
                        <CardRefList cards={c.cards} empty="No cards behind this check." />
                      </td>
                    </tr>
                  )}
                </FragmentRow>
              ))}
            </tbody>
          </table>
        </section>
        <CombosPanel
          combos={r.combos}
          spellbook={r.spellbook}
          decide={r.checks.find((c) => c.id === "twoCardCombos")?.target === "you decide"}
          onToggle={(comboId, accept) => {
            const cur = new Set(settings.acceptedCombos ?? []);
            if (accept) cur.add(comboId);
            else cur.delete(comboId);
            void load({ settings: { acceptedCombos: [...cur] } });
          }}
        />

        <section className={`${panel} p-4 space-y-2`}>
          <h2 className="font-semibold">Land target</h2>
          <p className="text-sm">
            {r.landAdjustment.reason}{" "}
            <span className="text-[var(--muted)]">
              (preset {r.landAdjustment.base.min}–{r.landAdjustment.base.max}, effective {r.landAdjustment.effective.min}–{r.landAdjustment.effective.max})
            </span>
          </p>
          <div className="flex flex-wrap items-center gap-4 text-sm">
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={settings.deck?.autoLandAdjustment !== false}
                onChange={(e) => load({ settings: { deck: { ...settings.deck, autoLandAdjustment: e.target.checked } } })}
              />
              Auto-adjust for low curve + high ramp
            </label>
            <LandTargetForm
              value={settings.deck?.landTarget}
              onSave={(landTarget) => load({ settings: { deck: { ...settings.deck, landTarget } } })}
            />
          </div>
        </section>

        <div className="grid gap-5 lg:grid-cols-2">
          <section className={`${panel} p-4`}>
            <div className="flex items-baseline justify-between">
              <h2 className="font-semibold">Mana curve</h2>
              <span className="text-sm text-[var(--muted)] tabular-nums">
                average MV {r.curve.average.toFixed(2)} · {r.curve.nonlandCount} nonland cards
              </span>
            </div>
            <CurveChart buckets={r.curve.buckets} selected={curveSel} onSelect={setCurveSel} />
            {curveSel && (
              <div className="mt-3">
                <h3 className="text-sm font-medium mb-1">MV {curveSel}</h3>
                <CardRefList cards={r.curve.buckets.find((b) => b.label === curveSel)!.cards} />
              </div>
            )}
          </section>

          <section className={`${panel} p-4`}>
            <h2 className="font-semibold mb-2">Color pips vs sources</h2>
            <table className="w-full text-sm tabular-nums">
              <thead className="text-left text-[var(--muted)]">
                <tr className="border-b border-[var(--line)]">
                  <th className="py-1">Color</th>
                  <th className="py-1 text-right">Pips</th>
                  <th className="py-1 text-right">Share</th>
                  <th className="py-1 text-right">Land sources</th>
                  <th className="py-1 text-right">All sources</th>
                <th className="py-1 text-right" title="Splash colors: sources that serve no other splash color (basics of that type, single-color sources)">Dedicated</th>
                <th className="py-1 text-right" title="Rule of thumb: about 8 sources for one pip, 12 for two, 15 for three or more">Needs</th>
                </tr>
              </thead>
              <tbody>
                {r.colors.map((c) => (
                  <tr key={c.color} className="border-b border-[var(--line)] last:border-0">
                    <td className="py-1 font-mono">
                    {c.color}
                    {c.splash && <span className="ml-1 font-sans text-[10px] text-[var(--warn)]" title="Outside your commander's color identity: allowed by a deck rule (e.g. Rulebreaker)">splash</span>}
                  </td>
                    <td className="py-1 text-right" title={c.pipCards.map((x) => `${x.name} (${x.detail})`).join("\n")}>{c.pips}</td>
                    <td className="py-1 text-right">{Math.round(c.pipShare * 100)}%</td>
                    <td className="py-1 text-right">{c.landSources}</td>
                    <td className="py-1 text-right" title={c.sourceCards.map((x) => `${x.name} (${x.detail})`).join("\n")}>{c.allSources}</td>
                  <td className="py-1 text-right" title={c.splash ? `${c.basics ?? 0} basic${c.basics === 1 ? "" : "s"} · ${c.fetchers ?? 0} source(s) that fetch basics` : undefined}>
                    {c.splash ? c.dedicated ?? 0 : "–"}
                  </td>
                  <td
                    className="py-1 text-right"
                    style={{ color: c.recommended && c.allSources < c.recommended ? (c.allSources < Math.ceil(c.recommended * 0.6) ? "var(--bad)" : "var(--warn)") : undefined }}
                    title={c.maxPips ? `Most ${c.color} pips on one card: ${c.maxPips}` : undefined}
                  >
                    {c.recommended ? `${c.recommended}+` : "–"}
                  </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="mt-2 text-xs text-[var(--muted)]">
              Sources count what each card really gives this deck: Command Tower, Arcane Signet and other “commander&apos;s color identity”
            cards make only your commander&apos;s colors; lands and spells that fetch basics count for every basic you run; Exotic Orchard-style
            cards count only for your commander&apos;s colors. Hover a number to see its cards.
            </p>
            {a.rules.length > 0 && (
              <div className="mt-4 border-t border-[var(--line)] pt-3">
                <h3 className="text-sm font-semibold mb-1">Custom deck rules</h3>
                {a.rules.map((rule) => (
                  <label key={rule.id} className="flex gap-2 text-sm items-start">
                    <input
                      type="checkbox"
                      className="mt-1"
                      checked={rule.enabled}
                      onChange={() => load({ settings: { rules: a.rules.map((x) => (x.id === rule.id ? { ...x, enabled: !x.enabled } : x)) } })}
                    />
                    <span>
                      {rule.label} <span className="text-[var(--muted)]">· exempts {describePredicate(rule.match)} from color identity</span>
                    </span>
                  </label>
                ))}
              </div>
            )}
          </section>
        </div>
        <BuildNotesPanel deckId={id} />
          </div>
        </details>
        </>
      )}

      {tab === "cards" && (
        <>
        <section className={`${panel} p-4`}>
          <div className="flex items-baseline justify-between mb-3">
            <h2 className="font-semibold">{groupBy === "role" ? "Cards by role" : groupBy === "mv" ? "Cards by mana value" : "Cards by type"}</h2>
            <div className="flex flex-wrap items-center gap-3 text-sm">
              <Segmented label="Group by" value={groupBy} onChange={setGroupBy} options={[["role", "Role"], ["mv", "Mana value"], ["type", "Type"]]} />
              <Segmented label="Show" value={cardView} onChange={setCardView} options={[["stacks", "Stacks"], ["images", "Images"], ["text", "Text"]]} />
            </div>
          </div>
          {groupBy === "role" && cardView === "text" && (
            <p className="mb-3 text-xs text-[var(--muted)]">A card can fill several roles. Use “edit” to override; overrides are saved with the deck.</p>
          )}
          <AddCard
            busy={busy}
            issues={a.validation.issues.map((i) => i.message)}
            onAdd={async (name) => {
              const res = addCardToText(deck.text, name);
              if (!res.ok) return res.reason;
              await load({ text: res.text });
              return null;
            }}
          />
          {!(groupBy === "role" && cardView === "text") ? (
            <DeckCards groups={cardGroups()} view={cardView} onRemove={removeCard} busy={busy} />
          ) : (
          <div className="grid gap-5 md:grid-cols-2">
            {ROLE_SECTIONS.map(({ role, metric }) => {
              const m = r.metrics[metric];
              if (!m || (!m.value && (role === "extraTurn" || role === "tutor"))) return null;
              return (
                <div key={role}>
                  <h3 className="text-sm font-semibold border-b border-[var(--line)] pb-1 mb-1">
                    {role === "other" ? "Other" : ROLE_LABELS[role]} <span className="text-[var(--muted)] font-normal tabular-nums">{m.value}</span>
                  </h3>
                  <ul className="text-sm space-y-0.5">
                    {m.cards.map((ref, i) => {
                      const c = cardsByName.get(ref.name);
                      const overridden = !!overrides[ref.name];
                      return (
                        <li key={`${ref.name}-${i}`}>
                          <div className="flex items-baseline gap-2">
                            <span className="min-w-0 truncate">
                              <CardName name={ref.name} />
                              {ref.qty > 1 && <span className="text-[var(--muted)]"> ×{ref.qty}</span>}
                            </span>
                            {c && (
                              <span
                                className="shrink-0 cursor-help text-xs text-[var(--muted)]"
                                aria-label="Why this role"
                                title={Object.entries(c.classification.evidence).map(([k, v]) => `${k}: ${v!.join("; ")}`).concat(c.classification.ignored.map((i) => `not counted: ${i}`)).join("\n")}
                              >
                                ⓘ
                              </span>
                            )}
                            {c?.gameChanger && <Badge tone="accent">GC</Badge>}
                            {overridden && <Badge tone="muted">override</Badge>}
                            {c && c.classification.roles.length > 1 && role !== "other" && (
                              <span className="text-xs text-[var(--muted)] truncate">also {c.classification.roles.filter((x) => x !== role).map((x) => ROLE_LABELS[x].toLowerCase()).join(", ")}</span>
                            )}
                            {!/^(Snow-Covered )?(Plains|Island|Swamp|Mountain|Forest|Wastes)$/.test(ref.name) ? (
                              protectedMap.has(ref.name) && !keepSet.has(ref.name) ? (
                                <span className="ml-auto text-xs shrink-0 text-[var(--ok)]" title={protectedMap.get(ref.name)}>
                                  protected
                                </span>
                              ) : (
                              <button
                                className={`ml-auto text-xs shrink-0 ${keepSet.has(ref.name) ? "text-[var(--ok)] font-medium" : "text-[var(--muted)] hover:underline"}`}
                                disabled={DEFAULT_NEVER_CUT.includes(ref.name)}
                                title={DEFAULT_NEVER_CUT.includes(ref.name) ? "Default staple: never cut" : keepSet.has(ref.name) ? "Tuning will never cut this card. Click to allow cuts again." : "Never let tuning cut this card"}
                                onClick={() => toggleKeep(ref.name, !keepSet.has(ref.name))}
                              >
                                {keepSet.has(ref.name) ? "kept" : "keep"}
                              </button>
                              )
                            ) : (
                              <span className="ml-auto" />
                            )}
                            <button className="text-xs text-[var(--accent)] hover:underline shrink-0" onClick={() => setEditing(editing === `${role}:${ref.name}` ? null : `${role}:${ref.name}`)}>
                              edit
                            </button>
                            {!c?.isCommander && (
                              <button
                                className="shrink-0 text-xs text-[var(--muted)] hover:text-[var(--bad)]"
                                disabled={busy}
                                title={ref.qty > 1 ? `Remove one ${ref.name}` : `Remove ${ref.name} from the deck`}
                                aria-label={`Remove ${ref.name}`}
                                onClick={() => {
                                  const res = removeCardFromText(deck.text, ref.name);
                                  if (res.ok) void load({ text: res.text });
                                }}
                              >
                                ✕
                              </button>
                            )}
                          </div>
                          {editing === `${role}:${ref.name}` && c && (
                            <RoleEditor
                              initial={c.classification.roles}
                              overridden={overridden}
                              onSave={(roles) => saveOverride(ref.name, roles)}
                              onReset={() => saveOverride(ref.name, null)}
                            />
                          )}
                        </li>
                      );
                    })}
                  </ul>
                </div>
              );
            })}
          </div>
          )}
          {r.unverified.length > 0 && (
            <div className="mt-4 text-sm">
              <h3 className="font-semibold">Unverified (excluded from all counts)</h3>
              {r.unverified.map((n) => (
                <span key={n} className="mr-2"><Badge tone="warn">unverified</Badge> {n}</span>
              ))}
            </div>
          )}
        </section>

        <section className={`${panel} p-4`}>
          <div className="flex items-baseline justify-between">
            <h2 className="font-semibold">Decklist</h2>
            {listText === null ? (
              <button className="text-sm text-[var(--accent)] hover:underline" onClick={() => setListText(deck.text)}>Edit list</button>
            ) : (
              <span className="space-x-3 text-sm">
                <button className="text-[var(--muted)] hover:underline" onClick={() => setListText(null)}>Cancel</button>
                <button
                  className="rounded bg-[var(--accent)] px-3 py-1 text-[var(--on-accent)]"
                  onClick={async () => {
                    await load({ text: listText });
                    setListText(null);
                  }}
                >
                  Save &amp; re-audit
                </button>
              </span>
            )}
          </div>
          {listText !== null && (
            <textarea
              className="mt-2 h-80 w-full rounded border border-[var(--line)] bg-[var(--bg)] p-2 font-mono text-sm"
              value={listText}
              onChange={(e) => setListText(e.target.value)}
              spellCheck={false}
            />
          )}
          {a.validation.issues.length > 0 && (
            <ul className="mt-2 text-sm text-[var(--bad)] space-y-0.5">
              {a.validation.issues.map((i) => <li key={i.code}>{i.message}</li>)}
            </ul>
          )}
        </section>
        </>
      )}

      {tab === "tuning" && (
        <>
        {!deck.settings.gauntlet && <AutoTunePanel deckId={id} onChanged={() => void load()} />}
        <SuggestionsPanel
          deckId={id}
          suggestion={suggestion}
          checks={r.checks}
          gate={a.gate}
          generating={generating}
          progress={sgProgress}
          error={sgError}
          onGenerate={generate}
          onDecide={decide}
          busySwap={busySwap}
          auditing={busy}
          model={model}
          onModelChange={chooseModel}
          onKeep={toggleKeep}
          simRuns={simRuns}
          simId={simId}
          onSimChange={setSimId}
          settingsSummary={[
            settings.winCons?.length ? `${settings.winCons.length} win condition${settings.winCons.length === 1 ? "" : "s"} chosen` : "no win condition chosen",
            settings.plan?.trim() ? "plan written" : "no plan yet",
            `${a.protect.filter((x) => x.enabled).length} protection rule${a.protect.filter((x) => x.enabled).length === 1 ? "" : "s"}`,
            `${DEFAULT_NEVER_CUT.length + (settings.keep?.length ?? 0)} cards never cut`,
          ].join(" · ")}
          settingsSlot={
            <TuningSettings
              plan={settings.plan ?? ""}
              onSavePlan={(plan) => void load({ settings: { plan } })}
              rules={a.protect}
              protectCounts={a.protectCounts}
              onRulesChange={(protect) => void load({ settings: { protect } })}
              keep={settings.keep ?? []}
              onKeep={toggleKeep}
            />
          }
        />
        </>
      )}

      {tab === "progress" && <ProgressPanel deckId={id} onRestored={() => void load()} />}

      {tab === "simulate" && (
        <>
        {!deck.settings.gauntlet && <AutoTestToggle deckId={id} detailed />}
        <SimulationPanel deckId={id} />
        {!deck.settings.gauntlet && <GoldfishPanel deckId={id} />}
        </>
      )}

      {tab === "history" && (
        <>
        <VersionsPanel deckId={id} deckVersion={deck.updatedAt} onRestored={() => void load()} />

        <VersionTestPanel deckId={id} deckVersion={deck.updatedAt} />
        </>
      )}

      {tab === "share" && (
        <>
        <ExportPanel deckId={id} version={deck.updatedAt} ready={a.gate.ready} />

        <ProxyPanel deckId={id} deckName={deck.name} />

        <PrimerPanel deckId={id} deckName={deck.name} model={model} />
        </>
      )}
    </div>
    </CardPreviewProvider>
  );
}

function FragmentRow({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}

function RoleEditor({ initial, overridden, onSave, onReset }: { initial: Role[]; overridden: boolean; onSave: (r: Role[]) => void; onReset: () => void }) {
  const [roles, setRoles] = useState<Role[]>(initial);
  return (
    <div className="my-1 rounded border border-[var(--line)] bg-[var(--bg)] p-2 text-xs">
      <div className="flex flex-wrap gap-x-3 gap-y-1">
        {ROLES.map((r) => (
          <label key={r} className="flex items-center gap-1">
            <input type="checkbox" checked={roles.includes(r)} onChange={(e) => setRoles(e.target.checked ? [...roles, r] : roles.filter((x) => x !== r))} />
            {ROLE_LABELS[r]}
          </label>
        ))}
      </div>
      <div className="mt-2 flex gap-3">
        <button className="rounded bg-[var(--accent)] px-2 py-0.5 text-[var(--on-accent)]" onClick={() => onSave(ROLES.filter((r) => roles.includes(r)))}>
          Save override
        </button>
        {overridden && (
          <button className="text-[var(--muted)] hover:underline" onClick={onReset}>
            Reset to automatic
          </button>
        )}
      </div>
    </div>
  );
}

function LandTargetForm({ value, onSave }: { value?: { min?: number; max?: number }; onSave: (v: { min?: number; max?: number } | undefined) => void }) {
  const [min, setMin] = useState(value?.min?.toString() ?? "");
  const [max, setMax] = useState(value?.max?.toString() ?? "");
  const num = (s: string) => (s.trim() === "" ? undefined : Number(s));
  return (
    <span className="flex items-center gap-2">
      Manual target
      <input className="w-14 rounded border border-[var(--line)] bg-transparent px-1" inputMode="numeric" placeholder="min" value={min} onChange={(e) => setMin(e.target.value)} />
      –
      <input className="w-14 rounded border border-[var(--line)] bg-transparent px-1" inputMode="numeric" placeholder="max" value={max} onChange={(e) => setMax(e.target.value)} />
      <button className="text-[var(--accent)] hover:underline" onClick={() => onSave(num(min) === undefined && num(max) === undefined ? undefined : { min: num(min), max: num(max) })}>
        Apply
      </button>
      {value && (
        <button className="text-[var(--muted)] hover:underline" onClick={() => { setMin(""); setMax(""); onSave(undefined); }}>
          Clear
        </button>
      )}
    </span>
  );
}

/** Add a card by name (with name lookup). The deck may go over 100; a notice says so, and ✕ on a card removes it. */
function AddCard({ busy, issues, onAdd }: { busy: boolean; issues: string[]; onAdd: (name: string) => Promise<string | null> }) {
  const [name, setName] = useState("");
  const [msg, setMsg] = useState<{ bad: boolean; text: string } | null>(null);
  const [last, setLast] = useState<string | null>(null);
  const add = async () => {
    const n = name.trim();
    if (!n) return;
    const problem = await onAdd(n);
    if (problem) setMsg({ bad: true, text: problem });
    else {
      setMsg({ bad: false, text: `Added ${n}.` });
      setLast(n);
      setName("");
    }
  };
  // Problems the new card brought (outside your colors, banned…), from the re-check after adding.
  const lastIssues = last ? issues.filter((i) => i.includes(last)) : [];
  return (
    <div className="mb-4 flex flex-wrap items-start gap-2">
      <div className="w-72" onKeyDown={(e) => e.key === "Enter" && !e.defaultPrevented && void add()}>
        <CardNameInput value={name} onChange={setName} placeholder="Add a card: start typing a name" />
      </div>
      <button disabled={busy || !name.trim()} onClick={() => void add()} className="rounded-md bg-[var(--accent)] px-3 py-1.5 text-sm font-semibold text-[var(--on-accent)] disabled:opacity-50">
        {busy ? "Saving…" : "Add"}
      </button>
      {msg && <span className={`self-center text-sm ${msg.bad ? "text-[var(--bad)]" : "text-[var(--ok)]"}`}>{msg.text}</span>}
      {lastIssues.map((i) => (
        <span key={i} className="basis-full text-sm text-[var(--bad)]">⚠ {i}</span>
      ))}
    </div>
  );
}

/** A choice kept in localStorage (per browser), e.g. how the Cards tab groups and shows cards. */
function useStoredChoice<T extends string>(key: string, initial: T, allowed: T[]): [T, (v: T) => void] {
  const [v, setV] = useState<T>(initial);
  useEffect(() => {
    const saved = localStorage.getItem(key) as T | null;
    if (saved && allowed.includes(saved)) setV(saved);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return [v, (x: T) => { setV(x); localStorage.setItem(key, x); }];
}

function Segmented<T extends string>({ label, value, onChange, options }: { label: string; value: T; onChange: (v: T) => void; options: Array<[T, string]> }) {
  return (
    <span className="flex items-center gap-1.5" role="group" aria-label={label}>
      <span className="text-xs text-[var(--muted)]">{label}</span>
      <span className="flex overflow-hidden rounded-md border border-[var(--line)]">
        {options.map(([k, l]) => (
          <button
            key={k}
            aria-pressed={value === k}
            onClick={() => onChange(k)}
            className={`px-2.5 py-1 text-xs ${value === k ? "bg-[var(--accent)] font-semibold text-[var(--on-accent)]" : "hover:bg-[var(--bg)]"}`}
          >
            {l}
          </button>
        ))}
      </span>
    </span>
  );
}
