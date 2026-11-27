"use client";

import { useState } from "react";
import type { ForgeStatus } from "@/lib/forge";
import { fetchJson } from "./fetchJson";

const SOURCE = { chosen: "chosen by you", env: "from FORGE_DIR in .env.local", found: "newest found on this computer" } as const;

/** Which Forge install the app uses (for simulations and Play), with a way to switch. */
export function ForgePicker({ status, onChange }: { status: ForgeStatus | null; onChange: (s: ForgeStatus) => void }) {
  const [open, setOpen] = useState(false);
  const [custom, setCustom] = useState("");
  const [error, setError] = useState<string | null>(null);
  if (!status) return null;
  const choose = async (dir: string | null) => {
    setError(null);
    try {
      const s = await fetchJson<ForgeStatus>("/api/forge/status", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ dir }) });
      onChange(s);
      setOpen(false);
      setCustom("");
    } catch (e) {
      setError((e as Error).message);
    }
  };
  return (
    <div className="space-y-1 text-xs">
      <div className="flex flex-wrap items-center gap-x-2">
        <span className="text-[var(--muted)]">Forge:</span>
        {status.ready ? (
          <span>
            <b>{status.version}</b> <code className="text-[var(--muted)]">{status.dir}</code>
            {status.source && <span className="text-[var(--muted)]"> · {SOURCE[status.source]}</span>}
          </span>
        ) : (
          <span className="text-[var(--warn)]">{status.problem}</span>
        )}
        <button onClick={() => setOpen(!open)} className="text-[var(--accent)] hover:underline">{open ? "close" : "change"}</button>
      </div>
      {status.newer && (
        <p className="text-[var(--warn)]">
          A newer Forge ({status.newer.version}) is in <code>{status.newer.dir}</code>.{" "}
          <button onClick={() => void choose(status.newer!.dir)} className="underline">Use it</button>
        </p>
      )}
      {open && (
        <div className="space-y-1 rounded bg-[var(--bg)] p-2">
          {(status.installs ?? []).map((i) => (
            <label key={i.dir} className="flex items-center gap-2">
              <input type="radio" checked={i.dir === status.dir} onChange={() => void choose(i.dir)} />
              <span><b>{i.version}</b> <code>{i.dir}</code>{i.modern ? "" : " (no modern interface)"}</span>
            </label>
          ))}
          {!status.installs?.length && <p className="text-[var(--muted)]">No Forge folders found in Applications, your home folder or Downloads.</p>}
          <div className="flex gap-2 pt-1">
            <input value={custom} onChange={(e) => setCustom(e.target.value)} placeholder="Or paste a Forge folder path" className="w-80 max-w-full rounded border border-[var(--line)] bg-[var(--panel)] px-2 py-0.5" />
            <button disabled={!custom.trim()} onClick={() => void choose(custom.trim())} className="text-[var(--accent)] hover:underline disabled:opacity-50">Use</button>
          </div>
          {status.source === "chosen" && (
            <button onClick={() => void choose(null)} className="text-[var(--muted)] hover:underline">Go back to automatic (newest found)</button>
          )}
          {error && <p className="text-[var(--bad)]">{error}</p>}
        </div>
      )}
    </div>
  );
}
