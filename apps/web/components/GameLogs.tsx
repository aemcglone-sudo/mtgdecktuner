"use client";

import { useEffect, useState } from "react";
import { SendToClaude } from "./SendToClaude";

interface Log {
  name: string;
  bytes: number;
  modified: string;
  table: number;
}

/** The saved game logs, each a download, for sending in when a game misbehaves. */
export function GameLogs() {
  const [logs, setLogs] = useState<Log[] | null>(null);
  const [all, setAll] = useState(false);
  useEffect(() => {
    fetch("/api/game-logs")
      .then((r) => r.json())
      .then((j: { logs?: Log[] }) => setLogs(j.logs ?? []))
      .catch(() => setLogs([]));
  }, []);
  if (!logs) return null;
  const shown = all ? logs : logs.slice(0, 10);
  const size = (b: number) => (b < 1024 * 1024 ? `${Math.max(1, Math.round(b / 1024))} KB` : `${(b / 1024 / 1024).toFixed(1)} MB`);
  return (
    <section className="rounded-lg border border-[var(--line)] bg-[var(--panel)] p-4">
      <h2 className="font-semibold">Game logs</h2>
      <p className="mt-1 text-sm text-[var(--muted)]">
        Every game keeps a log of your clicks, what Forge asked for, how long it took to answer, and turns and phases. If a game
        hangs or a robot does something odd, press Send to Claude: it puts the log in your private log repository (CLAUDE_LOG_REPO in
        .env.local) for Claude to read. Otherwise logs stay on this computer; the newest 100 are kept.
      </p>
      {logs.length === 0 ? (
        <p className="mt-3 text-sm text-[var(--muted)]">No logs yet. One appears when you start a game.</p>
      ) : (
        <ul className="mt-3 divide-y divide-[var(--line)] text-sm">
          {shown.map((l) => (
            <li key={l.name} className="flex items-center justify-between gap-3 py-1.5">
              <span>
                Table #{l.table} · started {new Date(l.name.slice(0, 10) + "T" + l.name.slice(11, 19).replace(/-/g, ":") + "Z").toLocaleString()}
                <span className="text-[var(--muted)]"> · {size(l.bytes)}</span>
              </span>
              <span className="flex shrink-0 items-start gap-4">
                <SendToClaude name={l.name} />
                <a className="text-[var(--accent)] hover:underline" href={`/api/game-logs/${l.name}`} download={l.name}>
                  Download log
                </a>
              </span>
            </li>
          ))}
        </ul>
      )}
      {logs.length > 10 && (
        <button className="mt-2 text-sm text-[var(--accent)] hover:underline" onClick={() => setAll(!all)}>
          {all ? "Show fewer" : `Show all ${logs.length}`}
        </button>
      )}
    </section>
  );
}
