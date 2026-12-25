"use client";

import { useEffect, useState } from "react";
import type { Primer } from "@/lib/primer";
import { formatUsd, getTuningModel, modelLabel, runCost } from "@/lib/models";
import { panel } from "./ui";
import { ProgressBar } from "./ProgressBar";
import { readNdjson } from "./ndjson";
import { fetchJson } from "./fetchJson";
import { useAi } from "@/components/useAi";

/** Generate and export a Moxfield primer (markdown with [[Card]] links). */
export function PrimerPanel({ deckId, deckName, model }: { deckId: string; deckName: string; model: string }) {
  const ai = useAi();
  const [primer, setPrimer] = useState<Primer | null>(null);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState({ pct: 0, stage: "Starting" });
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    fetchJson<{ primer: Primer | null }>(`/api/decks/${deckId}/primer`)
      .then((j) => setPrimer(j.primer))
      .catch((e: Error) => setError(e.message));
  }, [deckId]);

  const generate = async (withModel: string | null) => {
    setBusy(true);
    setError(null);
    setProgress({ pct: 0, stage: "Starting" });
    try {
      const res = await fetch(`/api/decks/${deckId}/primer`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ model: withModel }) });
      const out = await readNdjson<{ primer?: Primer }>(res, setProgress);
      if (out.error || !out.primer) throw new Error(out.error ?? "No primer returned");
      setPrimer(out.primer);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const copy = async () => {
    if (!primer) return;
    try {
      await navigator.clipboard.writeText(primer.markdown);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      setError("Copy failed: click in the text, press Cmd+A, then Cmd+C.");
    }
  };
  const download = () => {
    if (!primer) return;
    const url = URL.createObjectURL(new Blob([primer.markdown], { type: "text/markdown" }));
    const el = document.createElement("a");
    el.href = url;
    el.download = `${deckName.replace(/[^\w\- ]+/g, "").trim() || "deck"} primer.md`;
    el.click();
    URL.revokeObjectURL(url);
  };
  const m = ai.models.find((x) => x.id === model) ?? getTuningModel(model);
  const cost = primer?.meta.model && primer.meta.usage ? runCost(primer.meta.model, primer.meta.usage) : undefined;

  return (
    <section className={`${panel} p-4 space-y-3`}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="font-semibold">Moxfield primer</h2>
          <p className="text-sm text-[var(--muted)] max-w-2xl">
            Markdown with <code>[[Card Name]]</code> links. Card groups, combos and all numbers are written by the app. With {ai.name}, it also
            writes the idea, how the deck wins, the game plan and a mulligan guide from your deck plan. Every card link is checked
            against the list.
          </p>
        </div>
        <div className="flex flex-wrap gap-2 shrink-0">
          <button disabled={busy} onClick={() => void generate(model)} className="rounded bg-[var(--accent)] px-3 py-1.5 text-sm text-[var(--on-accent)] disabled:opacity-50">
            Write primer with {m.label}
          </button>
          <button disabled={busy} onClick={() => void generate(null)} className="rounded border border-[var(--line)] px-3 py-1.5 text-sm disabled:opacity-50">
            Basic primer (no AI)
          </button>
        </div>
      </div>
      <p className="text-xs text-[var(--muted)]">Model: change it in Tuning suggestions ({ai.models.map((x) => x.label.replace("Claude ", "")).join(", ")}).</p>
      {busy && <ProgressBar pct={progress.pct} stage={progress.stage} />}
      {error && <p className="text-sm text-[var(--bad)]">{error}</p>}
      {primer && (
        <>
          <p className="text-xs text-[var(--muted)]">
            {primer.meta.kind === "claude" ? `Written with ${modelLabel(primer.meta.model)}` : "Basic primer (no AI)"}
            {cost !== undefined && ` · cost about ${formatUsd(cost)}`} · {new Date(primer.createdAt).toLocaleString()}
          </p>
          {primer.meta.unknownLinks.length > 0 && (
            <p className="text-sm text-[var(--warn)]">
              Not in your list, so not linked: {primer.meta.unknownLinks.join(", ")}. Check those sentences before posting.
            </p>
          )}
          <textarea readOnly value={primer.markdown} rows={18} className="w-full rounded border border-[var(--line)] bg-[var(--bg)] p-2 font-mono text-xs" />
          <div className="flex gap-2 text-sm">
            <button onClick={() => void copy()} className="rounded bg-[var(--accent)] px-3 py-1 text-[var(--on-accent)]">
              {copied ? "Copied ✓" : "Copy primer"}
            </button>
            <button onClick={download} className="rounded border border-[var(--line)] px-3 py-1">
              Download .md
            </button>
          </div>
        </>
      )}
    </section>
  );
}
