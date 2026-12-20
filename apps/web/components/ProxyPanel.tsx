"use client";

import { useCallback, useEffect, useState } from "react";
import type { Printing, ProxyEntry } from "@/lib/proxies";
import { panel } from "./ui";
import { fetchJson } from "./fetchJson";

const small = (u: string) => u.replace("/large/", "/small/");
const normal = (u: string) => u.replace("/large/", "/normal/");

/** Download the deck as printable proxy sheets (PDF), with the printing of each card yours to choose. */
export function ProxyPanel({ deckId, deckName }: { deckId: string; deckName: string }) {
  const [layout, setLayout] = useState<8 | 9>(8);
  const [paper, setPaper] = useState<"letter" | "a4">("letter");
  const [basics, setBasics] = useState(true);
  const [art, setArt] = useState<"classic" | "app">("classic");
  const [faces, setFaces] = useState<"both" | "front">("both");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: "ok" | "bad"; text: string } | null>(null);
  const [list, setList] = useState<ProxyEntry[] | null>(null);
  const [showGrid, setShowGrid] = useState(false);
  const [picking, setPicking] = useState<ProxyEntry | null>(null);

  const loadList = useCallback(async () => {
    try {
      setList((await fetchJson<{ entries: ProxyEntry[] }>(`/api/decks/${deckId}/proxies?list=1&art=${art}`)).entries);
    } catch (e) {
      setMsg({ tone: "bad", text: (e as Error).message });
    }
  }, [deckId, art]);
  useEffect(() => {
    if (showGrid) void loadList();
  }, [showGrid, loadList]);

  const download = async () => {
    setBusy(true);
    setMsg(null);
    try {
      const res = await fetch(`/api/decks/${deckId}/proxies?layout=${layout}&paper=${paper}&basics=${basics ? 1 : 0}&art=${art}&faces=${faces}`);
      if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { error?: string }).error ?? `HTTP ${res.status}`);
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${deckName.replace(/[^\w\- &]+/g, "").trim() || "deck"} proxies.pdf`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
      const missing = decodeURIComponent(res.headers.get("X-Missing") ?? "").split("|").filter(Boolean);
      setMsg({
        tone: missing.length ? "bad" : "ok",
        text: `${res.headers.get("X-Cards")} card images on ${res.headers.get("X-Pages")} pages (${(blob.size / 1e6).toFixed(1)} MB).${missing.length ? ` Not included (no verified card): ${missing.join(", ")}.` : ""}`,
      });
    } catch (e) {
      setMsg({ tone: "bad", text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };

  const pick = async (entry: ProxyEntry, printing: Printing | null) => {
    await fetchJson(`/api/decks/${deckId}/printings`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: entry.name, printing }) });
    setPicking(null);
    await loadList();
  };

  const sel = "rounded border border-[var(--line)] bg-[var(--panel)] px-1 py-0.5";
  const dfcCount = list?.filter((e) => e.doubleFaced).length ?? 0;
  const pickedCount = list?.filter((e) => e.chosen).length ?? 0;
  return (
    <section className={`${panel} p-4 space-y-3`}>
      <div>
        <h2 className="font-semibold">Print proxies</h2>
        <p className="max-w-3xl text-sm text-[var(--muted)]">
          A PDF of every card at real size (63 × 88 mm) with a thin black bleed and cut guides, using Scryfall&apos;s card images. Choose
          the printing of any card below. Upload it to a print shop such as Staples, or print it yourself. For playtesting only.
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
        <label>
          Layout{" "}
          <select value={layout} onChange={(e) => setLayout(Number(e.target.value) as 8 | 9)} className={sel}>
            <option value={8}>8 per page, landscape (like MTG Print)</option>
            <option value={9}>9 per page, portrait (fewer pages)</option>
          </select>
        </label>
        <label>
          Paper{" "}
          <select value={paper} onChange={(e) => setPaper(e.target.value as "letter" | "a4")} className={sel}>
            <option value="letter">US Letter</option>
            <option value="a4">A4</option>
          </select>
        </label>
        <label title="For cards you haven't picked a printing for. Classic skips crossover printings (Star Trek, Final Fantasy, Turtles…) when a card has a regular one.">
          Default art{" "}
          <select value={art} onChange={(e) => setArt(e.target.value as "classic" | "app")} className={sel}>
            <option value="classic">Classic printings</option>
            <option value="app">As shown in the app</option>
          </select>
        </label>
        <label title="Both faces print side by side in the same row. Front only: sleeve the proxy in front of the real card or a checklist card.">
          Double-faced cards{" "}
          <select value={faces} onChange={(e) => setFaces(e.target.value as "both" | "front")} className={sel}>
            <option value="both">Front and back</option>
            <option value="front">Front only</option>
          </select>
        </label>
        <label className="flex items-center gap-1">
          <input type="checkbox" checked={basics} onChange={(e) => setBasics(e.target.checked)} /> Include basic lands
        </label>
        <button type="button" onClick={() => void download()} disabled={busy} className="rounded-md bg-[var(--accent)] px-4 py-1.5 font-medium text-[var(--on-accent)] disabled:opacity-50">
          {busy ? "Making the PDF…" : "Download PDF"}
        </button>
      </div>
      {busy && <p className="text-xs text-[var(--muted)]">Downloading card images from Scryfall: about a minute the first time, seconds after that.</p>}
      {msg && <p className="text-sm" style={{ color: msg.tone === "ok" ? "var(--ok)" : "var(--warn)" }}>{msg.text}</p>}

      <details className="rounded-lg border border-[var(--line)] px-3 py-2" open={showGrid} onToggle={(e) => setShowGrid((e.target as HTMLDetailsElement).open)}>
        <summary className="cursor-pointer text-sm">
          <span className="font-medium">Choose printings</span>
          {list && (
            <span className="text-[var(--muted)]">
              {" "}· {pickedCount} picked{dfcCount ? ` · ${dfcCount} double-faced` : ""}
            </span>
          )}
        </summary>
        {!list && showGrid && <p className="mt-2 text-sm text-[var(--muted)]">Loading the printings…</p>}
        {list && (
          <>
            <p className="mt-2 text-xs text-[var(--muted)]">Click a card to see all its printings. Double-faced cards show both faces; hover to see the back.</p>
            <ul className="mt-2 grid gap-3 [grid-template-columns:repeat(auto-fill,minmax(118px,1fr))]">
              {list.map((e, i) => (
                <li key={`${e.name}-${i}`}>
                  <button type="button" onClick={() => setPicking(e)} className="group w-full text-left" title={`${e.name}: choose a printing`}>
                    <span className="relative block">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={small(e.faces[0]!)} alt={e.name} loading="lazy" className={`w-full rounded-[6px] ${e.chosen ? "ring-2 ring-[var(--accent)]" : ""} ${e.doubleFaced ? "group-hover:opacity-0" : ""}`} />
                      {e.doubleFaced && (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={small(e.faces[1]!)} alt={`${e.name} (back)`} loading="lazy" className="absolute inset-0 w-full rounded-[6px] opacity-0 group-hover:opacity-100" />
                      )}
                      {e.doubleFaced && <span className="absolute right-1 top-1 rounded bg-black/70 px-1 text-[10px] font-semibold text-white">2 faces</span>}
                      {e.quantity > 1 && <span className="absolute left-1 top-1 rounded bg-black/70 px-1 text-[10px] font-semibold text-white">×{e.quantity}</span>}
                    </span>
                    <span className="mt-0.5 block truncate text-xs">{e.name.split(" // ")[0]}</span>
                    <span className="block text-[11px] text-[var(--muted)]">
                      {e.printing ? `${e.printing.set} #${e.printing.number ?? ""}` : "app printing"}
                      {e.chosen && <span className="text-[var(--accent)]"> · your pick</span>}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </>
        )}
      </details>

      <details className="text-xs text-[var(--muted)]">
        <summary className="cursor-pointer">Printing tips</summary>
        <ul className="mt-1 list-disc space-y-0.5 pl-5">
          <li>Print at <b>100% / actual size</b>. Turn off &ldquo;fit to page&rdquo; or &ldquo;scale&rdquo;, or the cards come out the wrong size.</li>
          <li>Ask for heavy card stock, color, single-sided.</li>
          <li>Cut on the grey guide lines at the page edges: each card has its own cut lines, with a thin black strip between neighbors.</li>
          <li>Double-faced cards print front and back next to each other in the same row: sleeve both in one sleeve, back to back, or choose &ldquo;Front only&rdquo; and use the real card or a checklist card.</li>
          <li>Sleeve the proxies in front of a real card (or a basic land) so they feel and shuffle like the rest of your deck.</li>
        </ul>
      </details>

      {picking && <PrintingPicker entry={picking} onPick={(p) => void pick(picking, p)} onClose={() => setPicking(null)} />}
    </section>
  );
}

/** All printings of one card; pick one, or go back to the default. */
function PrintingPicker({ entry, onPick, onClose }: { entry: ProxyEntry; onPick: (p: Printing | null) => void; onClose: () => void }) {
  const [printings, setPrintings] = useState<Printing[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [hideUb, setHideUb] = useState(false);
  const [back, setBack] = useState(false);

  useEffect(() => {
    fetchJson<{ printings: Printing[] }>(`/api/cards/printings?name=${encodeURIComponent(entry.name)}`)
      .then((r) => setPrintings(r.printings))
      .catch((e: Error) => setError(e.message));
  }, [entry.name]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const shown = (printings ?? []).filter((p) => !hideUb || !p.ub);
  const anyUb = (printings ?? []).some((p) => p.ub);
  const dfc = (printings ?? []).some((p) => p.faces.length > 1);
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-auto bg-black/60 p-4" role="dialog" aria-modal="true" aria-label={`Printings of ${entry.name}`} onClick={onClose}>
      <div className="w-full max-w-5xl space-y-3 rounded-xl border border-[var(--line)] bg-[var(--panel)] p-4" onClick={(e) => e.stopPropagation()}>
        <div className="flex flex-wrap items-center gap-3">
          <h3 className="font-display text-lg font-bold">{entry.name}</h3>
          <span className="text-sm text-[var(--muted)]">{printings ? `${printings.length} printing${printings.length === 1 ? "" : "s"}` : "Loading…"}</span>
          <span className="ml-auto flex flex-wrap items-center gap-3 text-sm">
            {dfc && (
              <label className="flex items-center gap-1">
                <input type="checkbox" checked={back} onChange={(e) => setBack(e.target.checked)} /> Show back faces
              </label>
            )}
            {anyUb && (
              <label className="flex items-center gap-1">
                <input type="checkbox" checked={hideUb} onChange={(e) => setHideUb(e.target.checked)} /> Hide crossover art
              </label>
            )}
            {entry.chosen && (
              <button type="button" onClick={() => onPick(null)} className="text-[var(--accent)] hover:underline">
                Use the default
              </button>
            )}
            <button type="button" onClick={onClose} className="rounded border border-[var(--line)] px-2 py-0.5">Close</button>
          </span>
        </div>
        {error && <p className="text-sm text-[var(--bad)]">{error}</p>}
        <ul className="grid gap-3 [grid-template-columns:repeat(auto-fill,minmax(160px,1fr))]">
          {shown.map((p) => {
            const current = entry.printing?.id === p.id;
            return (
              <li key={p.id}>
                <button type="button" onClick={() => onPick(p)} className={`w-full rounded-lg p-1 text-left hover:bg-[var(--panel-2)] ${current ? "ring-2 ring-[var(--accent)]" : ""}`}>
                  <span className="relative block">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={normal(back && p.faces[1] ? p.faces[1] : p.faces[0]!)} alt={`${entry.name}, ${p.setName}`} loading="lazy" className="w-full rounded-[7px]" />
                    {p.faces.length > 1 && (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={small(back ? p.faces[0]! : p.faces[1]!)} alt="" loading="lazy" className="absolute bottom-1 right-1 w-1/3 rounded-[4px] border border-black/40 shadow" />
                    )}
                  </span>
                  <span className="mt-1 block text-xs font-medium">
                    {p.set} #{p.number} · {p.released.slice(0, 4)}
                    {current && <span className="text-[var(--accent)]"> · printing now</span>}
                  </span>
                  <span className="block truncate text-[11px] text-[var(--muted)]" title={p.setName}>
                    {p.setName}
                    {p.look ? ` · ${p.look}` : ""}
                    {p.ub ? " · crossover" : ""}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}
