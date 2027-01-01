"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { ForgeStatus } from "@/lib/forge";
import type { BracketFit } from "@/lib/bracketFit";
import type { ExportResult } from "@/lib/forgePlay";
import { BracketBadge, matchupWarnings, useBracketFits } from "@/components/BracketBadge";
import { fetchJson } from "@/components/fetchJson";
import { RunningGames } from "@/components/RunningGames";
import { ForgePicker } from "@/components/ForgePicker";
import { panel } from "@/components/ui";

interface DeckItem {
  id: number;
  name: string;
  gauntlet?: { label: string };
}

const step = "flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[var(--accent)] text-xs font-semibold text-[var(--on-accent)]";

/** Play your deck yourself against Forge's computer players, in Forge's own game window. */
export default function PlayPage() {
  const router = useRouter();
  const [status, setStatus] = useState<ForgeStatus | null>(null);
  const [decks, setDecks] = useState<DeckItem[]>([]);
  const [mine, setMine] = useState<number | null>(null);
  const [opponents, setOpponents] = useState<number[]>([]);
  const [sent, setSent] = useState<ExportResult | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  // Seconds since you pressed Play or Watch, to explain a slow start.
  const [waited, setWaited] = useState(0);
  // The step the server is on while it sets up the table (it answers by the token sent with the start).
  const startToken = useRef("");
  const [startStep, setStartStep] = useState<{ stage: string; seconds: number; stepSeconds: number } | null>(null);
  const starting = busy === "play" || busy === "watch" || busy === "test";
  useEffect(() => {
    if (!starting) {
      setWaited(0);
      setStartStep(null);
      return;
    }
    const t0 = Date.now();
    const iv = setInterval(() => {
      setWaited(Math.round((Date.now() - t0) / 1000));
      if (startToken.current)
        fetch(`/api/table/starting?token=${encodeURIComponent(startToken.current)}`)
          .then((r) => r.json())
          .then((j: { step: typeof startStep }) => j.step && setStartStep(j.step))
          .catch(() => {});
    }, 1000);
    return () => clearInterval(iv);
  }, [starting]);
  const newToken = () => (startToken.current = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`);
  const [msg, setMsg] = useState<{ tone: "ok" | "bad"; text: string } | null>(null);
  // Planeswalker playbooks for the robots (on by default; remembered per browser).
  const [playbooks, setPlaybooks] = useState(true);
  // Random opponents: how many robots (0 = pick them yourself), drawn when the game starts.
  const [randomCount, setRandomCount] = useState(0);
  // Moxfield links to play against without importing them (one per line, up to 3 opponents in all).
  const [moxText, setMoxText] = useState("");
  const moxLinks = moxText.split(/\s+/).filter((u) => /moxfield\.com\/decks\//i.test(u));
  useEffect(() => {
    try {
      const n = Number(localStorage.getItem("ct-random-opponents"));
      if (n >= 1 && n <= 3) setRandomCount(n);
      if (localStorage.getItem("ct-playbooks") === "off") setPlaybooks(false);
    } catch {
      /* storage unavailable */
    }
  }, []);

  useEffect(() => {
    fetchJson<ForgeStatus>("/api/forge/status").then(setStatus).catch(() => {});
    fetchJson<{ decks: DeckItem[] }>("/api/decks")
      .then((j) => {
        const sorted = [...j.decks].sort((a, b) => Number(!!b.gauntlet) - Number(!!a.gauntlet));
        setDecks(sorted);
        // From a deck page's "Play tester" link: that deck is preselected.
        const asked = Number(new URLSearchParams(window.location.search).get("test"));
        const first = j.decks.find((d) => !d.gauntlet && (!asked || d.id === asked)) ?? j.decks.find((d) => !d.gauntlet);
        if (first) setMine(first.id);
        setOpponents(sorted.filter((d) => d.gauntlet).slice(0, 3).map((d) => d.id));
      })
      .catch(() => {});
  }, []);

  const fits = useBracketFits(mine ? [mine, ...opponents] : []);
  const fitOf = (id: number) => (typeof fits[id] === "object" ? (fits[id] as BracketFit) : undefined);
  const nameOf = (id: number) => decks.find((d) => d.id === id)?.name ?? `#${id}`;
  const chooseRandom = (n: number) => {
    setRandomCount(n);
    try {
      localStorage.setItem("ct-random-opponents", String(n));
    } catch {
      /* storage unavailable */
    }
  };
  // The pool for random opponents: your gauntlet decks, or every other deck if you have fewer gauntlet decks than seats.
  const randomPool = (() => {
    const others = decks.filter((d) => d.id !== mine);
    const gauntlet = others.filter((d) => d.gauntlet);
    return gauntlet.length >= randomCount ? gauntlet : others;
  })();
  const drawOpponents = (): number[] => {
    const pool = randomPool.map((d) => d.id);
    for (let i = pool.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [pool[i], pool[j]] = [pool[j]!, pool[i]!];
    }
    return pool.slice(0, randomCount);
  };
  // Random opponents are drawn as soon as you choose how many (kept secret until the table), so their AI plans can
  // be written while you get ready instead of when you press Start.
  const [drawn, setDrawn] = useState<number[]>([]);
  const poolKey = randomPool.map((d) => d.id).join(",");
  useEffect(() => {
    setDrawn(randomCount ? drawOpponents() : []);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [randomCount, poolKey]);
  const chosen = randomCount ? drawn : opponents;
  // Head start: once the decks have settled for a moment, the server writes any robot plans they still need.
  const prepKey = mine && playbooks && chosen.length ? [mine, ...chosen].join(",") : "";
  useEffect(() => {
    if (!prepKey) return;
    const t = setTimeout(() => {
      void fetch("/api/table/prepare", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ deckIds: prepKey.split(",").map(Number) }) }).catch(() => {});
    }, 1500);
    return () => clearTimeout(t);
  }, [prepKey]);
  const seats = (randomCount ? Math.min(randomCount, randomPool.length) : opponents.length) + moxLinks.length;
  const warnings = mine ? matchupWarnings(fitOf(mine), opponents.map((o) => ({ name: nameOf(o), fit: fitOf(o) }))) : [];

  const send = async (ids: number[], key: string) => {
    setBusy(key);
    setMsg(null);
    try {
      const r = await fetchJson<ExportResult>("/api/forge/export", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ deckIds: ids }) });
      setSent(r);
      setMsg({ tone: r.problems.length ? "bad" : "ok", text: `Sent ${r.written.length} deck${r.written.length === 1 ? "" : "s"} to Forge.${r.problems.length ? ` ${r.problems.join(" ")}` : ""}` });
    } catch (e) {
      setMsg({ tone: "bad", text: (e as Error).message });
    } finally {
      setBusy(null);
    }
  };
  const [ui, setUi] = useState<"modern" | "classic">("modern");
  const open = async (which: "modern" | "classic") => {
    setUi(which);
    setBusy("open");
    try {
      const r = await fetchJson<{ ok: boolean; message: string }>("/api/forge/launch", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ui: which }) });
      setMsg({ tone: "ok", text: r.message });
    } catch (e) {
      setMsg({ tone: "bad", text: (e as Error).message });
    } finally {
      setBusy(null);
    }
  };

  const yours = decks.filter((d) => !d.gauntlet);
  return (
    <div className="max-w-4xl space-y-5">
      <div>
        <h1 className="text-lg font-semibold">Play against the robots</h1>
        <p className="text-sm text-[var(--muted)]">
          You play your deck yourself against Forge&apos;s computer players, with every rule enforced: on the app&apos;s own table (pick
          the decks and press <span className="font-medium text-[var(--ink)]">Play in the app</span>), or in Forge&apos;s own game window (steps 2–3).
        </p>
      </div>

      {status && !status.ready && (
        <p className="rounded bg-[var(--bg)] p-3 text-sm text-[var(--warn)]">Forge is not set up yet: {status.problem} (see “Simulated games” in the README).</p>
      )}

      <RunningGames compact />

      <section className={`${panel} p-4 space-y-2`}>
        <h2 className="font-semibold">Play tester</h2>
        <p className="text-sm text-[var(--muted)]">
          Goldfish your deck: you play it alone against an opponent that only plays lands. Forge runs every step (untap, upkeep, draw,
          triggers, counters such as prowess), and you get buttons to draw, look at the top cards, scry, surveil, search your library and
          start over with a new shuffle.
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <select value={mine ?? ""} onChange={(e) => setMine(Number(e.target.value) || null)} className="rounded border border-[var(--line)] bg-[var(--panel)] px-1 py-1 text-sm" aria-label="Deck to test">
            {yours.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
          </select>
          <button
            disabled={!mine || !!busy || !status?.ready}
            onClick={async () => {
              if (!document.fullscreenElement) void document.documentElement.requestFullscreen?.().catch(() => {});
              setBusy("test");
              setMsg(null);
              try {
                const r = await fetchJson<{ table: { id: number } }>("/api/table", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ deckIds: [mine!], goldfish: true, token: newToken() }) });
                router.push(`/table/${r.table.id}`);
              } catch (e) {
                setMsg({ tone: "bad", text: (e as Error).message });
                setBusy(null);
              }
            }}
            className="rounded-md bg-[var(--accent)] px-4 py-2 text-sm font-semibold text-[var(--on-accent)] disabled:opacity-50"
          >
            {busy === "test" ? "Starting…" : "Test this deck"}
          </button>
        </div>
        {busy === "test" && <div className="mt-2"><StartProgress step={startStep} waited={waited} goldfish /></div>}
      </section>

      <section className={`${panel} p-4 space-y-3`}>
        <div className="flex items-center gap-2">
          <span className={step}>1</span>
          <h2 className="font-semibold">Choose the decks</h2>
        </div>
        <label className="block text-sm">
          <span className="font-medium">You play</span>{" "}
          <select value={mine ?? ""} onChange={(e) => setMine(Number(e.target.value) || null)} className="rounded border border-[var(--line)] bg-[var(--panel)] px-1 py-0.5">
            {yours.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
          </select>
        </label>
        <div className="text-sm">
          <span className="font-medium">Robot opponents</span> <span className="text-[var(--muted)]">(up to 3)</span>
          <div className="mt-1 flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => chooseRandom(0)}
              className={`rounded border px-2 py-0.5 text-xs ${!randomCount ? "border-[var(--accent)] bg-[var(--accent)] text-[var(--on-accent)]" : "border-[var(--line)]"}`}
            >
              I&apos;ll pick
            </button>
            {[1, 2, 3].map((n) => (
              <button
                key={n}
                type="button"
                onClick={() => chooseRandom(n)}
                disabled={decks.filter((d) => d.id !== mine).length < n}
                className={`rounded border px-2 py-0.5 text-xs disabled:opacity-40 ${randomCount === n ? "border-[var(--accent)] bg-[var(--accent)] text-[var(--on-accent)]" : "border-[var(--line)]"}`}
                title={`Draw ${n} opponent${n === 1 ? "" : "s"} at random when the game starts: you find out who at the table`}
              >
                🎲 {n} random
              </button>
            ))}
          </div>
          {randomCount > 0 ? (
            <p className="mt-1 text-xs text-[var(--muted)]">
              {seats - moxLinks.length} opponent{seats - moxLinks.length === 1 ? "" : "s"} drawn at random from {randomPool.length} {randomPool.some((d) => !d.gauntlet) ? "decks" : "gauntlet decks"} when the game starts. You find out who at the table.
            </p>
          ) : (
          <div className="mt-1 grid gap-x-6 gap-y-1 sm:grid-cols-2">
            {decks.filter((d) => d.id !== mine).map((d) => (
              <label key={d.id} className="flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={opponents.includes(d.id)}
                  disabled={!opponents.includes(d.id) && opponents.length >= 3}
                  onChange={(e) => setOpponents(e.target.checked ? [...opponents, d.id] : opponents.filter((x) => x !== d.id))}
                />
                <span className="truncate">{d.name}</span>
                {d.gauntlet && <span className="text-xs text-[var(--muted)]">gauntlet</span>}
              </label>
            ))}
          </div>
          )}
        </div>
        <label className="block text-sm">
          <span className="font-medium">Moxfield opponents</span> <span className="text-[var(--muted)]">(optional: paste public deck links, one per line)</span>
          <textarea
            value={moxText}
            onChange={(e) => setMoxText(e.target.value)}
            rows={moxLinks.length > 1 ? 3 : 2}
            placeholder="https://moxfield.com/decks/…"
            className="mt-1 block w-full rounded border border-[var(--line)] bg-[var(--panel)] px-2 py-1 font-mono text-xs"
          />
          <span className="mt-0.5 block text-xs text-[var(--muted)]">
            {seats > 3
              ? `That's ${seats} opponents; a table seats 3. Remove a link or pick fewer decks.`
              : moxLinks.length
                ? `${moxLinks.length === 1 ? "1 Moxfield deck joins as a robot" : `${moxLinks.length} Moxfield decks join as robots`}. They're loaded for the game only, not added to My decks.`
                : "Play against any public Moxfield deck without importing it. These count toward the 3 opponents."}
          </span>
        </label>
        <label className="flex items-start gap-2 text-sm">
          <input
            type="checkbox"
            className="mt-1"
            checked={playbooks}
            onChange={(e) => {
              setPlaybooks(e.target.checked);
              try {
                localStorage.setItem("ct-playbooks", e.target.checked ? "on" : "off");
              } catch {
                /* storage unavailable */
              }
            }}
          />
          <span>
            <span className="font-medium">Smarter robots</span>
            <span className="block text-xs text-[var(--muted)]">
              The AI reads each deck once and writes the robots a game plan: what to cast first, what to hold back, which hands to keep, how to use
              their planeswalkers, and who at the table is closest to winning (robots focus attacks and removal on them, you included). Forge&apos;s own AI
              decides everything else. A few cents per new deck version, stored after that. Play games only.
            </span>
          </span>
        </label>
        {mine && !randomCount && (
          <div className="rounded bg-[var(--bg)] p-2 text-xs space-y-1">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <span className="font-medium">Power check:</span>
              <span className="flex items-center gap-1">You <BracketBadge fit={fits[mine]} /></span>
              {opponents.map((o) => <span key={o} className="flex items-center gap-1">{nameOf(o)} <BracketBadge fit={fits[o]} /></span>)}
            </div>
            {warnings.map((w) => <p key={w} className="text-[var(--warn)]">⚠ {w}</p>)}
          </div>
        )}
        <div className="flex flex-wrap items-center gap-3">
          {(["play", "watch"] as const).map((mode) => (
            <button
              key={mode}
              disabled={!mine || !!busy || !status?.ready || (randomCount > 0 && !seats) || seats > 3}
              onClick={async () => {
                // Games are played full screen; the browser only allows that straight from a click.
                if (mode === "play" && !document.fullscreenElement) void document.documentElement.requestFullscreen?.().catch(() => {});
                setBusy(mode);
                setMsg(null);
                try {
                  const r = await fetchJson<{ table: { id: number } }>("/api/table", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ deckIds: [mine!, ...(randomCount ? (drawn.length ? drawn : drawOpponents()) : opponents)], moxfield: moxLinks, play: mode === "play", playbooks, token: newToken() }) });
                  router.push(`/table/${r.table.id}`);
                } catch (e) {
                  setMsg({ tone: "bad", text: (e as Error).message });
                  setBusy(null);
                }
              }}
              className={mode === "play" ? "rounded-md bg-[var(--accent)] px-4 py-2 text-sm font-semibold text-[var(--on-accent)] disabled:opacity-50" : "rounded-md border border-[var(--line)] px-3 py-2 text-sm disabled:opacity-50"}
            >
              {busy === mode ? "Starting…" : mode === "play" ? `Play in the app (you + ${seats} robot${seats === 1 ? "" : "s"}${randomCount || moxLinks.length ? `: ${[randomCount ? `${seats - moxLinks.length} random` : opponents.length ? `${opponents.length} picked` : "", moxLinks.length ? `${moxLinks.length} from Moxfield` : ""].filter(Boolean).join(", ")}` : ""})` : "Watch the robots play"}
            </button>
          ))}
          <button
            disabled={!mine || !!busy || !status?.ready}
            onClick={() => void send([mine!, ...(randomCount ? drawOpponents() : opponents)], "send")}
            className="rounded-md border border-[var(--line)] px-3 py-2 text-sm disabled:opacity-50"
          >
            {busy === "send" ? "Sending…" : `Send ${1 + seats - moxLinks.length} decks to Forge`}
          </button>
          <button disabled={!!busy || !decks.length || !status?.ready} onClick={() => void send(decks.map((d) => d.id), "all")} className="text-sm text-[var(--accent)] hover:underline disabled:opacity-50">
            {busy === "all" ? "Sending…" : `or send all ${decks.length} decks`}
          </button>
        </div>
        {(busy === "play" || busy === "watch") && <StartProgress step={startStep} waited={waited} goldfish={false} />}
        {msg && busy === null && msg.tone === "bad" && <p className="text-sm text-[var(--bad)]">{msg.text}</p>}
        {sent && (
          <p className="text-xs text-[var(--muted)]">
            Saved in <code>{sent.dir}</code>: {sent.written.map((w) => w.name).join(", ")}. Sending again replaces them with the current versions.
          </p>
        )}
      </section>

      <section className={`${panel} p-4 space-y-3`}>
        <div className="flex items-center gap-2">
          <span className={step}>2</span>
          <h2 className="font-semibold">Open Forge</h2>
        </div>
        <ForgePicker status={status} onChange={setStatus} />
        <div className="flex flex-wrap items-center gap-3">
          <button disabled={!!busy || !status?.ready} onClick={() => void open("modern")} className="rounded-md bg-[var(--accent)] px-4 py-2 text-sm font-medium text-[var(--on-accent)] disabled:opacity-50">
            {busy === "open" && ui === "modern" ? "Opening…" : "Open Forge (modern look)"}
          </button>
          <button disabled={!!busy || !status?.ready} onClick={() => void open("classic")} className="text-sm text-[var(--accent)] hover:underline disabled:opacity-50">
            or the classic window
          </button>
        </div>
        <p className="text-xs text-[var(--muted)]">
          The modern look is Forge&apos;s newer interface (from its phone app): bigger cards, cleaner table. You can also open it yourself by
          double-clicking <code>{ui === "modern" ? "forge-adventure.command" : "forge.command"}</code> in your Forge folder{status?.dir ? ` (${status.dir})` : ""}. If
          Forge was already open, close and reopen it so it sees the new decks.
        </p>
      </section>

      <section className={`${panel} p-4 space-y-2`}>
        <div className="flex items-center gap-2">
          <span className={step}>3</span>
          <h2 className="font-semibold">Start a Commander game in Forge</h2>
        </div>
        {ui === "modern" ? (
          <ol className="ml-8 list-decimal space-y-1 text-sm">
            <li>On the first screen choose <b>Classic Mode</b> (Adventure is Forge&apos;s single-player campaign).</li>
            <li>Choose <b>New Game → Constructed</b>.</li>
            <li>Tap the <b>Variants</b> button (the swirl icon at the top) and choose <b>Commander</b>.</li>
            <li>Player 1 is you. Tap its deck and pick yours from the Commander decks: the app&apos;s start with <b>“CT - ”</b>.</li>
            <li>Set players to {1 + opponents.length}; make the others <b>AI</b> and pick their decks the same way. Then <b>Start</b>.</li>
          </ol>
        ) : (
          <ol className="ml-8 list-decimal space-y-1 text-sm">
            <li>On Forge&apos;s home screen, choose <b>Sanctioned → Constructed</b> in the menu on the left.</li>
            <li>Click <b>Variants</b> and choose <b>Commander</b>.</li>
            <li>Player 1 is you (<b>Human</b>). In its deck list open <b>Commander Decks</b> and pick your deck: the app&apos;s decks start with <b>“CT - ”</b>.</li>
            <li>Add players until there are {1 + opponents.length}; set each to <b>AI</b> and pick an opponent deck the same way.</li>
            <li>Click <b>Start</b>. Hover a card to read it; Forge asks you for each decision (mulligans, targets, blocks).</li>
          </ol>
        )}
        <p className="text-xs text-[var(--muted)]">Menu names come from Forge&apos;s source; if your version words them slightly differently, look for the same steps.</p>
        <p className="text-xs text-[var(--muted)]">
          Forge downloads card pictures the first time it shows them, so the first game needs internet and can look plain for a moment.
          Games you play yourself aren&apos;t recorded in this app; use <Link className="underline" href="/sims">Simulations</Link> for measured results.
        </p>
      </section>

      {msg && <p className="text-sm" style={{ color: msg.tone === "ok" ? "var(--ok)" : "var(--bad)" }}>{msg.text}</p>}
    </div>
  );
}

/** The steps of setting up a table, in order, as the server names them (matched by their start). */
const START_STEPS = [
  { match: "Checking Forge", label: "Checking Forge" },
  { match: "Compiling", label: "Compiling the game bridge" },
  { match: "Loading", label: "Loading the decks" },
  { match: "Writing", label: "Robot game plans" },
  { match: "Starting Forge", label: "Starting Forge" },
];

/**
 * A loading bar for game start: which step the server is on, how long it has taken, and a bar that moves through the
 * steps (and creeps along within a slow one, so it never looks frozen). The table page takes over once Forge deals.
 */
function StartProgress({ step, waited, goldfish }: { step: { stage: string; seconds: number; stepSeconds: number } | null; waited: number; goldfish: boolean }) {
  const steps = goldfish ? START_STEPS.filter((s) => s.match !== "Writing") : START_STEPS;
  const at = step ? Math.max(0, steps.findIndex((s) => step.stage.startsWith(s.match))) : 0;
  // Within a step the bar moves toward the next one without ever reaching it: fast at first, then slower.
  const within = step ? 1 - Math.exp(-step.stepSeconds / 12) : Math.min(0.5, waited / 8);
  const pct = Math.round(((at + within * 0.9) / steps.length) * 100);
  const slow = step && step.stepSeconds >= 30;
  return (
    <div className="max-w-xl space-y-1.5 rounded-lg border border-[var(--line)] bg-[var(--panel)] p-3" role="status" aria-live="polite">
      <div className="flex items-baseline justify-between gap-2 text-sm">
        <span className="font-medium">{step ? step.stage : "Starting…"}</span>
        <span className="tabular-nums text-xs text-[var(--muted)]">{waited} s</span>
      </div>
      <div className="h-2 overflow-hidden rounded-full bg-[var(--bg)]" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} aria-label="Setting up the table">
        <div className="h-full rounded-full bg-[var(--accent)] transition-[width] duration-700 ease-out" style={{ width: `${Math.max(4, pct)}%` }} />
      </div>
      <ol className="flex flex-wrap gap-x-3 gap-y-0.5 text-[11px]">
        {steps.map((s, i) => (
          <li key={s.match} className={i < at ? "text-[var(--ok)]" : i === at ? "font-semibold text-[var(--ink)]" : "text-[var(--muted)]"}>
            {i < at ? "✓ " : i === at ? "● " : ""}{s.label}
          </li>
        ))}
      </ol>
      {slow && (
        <p className="text-xs text-[var(--warn)]">
          This step is slow ({step!.stepSeconds} s).{" "}
          {step!.stage.startsWith("Compiling") ? "The first game after an update compiles the bridge; it can take a minute or two." : step!.stage.startsWith("Loading") ? "Card lookups on Scryfall or Commander Spellbook are slow right now." : "It stops by itself with a message if it's stuck."}
        </p>
      )}
    </div>
  );
}
