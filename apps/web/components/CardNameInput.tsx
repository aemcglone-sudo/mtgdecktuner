"use client";

import { useEffect, useId, useState } from "react";

/** Text input with Scryfall name suggestions (debounced). */
export function CardNameInput({ value, onChange, placeholder, autoFocus }: { value: string; onChange: (v: string) => void; placeholder?: string; autoFocus?: boolean }) {
  const listId = useId();
  const [names, setNames] = useState<string[]>([]);
  useEffect(() => {
    const q = value.trim();
    if (q.length < 2) {
      setNames([]);
      return;
    }
    const ctl = new AbortController();
    const t = setTimeout(() => {
      fetch(`/api/cards/autocomplete?q=${encodeURIComponent(q)}`, { signal: ctl.signal })
        .then((r) => r.json())
        .then((j: { names: string[] }) => setNames(j.names))
        .catch(() => {});
    }, 250);
    return () => {
      clearTimeout(t);
      ctl.abort();
    };
  }, [value]);
  return (
    <>
      <input
        list={listId}
        value={value}
        autoFocus={autoFocus}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        spellCheck={false}
        autoComplete="off"
        className="w-full rounded-md border border-[var(--line)] bg-[var(--panel)] px-3 py-2 text-sm outline-none focus:border-[var(--accent)]"
      />
      <datalist id={listId}>
        {names.filter((n) => n !== value).map((n) => (
          <option key={n} value={n} />
        ))}
      </datalist>
    </>
  );
}
