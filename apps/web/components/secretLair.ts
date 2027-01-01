"use client";

import { useEffect, useState } from "react";

/** The "Secret Lair art" option: off unless you turn it on. Shared by every page through localStorage. */
const KEY = "ct-secret-lair";
const EVENT = "ct-secret-lair";

export function useSecretLairPref(): [boolean, (on: boolean) => void] {
  const [on, setOn] = useState(false);
  useEffect(() => {
    const read = () => {
      try {
        setOn(localStorage.getItem(KEY) === "on");
      } catch {
        /* default off */
      }
    };
    read();
    window.addEventListener(EVENT, read);
    window.addEventListener("storage", read);
    return () => {
      window.removeEventListener(EVENT, read);
      window.removeEventListener("storage", read);
    };
  }, []);
  return [
    on,
    (v: boolean) => {
      try {
        localStorage.setItem(KEY, v ? "on" : "off");
      } catch {
        /* this tab only */
      }
      setOn(v);
      window.dispatchEvent(new Event(EVENT));
    },
  ];
}

const known = new Map<string, string[] | null>(); // this tab's answers, misses included

/** Secret Lair pictures for these names while the option is on (empty while off, or for cards without one). */
export function useSecretLairArt(names: string[], on: boolean): Map<string, string[]> {
  const [art, setArt] = useState<Map<string, string[]>>(new Map());
  const key = on ? [...new Set(names)].sort().join("\n") : "";
  useEffect(() => {
    if (!key) {
      setArt(new Map());
      return;
    }
    const all = key.split("\n");
    const show = () => setArt(new Map(all.flatMap((n) => (known.get(n) ? [[n, known.get(n)!] as [string, string[]]] : []))));
    const todo = all.filter((n) => !known.has(n));
    show();
    if (!todo.length) return;
    let live = true;
    fetch("/api/cards/secret-lair", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ names: todo }) })
      .then((r) => r.json())
      .then((j: { images?: Record<string, string[]> }) => {
        for (const n of todo) known.set(n, j.images?.[n] ?? null);
        if (live) show();
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [key]);
  return art;
}
