"use client";

import { useEffect, useState } from "react";
import { fetchJson } from "./fetchJson";

/** Names of your saved decks, for the "already used" check as you type. */
export function useDeckNames(exceptId?: number): string[] {
  const [names, setNames] = useState<string[]>([]);
  useEffect(() => {
    fetchJson<{ decks: Array<{ id: number; name: string }> }>("/api/decks")
      .then((j) => setNames(j.decks.filter((d) => d.id !== exceptId).map((d) => d.name)))
      .catch(() => {});
  }, [exceptId]);
  return names;
}

export function deckNameProblem(name: string, taken: string[]): string | null {
  const n = name.trim();
  if (!n) return "Give the deck a name.";
  if (n.length > 80) return "Keep the name under 80 characters.";
  if (taken.some((t) => t.trim().toLowerCase() === n.toLowerCase())) return `You already have a deck called “${n}”.`;
  return null;
}

/** Required deck name with a live check that it isn't already used. */
export function DeckNameInput({
  value,
  onChange,
  taken,
  suggestion,
  showEmptyError = false,
}: {
  value: string;
  onChange: (v: string) => void;
  taken: string[];
  /** Example shown as the placeholder, e.g. "Hei Bai – Shrines". */
  suggestion?: string;
  /** Show "Give the deck a name" before the user has typed anything (e.g. after they tried to save). */
  showEmptyError?: boolean;
}) {
  const problem = deckNameProblem(value, taken);
  const show = problem && (value.trim() || showEmptyError);
  return (
    <div className="space-y-1">
      <label className="text-sm font-medium" htmlFor="deck-name">Deck name</label>
      <input
        id="deck-name"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        maxLength={80}
        placeholder={suggestion ? `e.g. ${suggestion}` : "e.g. Hei Bai – Shrines"}
        className="w-full rounded-md border bg-[var(--panel)] px-3 py-2 text-sm outline-none focus:border-[var(--accent)]"
        style={{ borderColor: show ? "var(--bad)" : "var(--line)" }}
        aria-invalid={!!show}
      />
      <p className="text-xs" style={{ color: show ? "var(--bad)" : "var(--muted)" }}>
        {show ? problem : "Pick something you'll recognize later, like the commander plus its plan or version."}
      </p>
    </div>
  );
}
