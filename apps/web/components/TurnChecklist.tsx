"use client";

/** One line of the turn checklist. */
export interface CheckItem {
  key: string;
  label: string;
  detail?: string;
  /** done: ticked; todo: still to do; now: do it now (Forge is asking); skip: nothing to do; warn: worth a look. */
  status: "done" | "todo" | "now" | "skip" | "warn";
}

const MARK: Record<CheckItem["status"], { icon: string; color: string; label: string }> = {
  done: { icon: "✓", color: "var(--ok)", label: "Done" },
  todo: { icon: "○", color: "var(--muted)", label: "To do" },
  now: { icon: "●", color: "var(--coach)", label: "Now" },
  skip: { icon: "–", color: "var(--muted)", label: "Nothing to do" },
  warn: { icon: "!", color: "var(--warn)", label: "Check" },
};

/** Your turn at a glance: land drop, the plays, attack, unused mana. Each line ticks itself off as you play. */
export function TurnChecklist({ items, title }: { items: CheckItem[]; title: string }) {
  const done = items.filter((i) => i.status === "done" || i.status === "skip").length;
  return (
    <div className="mb-2 rounded-md border border-[var(--coach)]/40 bg-[var(--panel)] px-2.5 py-1.5" aria-label="Turn checklist">
      <div className="mb-0.5 flex items-baseline justify-between text-[11px] font-semibold uppercase tracking-wide text-[var(--muted)]">
        <span>{title}</span>
        <span className="tabular-nums">{done}/{items.length}</span>
      </div>
      <ul className="space-y-0.5 text-sm">
        {items.map((i) => {
          const m = MARK[i.status];
          return (
            <li key={i.key} className="flex items-baseline gap-2">
              <span aria-label={m.label} title={m.label} className="w-4 shrink-0 text-center font-bold" style={{ color: m.color }}>{m.icon}</span>
              <span className="min-w-0">
                <span className={i.status === "done" || i.status === "skip" ? "text-[var(--muted)]" : i.status === "now" ? "font-semibold" : "font-medium"} style={i.status === "done" ? { textDecoration: "line-through", textDecorationColor: "var(--muted)" } : undefined}>
                  {i.label}
                </span>
                {i.detail && <span className="text-xs text-[var(--muted)]"> · {i.detail}</span>}
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
