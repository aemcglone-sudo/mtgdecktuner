"use client";

import { useEffect, useState } from "react";
import { panel } from "./ui";
import { CardName, CardPreviewProvider } from "./CardPreview";
import { fetchJson } from "./fetchJson";

interface ExportData {
  name: string;
  text: string;
  changes: Array<{ cut: string; add: string; reason: string; role: string }>;
  changelog: string;
  images?: Record<string, string[]>;
}

/** Moxfield-importable list with Copy / Download, and the accepted-swap change log. */
export function ExportPanel({ deckId, version, ready }: { deckId: string; version: string; ready: boolean }) {
  const [data, setData] = useState<ExportData | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  useEffect(() => {
    fetchJson<ExportData>(`/api/decks/${deckId}/export`)
      .then(setData)
      .catch((e: Error) => setCopied(e.message));
  }, [deckId, version]);

  const copy = async (what: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(what);
      setTimeout(() => setCopied(null), 1500);
    } catch {
      setCopied("Copy failed: select the text and press Cmd+C");
    }
  };
  const download = (filename: string, text: string) => {
    const url = URL.createObjectURL(new Blob([text], { type: "text/plain" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  };
  const safeName = (data?.name ?? "deck").replace(/[^\w\- ]+/g, "").trim() || "deck";

  return (
    <section className={`${panel} p-4 space-y-3`}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="font-semibold">Export</h2>
        <span className="text-sm" style={{ color: ready ? "var(--ok)" : "var(--warn)" }}>
          {ready ? "✓ Ready as a final list" : "Not final yet: see the problems above"}
        </span>
      </div>
      {!data ? (
        <p className="text-sm text-[var(--muted)]">Preparing…</p>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          <div>
            <div className="flex items-center gap-2 mb-1">
              <span className="text-sm font-medium">Decklist</span>
              <span className="text-xs text-[var(--muted)]">Moxfield-importable · commander first, then A–Z</span>
            </div>
            <textarea readOnly value={data.text} rows={14} className="w-full rounded border border-[var(--line)] bg-[var(--bg)] p-2 font-mono text-xs" onFocus={(e) => e.target.select()} />
            <div className="flex gap-2 text-sm">
              <button className="rounded bg-[var(--accent)] px-3 py-1 text-[var(--on-accent)]" onClick={() => copy("list", data.text)}>
                {copied === "list" ? "Copied ✓" : "Copy list"}
              </button>
              <button className="rounded border border-[var(--line)] px-3 py-1" onClick={() => download(`${safeName}.txt`, data.text)}>
                Download .txt
              </button>
            </div>
          </div>
          <div>
            <div className="flex items-center gap-2 mb-1">
              <span className="text-sm font-medium">Change log</span>
              <span className="text-xs text-[var(--muted)]">swaps you accepted</span>
            </div>
            {data.changes.length ? (
              <>
                <CardPreviewProvider extra={Object.entries(data.images ?? {}).map(([name, images]) => ({ name, images }))}>
                <ul className="max-h-72 overflow-auto rounded border border-[var(--line)] bg-[var(--bg)] p-2 text-sm space-y-1">
                  {data.changes.map((c, i) => (
                    <li key={i}>
                      <span className="text-[var(--bad)]">−</span> <CardName name={c.cut} /> <span className="text-[var(--muted)]">→</span>{" "}
                      <span className="text-[var(--ok)]">+</span> <CardName name={c.add} />
                      <span className="block text-xs text-[var(--muted)]">{c.reason}</span>
                    </li>
                  ))}
                </ul>
                </CardPreviewProvider>
                <div className="mt-1 flex gap-2 text-sm">
                  <button className="rounded border border-[var(--line)] px-3 py-1" onClick={() => copy("log", data.changelog)}>
                    {copied === "log" ? "Copied ✓" : "Copy change log"}
                  </button>
                  <button className="rounded border border-[var(--line)] px-3 py-1" onClick={() => download(`${safeName} changes.txt`, data.changelog)}>
                    Download
                  </button>
                </div>
              </>
            ) : (
              <p className="text-sm text-[var(--muted)]">No accepted swaps yet.</p>
            )}
          </div>
          {copied && copied !== "list" && copied !== "log" && <p className="text-sm text-[var(--warn)] md:col-span-2">{copied}</p>}
        </div>
      )}
    </section>
  );
}
