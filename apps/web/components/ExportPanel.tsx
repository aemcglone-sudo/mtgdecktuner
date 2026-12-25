"use client";

import { useEffect, useState } from "react";
import { panel } from "./ui";
import { CardName, CardPreviewProvider } from "./CardPreview";
import { fetchJson } from "./fetchJson";

type Format = "moxfield" | "arena" | "mtgo" | "plain";
const FORMATS: Array<{ id: Format; label: string; how: string; file: string }> = [
  { id: "moxfield", label: "Moxfield", how: "In Moxfield: Create deck → Import → paste.", file: "" },
  { id: "arena", label: "Arena", how: "In MTG Arena: Decks → Import (it reads the clipboard). Cards Arena doesn't have are left out.", file: " (Arena)" },
  { id: "mtgo", label: "MTGO", how: "In MTGO: Collection → Import, or open the downloaded file. The commander is in the sideboard, as MTGO expects.", file: " (MTGO)" },
  { id: "plain", label: "Plain text", how: "One card per line, commander first: for a message or a note.", file: " (list)" },
];

interface ExportData {
  name: string;
  text: string;
  texts?: Partial<Record<Format, string>>;
  changes: Array<{ cut: string; add: string; reason: string; role: string }>;
  changelog: string;
  images?: Record<string, string[]>;
}

/** The list for Moxfield, Arena, MTGO or plain text (one click copies it), a download, and the accepted-swap change log. */
export function ExportPanel({ deckId, version, ready }: { deckId: string; version: string; ready: boolean }) {
  const [data, setData] = useState<ExportData | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const [format, setFormat] = useState<Format>("moxfield");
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
    const url = URL.createObjectURL(new Blob([text], { type: "text/plain;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    // In the page and released a little later: Safari drops a download whose file is released straight away.
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
    setCopied(`Saved ${filename} to your Downloads folder.`);
    setTimeout(() => setCopied(null), 4000);
  };
  const safeName = (data?.name ?? "deck").replace(/[^\w\- ]+/g, "").replace(/\s+/g, " ").trim() || "deck";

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
            {(() => {
              const f = FORMATS.find((x) => x.id === format)!;
              const text = data.texts?.[format] ?? data.text;
              return (
                <>
                  <div className="mb-1 text-sm font-medium">Decklist</div>
                  <div className="flex gap-3">
                    <textarea readOnly value={text} rows={14} aria-label={`Decklist for ${f.label}`} className="min-w-0 flex-1 rounded border border-[var(--line)] bg-[var(--bg)] p-2 font-mono text-xs" onFocus={(e) => e.target.select()} />
                    <div className="flex w-44 shrink-0 flex-col gap-2">
                      {FORMATS.map((x) => (
                        <button
                          key={x.id}
                          onClick={() => {
                            setFormat(x.id);
                            void copy(x.id, data.texts?.[x.id] ?? data.text);
                          }}
                          className={`rounded-md px-3 py-1.5 text-left text-sm ${format === x.id ? "bg-[var(--accent)] font-semibold text-[var(--on-accent)]" : "border border-[var(--line)] hover:border-[var(--accent)]"}`}
                        >
                          {copied === x.id ? "Copied ✓" : `⧉ Copy for ${x.label}`}
                        </button>
                      ))}
                      <button className="mt-2 rounded-md border border-[var(--line)] px-3 py-1.5 text-left text-sm hover:border-[var(--accent)]" onClick={() => download(`${safeName}${f.file}.txt`, text)}>
                        ⤓ Download for {f.label}
                      </button>
                    </div>
                  </div>
                  <p className="mt-1 text-xs text-[var(--muted)]">{f.how}</p>
                </>
              );
            })()}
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
          {copied && !["moxfield", "arena", "mtgo", "plain", "log"].includes(copied) && <p className={`text-sm md:col-span-2 ${copied.startsWith("Saved") ? "text-[var(--ok)]" : "text-[var(--warn)]"}`}>{copied}</p>}
        </div>
      )}
    </section>
  );
}
