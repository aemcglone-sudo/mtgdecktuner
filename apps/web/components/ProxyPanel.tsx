"use client";

import { useState } from "react";
import { panel } from "./ui";

/** Download the deck as printable proxy sheets (PDF), ready for a print shop. */
export function ProxyPanel({ deckId, deckName }: { deckId: string; deckName: string }) {
  const [layout, setLayout] = useState<8 | 9>(8);
  const [paper, setPaper] = useState<"letter" | "a4">("letter");
  const [basics, setBasics] = useState(true);
  const [art, setArt] = useState<"classic" | "app">("classic");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: "ok" | "bad"; text: string } | null>(null);

  const download = async () => {
    setBusy(true);
    setMsg(null);
    try {
      const res = await fetch(`/api/decks/${deckId}/proxies?layout=${layout}&paper=${paper}&basics=${basics ? 1 : 0}&art=${art}`);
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
        text: `${res.headers.get("X-Cards")} cards on ${res.headers.get("X-Pages")} pages (${(blob.size / 1e6).toFixed(1)} MB).${missing.length ? ` Not included (no verified card): ${missing.join(", ")}.` : ""}`,
      });
    } catch (e) {
      setMsg({ tone: "bad", text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };

  const sel = "rounded border border-[var(--line)] bg-[var(--panel)] px-1 py-0.5";
  return (
    <section className={`${panel} p-4 space-y-3`}>
      <div>
        <h2 className="font-semibold">Print proxies</h2>
        <p className="max-w-3xl text-sm text-[var(--muted)]">
          A PDF of every card at real size (63 × 88 mm) with a thin black bleed and cut guides, both faces of double-faced cards, using
          Scryfall&apos;s card images. Upload it to a print shop such as Staples, or print it yourself. For playtesting only.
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
        <label title="Classic skips crossover printings (Star Trek, Final Fantasy, Turtles…) when a card has a regular one.">
          Card art{" "}
          <select value={art} onChange={(e) => setArt(e.target.value as "classic" | "app")} className={sel}>
            <option value="classic">Classic printings</option>
            <option value="app">As shown in the app</option>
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
      <details className="text-xs text-[var(--muted)]">
        <summary className="cursor-pointer">Printing tips</summary>
        <ul className="mt-1 list-disc space-y-0.5 pl-5">
          <li>Print at <b>100% / actual size</b>. Turn off &ldquo;fit to page&rdquo; or &ldquo;scale&rdquo;, or the cards come out the wrong size.</li>
          <li>Ask for heavy card stock, color, single-sided.</li>
          <li>Cut on the grey guide lines at the page edges: each card has its own cut lines, with a thin black strip between neighbors.</li>
          <li>Sleeve them in front of a real card (or a basic land) so they feel and shuffle like the rest of your deck.</li>
        </ul>
      </details>
    </section>
  );
}
