"use client";

/** Determinate progress bar with a text label; the number and stage are always shown in text. */
export function ProgressBar({ pct, stage, elapsed }: { pct: number; stage: string; elapsed?: number }) {
  const v = Math.max(0, Math.min(100, Math.round(pct)));
  return (
    <div className="w-full">
      <div className="mb-1 flex items-baseline justify-between gap-3 text-sm">
        <span className="truncate">{stage}</span>
        <span className="tabular-nums text-[var(--muted)] shrink-0">
          {v}%{elapsed !== undefined && ` · ${elapsed}s`}
        </span>
      </div>
      <div
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={v}
        aria-label={stage}
        className="h-2 w-full overflow-hidden rounded-full bg-[var(--line)]"
      >
        <div className="h-full rounded-full bg-[var(--accent)] transition-[width] duration-300 ease-out" style={{ width: `${v}%` }} />
      </div>
    </div>
  );
}
