"use client";

import { useEffect, useState } from "react";
import type { SimRecord } from "@/lib/forge";
import { ProgressBar } from "./ProgressBar";

const clock = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

/** Progress of a run: games done, the game in progress and how long it has run, plus Forge's last output. */
export function SimLiveStatus({ sim }: { sim: Omit<SimRecord, "seatInfo"> }) {
  const [now, setNow] = useState(() => Date.now());
  const running = sim.status === "running";
  useEffect(() => {
    if (!running) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [running]);

  const done = sim.games.length;
  const total = sim.request.games;
  const limit = sim.request.clock * 1000;
  const live = sim.live;
  const since = live ? now - new Date(live.startedAt).getTime() : now - new Date(sim.startedAt).getTime();
  const quiet = sim.lastOutputAt ? now - new Date(sim.lastOutputAt).getTime() : 0;
  const over = running && live && live.game > 0 && since > limit + 30_000;

  let stage: string;
  if (!running) stage = `${done} of ${total} games`;
  else if (!live || live.game === 0) stage = `Starting Forge and loading its card database · ${clock(since)}`;
  else if (live.active && live.active > 1) stage = `${done} of ${total} done · ${live.active} games in progress at once · longest ${clock(since)} so far (a game is called a draw at ${clock(limit)})`;
  else stage = `Game ${live.game} of ${total} in progress · ${clock(since)} so far (a game is called a draw at ${clock(limit)})`;

  return (
    <div className="space-y-2">
      {running && <ProgressBar pct={(done / total) * 100 + (live && live.game > 0 ? Math.min(0.95, since / limit) * ((live.active ?? 1) * 100 / total) : 0)} stage={stage} />}
      {over && (
        <p className="text-sm text-[var(--warn)]">
          This game has passed its time limit; Forge should stop it shortly. If nothing changes within 3 more minutes, the app
          stops Forge and keeps the games already finished.
        </p>
      )}
      {running && quiet > 120_000 && <p className="text-xs text-[var(--muted)]">Forge has printed nothing for {clock(quiet)}. That is normal mid-game: it writes each game&apos;s log when the game ends.</p>}
      {sim.unsupported && sim.unsupported.length > 0 && (
        <p className="text-sm text-[var(--warn)]">
          Forge doesn&apos;t know {sim.unsupported.length === 1 ? "this card" : "these cards"}, so {sim.unsupported.length === 1 ? "it was" : "they were"} left out of the games:{" "}
          {sim.unsupported.map((u) => `${u.card}${u.deck ? ` (${u.deck})` : ""}`).join(", ")}. Updating Forge usually adds newer cards.
        </p>
      )}
      {sim.tail && sim.tail.length > 0 && (
        <details className="text-xs">
          <summary className="cursor-pointer text-[var(--muted)]">Forge output (last lines)</summary>
          <pre className="mt-1 max-h-60 overflow-auto whitespace-pre-wrap rounded bg-[var(--bg)] p-2">{sim.tail.join("\n")}</pre>
        </details>
      )}
    </div>
  );
}
