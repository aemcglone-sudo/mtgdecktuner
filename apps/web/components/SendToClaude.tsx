"use client";

import { useState } from "react";

/**
 * "Send to Claude": puts a game's log in your private log repository (CLAUDE_LOG_REPO) so a Claude Code session can read it.
 * Asks for an optional note on what to look at.
 */
export function SendToClaude({ name, table, className = "" }: { name?: string; table?: number; className?: string }) {
  const [state, setState] = useState<{ busy?: boolean; ok?: boolean; msg?: string }>({});
  const send = async () => {
    const note = window.prompt("Send this game's log to Claude. What should Claude look at? (optional)", "");
    if (note === null) return;
    setState({ busy: true });
    try {
      const r = await fetch("/api/game-logs/send", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name, table, note: note || undefined }) });
      const j = (await r.json()) as { ok: boolean; file?: string; message?: string };
      setState(j.ok ? { ok: true, msg: `Sent. Tell Claude: "read ${j.file}".` } : { ok: false, msg: j.message ?? "Couldn't send it." });
    } catch {
      setState({ ok: false, msg: "Couldn't reach the app." });
    }
  };
  return (
    <span className={`inline-flex flex-col ${className}`}>
      <button onClick={send} disabled={state.busy} className="text-left text-[var(--accent)] hover:underline disabled:opacity-50">
        {state.busy ? "Sending…" : "Send to Claude"}
      </button>
      {state.msg && (
        <span className={`max-w-md text-xs ${state.ok ? "text-emerald-400" : "text-amber-300"}`}>
          {state.msg}
          {state.ok && (
            <button className="ml-1 underline" onClick={() => navigator.clipboard?.writeText(state.msg!.match(/"(.+)"/)?.[1] ?? "")}>
              copy
            </button>
          )}
        </span>
      )}
    </span>
  );
}
