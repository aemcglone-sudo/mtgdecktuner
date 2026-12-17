"use client";

import { useEffect, useId, useRef, useState } from "react";

/**
 * Text input with Scryfall name suggestions in our own dropdown (the browser's datalist is
 * unreliable, in Safari especially, when suggestions arrive after typing). Arrow keys move, Enter
 * or a click picks, Escape closes. Shows "Looking up…" while waiting and "No card by that name" when
 * nothing matches.
 */
export function CardNameInput({ value, onChange, placeholder, autoFocus }: { value: string; onChange: (v: string) => void; placeholder?: string; autoFocus?: boolean }) {
  const listId = useId();
  const [names, setNames] = useState<string[]>([]);
  const [state, setState] = useState<"idle" | "loading" | "done" | "error">("idle");
  const [error, setError] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const picked = useRef<string | null>(null);

  useEffect(() => {
    const q = value.trim();
    if (q.length < 2 || picked.current === value) {
      setNames([]);
      setState("idle");
      return;
    }
    const ctl = new AbortController();
    setState("loading");
    const t = setTimeout(() => {
      fetch(`/api/cards/autocomplete?q=${encodeURIComponent(q)}`, { signal: ctl.signal })
        .then((r) => r.json())
        .then((j: { names: string[]; error?: string }) => {
          if (j.error) {
            setNames([]);
            setError(j.error);
            setState("error");
            return;
          }
          setNames(j.names ?? []);
          setActive(-1);
          setState("done");
        })
        .catch((e: Error) => {
          if (e.name === "AbortError") return;
          setError("Couldn't reach the app's server. Is it still running?");
          setState("error");
        });
    }, 200);
    return () => {
      clearTimeout(t);
      ctl.abort();
    };
  }, [value]);

  const pick = (n: string) => {
    picked.current = n;
    onChange(n);
    setOpen(false);
  };
  const shown = names.filter((n) => n !== value).slice(0, 12);
  const showList = open && value.trim().length >= 2 && picked.current !== value && (state === "loading" || state === "error" || state === "done");

  return (
    <div className="relative w-full">
      <input
        value={value}
        autoFocus={autoFocus}
        onChange={(e) => {
          picked.current = null;
          onChange(e.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        onKeyDown={(e) => {
          if (!showList || !shown.length) return;
          if (e.key === "ArrowDown") {
            e.preventDefault();
            setActive((a) => (a + 1) % shown.length);
          } else if (e.key === "ArrowUp") {
            e.preventDefault();
            setActive((a) => (a <= 0 ? shown.length - 1 : a - 1));
          } else if (e.key === "Enter" && active >= 0) {
            e.preventDefault();
            pick(shown[active]!);
          } else if (e.key === "Escape") setOpen(false);
        }}
        placeholder={placeholder}
        spellCheck={false}
        autoComplete="off"
        role="combobox"
        aria-expanded={showList}
        aria-controls={listId}
        aria-autocomplete="list"
        className="w-full rounded-md border border-[var(--line)] bg-[var(--panel)] px-3 py-2 text-sm outline-none focus:border-[var(--accent)]"
      />
      {showList && (
        <ul id={listId} role="listbox" className="absolute left-0 right-0 z-30 mt-1 max-h-72 overflow-auto rounded-md border border-[var(--line)] bg-[var(--panel)] py-1 text-sm shadow-lg">
          {shown.map((n, i) => (
            <li
              key={n}
              role="option"
              aria-selected={i === active}
              onMouseDown={(e) => {
                e.preventDefault();
                pick(n);
              }}
              onMouseEnter={() => setActive(i)}
              className={`cursor-pointer px-3 py-1.5 ${i === active ? "bg-[var(--accent-soft)]" : ""}`}
            >
              {n}
            </li>
          ))}
          {state === "loading" && !shown.length && <li className="px-3 py-1.5 text-[var(--muted)]">Looking up…</li>}
          {state === "done" && !shown.length && <li className="px-3 py-1.5 text-[var(--muted)]">No card by that name. Check the spelling.</li>}
          {state === "error" && <li className="px-3 py-1.5 text-[var(--warn)]">{error} You can still type the full name and continue.</li>}
        </ul>
      )}
    </div>
  );
}
