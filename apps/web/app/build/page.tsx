"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { BRACKET_PRESETS, DEFAULT_PRESET_ID } from "@commander-tuner/core";
import { DeckNameInput, deckNameProblem, useDeckNames } from "@/components/DeckNameInput";
import { CardNameInput } from "@/components/CardNameInput";
import { ProgressBar } from "@/components/ProgressBar";
import { readNdjson } from "@/components/ndjson";
import { fetchJson } from "@/components/fetchJson";
import { useAi, useModelChoice } from "@/components/useAi";
import { panel } from "@/components/ui";

interface Theme {
  slug: string;
  label: string;
  decks: number;
}

export default function BuildPage() {
  const router = useRouter();
  const [commander, setCommander] = useState("");
  const [deckName, setDeckName] = useState("");
  const taken = useDeckNames();
  const [partner, setPartner] = useState("");
  const [showPartner, setShowPartner] = useState(false);
  const [bracketId, setBracketId] = useState(DEFAULT_PRESET_ID);
  const [themes, setThemes] = useState<Theme[]>([]);
  const [themeInfo, setThemeInfo] = useState<{ decks: number; url?: string; enabled: boolean } | null>(null);
  const [rules, setRules] = useState<Array<{ label: string; description?: string }>>([]);
  const [splashMax, setSplashMax] = useState(2);
  const [theme, setTheme] = useState("");
  const [plan, setPlan] = useState("");
  const [maxPrice, setMaxPrice] = useState("");
  const [arenaOnly, setArenaOnly] = useState(false);
  const [model, setModel] = useModelChoice();
  const ai = useAi();
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState({ pct: 0, stage: "Starting" });
  const [error, setError] = useState<string | null>(null);
  const names = [commander, showPartner ? partner : ""].map((s) => s.trim()).filter(Boolean);

  // Load EDHREC themes once the commander name settles.
  const key = names.join("|");
  useEffect(() => {
    setThemes([]);
    setTheme("");
    setThemeInfo(null);
    setRules([]);
    if (!commander.trim() || commander.trim().length < 4) return;
    const t = setTimeout(() => {
      fetchJson<{ themes: Theme[]; decks: number; url?: string; enabled: boolean; rules: Array<{ label: string; description?: string }> }>(
        `/api/edhrec/themes?names=${encodeURIComponent(key)}`,
      )
        .then((j) => {
          setThemes(j.themes);
          setThemeInfo({ decks: j.decks, url: j.url, enabled: j.enabled });
          setRules(j.rules ?? []);
        })
        .catch(() => {});
    }, 700);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  async function build(withModel: string | null) {
    setBusy(true);
    setError(null);
    setProgress({ pct: 0, stage: "Starting" });
    try {
      const res = await fetch("/api/build", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: deckName.trim(),
          commanders: names,
          bracketId,
          theme: theme || undefined,
          themeLabel: themes.find((t) => t.slug === theme)?.label,
          plan,
          maxPrice: maxPrice && !arenaOnly ? Number(maxPrice) : undefined,
          arenaOnly,
          model: withModel,
          splashMax: rules.length ? splashMax : undefined,
        }),
      });
      const out = await readNdjson<{ deckId?: number }>(res, setProgress);
      if (out.error || !out.deckId) throw new Error(out.error ?? "The build did not finish.");
      router.push(`/decks/${out.deckId}`);
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }

  return (
    <div className="max-w-3xl space-y-5">
      <div>
        <h1 className="text-lg font-semibold">Build a deck from a commander</h1>
        <p className="text-sm text-[var(--muted)]">
          Candidates come from EDHREC (what players run with this commander) and Scryfall searches; every card is checked on
          Scryfall for legality, color identity, your bracket and price. Card counts follow the bracket. The result is exactly 100
          cards, saved as a new deck you can audit and tune.
        </p>
      </div>

      <section className={`${panel} p-4 space-y-4`}>
        <div className="space-y-1">
          <label className="text-sm font-medium">Commander</label>
          <CardNameInput value={commander} onChange={setCommander} placeholder="e.g. Hei Bai, Forest Guardian" autoFocus />
          {showPartner ? (
            <div className="flex gap-2 items-center pt-1">
              <CardNameInput value={partner} onChange={setPartner} placeholder="Partner or background" />
              <button className="text-sm text-[var(--muted)] hover:underline shrink-0" onClick={() => { setPartner(""); setShowPartner(false); }}>
                Remove
              </button>
            </div>
          ) : (
            <button className="text-sm text-[var(--accent)] hover:underline" onClick={() => setShowPartner(true)}>
              + Add partner / background
            </button>
          )}
        </div>

        <DeckNameInput
          value={deckName}
          onChange={setDeckName}
          taken={taken}
          suggestion={`${(commander.trim() || "Hei Bai, Forest Guardian").split(",")[0]} – ${themes.find((t) => t.slug === theme)?.label ?? "Bracket 3"}`}
        />

        {/* The bracket to build for: card counts, Game Changers and what's allowed all follow it. */}
        <div className="space-y-1.5 text-sm" role="radiogroup" aria-label="Bracket to build">
          <span className="font-medium block">Bracket to build</span>
          <div className="grid grid-cols-5 gap-1.5">
            {BRACKET_PRESETS.map((p) => (
              <button
                key={p.id}
                role="radio"
                aria-checked={bracketId === p.id}
                onClick={() => setBracketId(p.id)}
                className={`rounded-lg border px-2 py-1.5 text-left ${bracketId === p.id ? "border-[var(--accent)] bg-[var(--accent-soft)]" : "border-[var(--line)] hover:border-[var(--accent)]"}`}
              >
                <span className="block text-lg font-bold leading-none">{p.bracket}</span>
                <span className="block text-xs">{p.name.split("·")[1]?.trim() ?? p.name}</span>
              </button>
            ))}
          </div>
          <p className="text-xs text-[var(--muted)]">{BRACKET_PRESETS.find((p) => p.id === bracketId)?.description}</p>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <label className="text-sm space-y-1">
            <span className="font-medium block">Max price per card (USD, optional)</span>
            <input
              value={arenaOnly ? "" : maxPrice}
              disabled={arenaOnly}
              onChange={(e) => setMaxPrice(e.target.value.replace(/[^\d.]/g, ""))}
              inputMode="decimal"
              placeholder={arenaOnly ? "not used for Arena decks" : "no limit"}
              className="w-full rounded border border-[var(--line)] bg-[var(--panel)] px-2 py-1.5"
            />
          </label>
        </div>

        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" checked={arenaOnly} onChange={(e) => setArenaOnly(e.target.checked)} className="mt-1" />
          <span>
            <span className="font-medium">MTG Arena cards only</span>
            <span className="block text-[var(--muted)]">
              Every card, including the commander, must be on MTG Arena. Tuning this deck later keeps to Arena cards too. Arena-only digital cards
              (Alchemy) are left out because the simulator can&apos;t play them.
            </span>
          </span>
        </label>

        <div className="space-y-1 text-sm">
          <span className="font-medium block">Theme (from EDHREC, optional)</span>
          {themeInfo && !themeInfo.enabled && <p className="text-[var(--muted)]">EDHREC is switched off; the build uses Scryfall only.</p>}
          {themeInfo?.enabled && !themes.length && <p className="text-[var(--muted)]">No EDHREC themes found for this commander.</p>}
          {!themeInfo && <p className="text-[var(--muted)]">Enter a commander to see the themes players build.</p>}
          {themes.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              <button
                onClick={() => setTheme("")}
                className={`rounded-full border px-3 py-0.5 ${theme === "" ? "border-[var(--accent)] text-[var(--accent)]" : "border-[var(--line)]"}`}
              >
                Any ({themeInfo?.decks.toLocaleString()} decks)
              </button>
              {themes.slice(0, 16).map((t) => (
                <button
                  key={t.slug}
                  onClick={() => setTheme(t.slug)}
                  className={`rounded-full border px-3 py-0.5 ${theme === t.slug ? "border-[var(--accent)] text-[var(--accent)]" : "border-[var(--line)]"}`}
                >
                  {t.label} <span className="text-[var(--muted)]">{t.decks.toLocaleString()}</span>
                </button>
              ))}
            </div>
          )}
        </div>

        {rules.length > 0 && (
          <div className="rounded bg-[var(--bg)] p-3 text-sm space-y-1">
            <div className="font-medium">{rules[0]!.label}</div>
            {rules[0]!.description && <p className="text-[var(--muted)] italic">“{rules[0]!.description}”</p>}
            <label className="flex flex-wrap items-center gap-2">
              Splash
              <select value={splashMax} onChange={(e) => setSplashMax(Number(e.target.value))} className="rounded border border-[var(--line)] bg-[var(--panel)] px-1 py-0.5">
                <option value={0}>no extra colors</option>
                <option value={1}>up to 1 color</option>
                <option value={2}>up to 2 colors</option>
                <option value={3}>up to 3 colors</option>
              </select>
              <span className="text-[var(--muted)]">
                for off-color cards the rule allows, paid for with basic lands. The app picks the colors the best candidates need.
              </span>
            </label>
          </div>
        )}

        <label className="block text-sm space-y-1">
          <span className="font-medium block">Your plan (optional)</span>
          <textarea
            value={plan}
            onChange={(e) => setPlan(e.target.value)}
            rows={3}
            placeholder="How should the deck win? Name cards or kinds of cards and they'll be searched for: e.g. Superfriends with all the Chandras; Get Shrines out fast; drain to win."
            className="w-full rounded border border-[var(--line)] bg-[var(--panel)] p-2"
          />
        </label>

        <div className="flex flex-wrap items-center gap-3 pt-1">
          <button disabled={busy || !commander.trim() || !!deckNameProblem(deckName, taken)} onClick={() => void build(model)} className="rounded-md bg-[var(--accent)] px-4 py-2 text-sm font-medium text-[var(--on-accent)] disabled:opacity-50">
            Build with {ai.models.find((x) => x.id === model)?.label ?? ai.Name}
          </button>
          <button disabled={busy || !commander.trim() || !!deckNameProblem(deckName, taken)} onClick={() => void build(null)} className="rounded-md border border-[var(--line)] px-4 py-2 text-sm disabled:opacity-50">
            Basic build (no AI)
          </button>
          <label className="text-xs text-[var(--muted)]">
            Model{" "}
            <select
              value={model}
              disabled={busy}
              onChange={(e) => setModel(e.target.value)}
              className="rounded border border-[var(--line)] bg-[var(--panel)] px-1 py-0.5 text-[var(--ink)]"
            >
              {ai.models.map((x) => (
                <option key={x.id} value={x.id}>{x.label}{x.blurb ? ` · ${x.blurb}` : ""}</option>
              ))}
            </select>
          </label>
        </div>
        {busy && <ProgressBar pct={progress.pct} stage={progress.stage} />}
        {error && <p className="text-sm text-[var(--bad)]">{error}</p>}
      </section>
    </div>
  );
}
