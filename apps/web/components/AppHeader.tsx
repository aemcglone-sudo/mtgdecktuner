"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ThemeToggle } from "./ThemeToggle";

const NAV = [
  { href: "/", label: "My decks", match: (p: string) => p === "/" || p.startsWith("/decks") },
  { href: "/rankings", label: "Rankings", match: (p: string) => p.startsWith("/rankings") },
  { href: "/sims", label: "Simulations", match: (p: string) => p.startsWith("/sims") },
  { href: "/gauntlet", label: "Gauntlet", match: (p: string) => p.startsWith("/gauntlet") },
  { href: "/play", label: "Play", match: (p: string) => p.startsWith("/play") || p.startsWith("/table") },
  { href: "/games", label: "Games", match: (p: string) => p.startsWith("/games") },
];

/** Site header: sections, a running-simulation pill, and New deck (import or build). */
export function AppHeader() {
  const path = usePathname() ?? "/";
  const [running, setRunning] = useState<Array<{ id: number; deck?: string; games: number; of: number }>>([]);
  const [games, setGames] = useState(0);
  const [menu, setMenu] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let alive = true;
    const load = () =>
      fetch("/api/sims/running")
        .then((r) => r.json())
        .then((j: { running?: typeof running }) => alive && setRunning(j.running ?? []))
        .catch(() => {});
    const loadGames = () =>
      fetch("/api/table")
        .then((r) => r.json())
        .then((j: { tables?: unknown[] }) => alive && setGames(j.tables?.length ?? 0))
        .catch(() => {});
    void load();
    void loadGames();
    const t = setInterval(() => {
      void load();
      void loadGames();
    }, 8000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, []);
  useEffect(() => {
    if (!menu) return;
    const close = (e: MouseEvent) => menuRef.current && !menuRef.current.contains(e.target as Node) && setMenu(false);
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [menu]);
  useEffect(() => setMenu(false), [path]);

  const r = running[0];
  return (
    <header className="border-b border-[var(--line)] bg-[var(--panel)]">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-7 gap-y-2 px-4 py-3">
        <Link href="/" className="flex items-center gap-2 font-display text-lg font-bold tracking-tight"><img src="/icon.svg" alt="" width={26} height={26} className="rounded-md" />PodLab</Link>
        <nav aria-label="Main" className="flex flex-wrap gap-x-5 gap-y-1 text-sm">
          {NAV.map((n) => (
            <Link
              key={n.href}
              href={n.href}
              aria-current={n.match(path) ? "page" : undefined}
              className={n.match(path) ? "font-semibold text-[var(--ink)]" : "text-[var(--muted)] hover:text-[var(--ink)]"}
            >
              {n.label}
            </Link>
          ))}
        </nav>
        <div className="ml-auto flex items-center gap-3">
          <ThemeToggle />
          {games > 0 && !path.startsWith("/table") && (
            <Link href="/games" className="inline-flex items-center gap-2 rounded-full border border-[var(--line)] px-3 py-1 text-xs text-[var(--muted)] hover:text-[var(--ink)]">
              <span aria-hidden className="h-2 w-2 animate-pulse rounded-full bg-[var(--ok)]" />
              {games === 1 ? "1 game running" : `${games} games running`}
            </Link>
          )}
          {r && (
            <Link href={`/sims/${r.id}`} className="inline-flex items-center gap-2 rounded-full border border-[var(--line)] px-3 py-1 text-xs text-[var(--muted)] hover:text-[var(--ink)]">
              <span aria-hidden className="h-2 w-2 animate-pulse rounded-full bg-[var(--accent)]" />
              {running.length > 1 ? `${running.length} simulations running` : `Simulating ${r.deck ?? ""} · ${r.games} of ${r.of}`}
            </Link>
          )}
          <div className="relative" ref={menuRef}>
            <button
              type="button"
              aria-expanded={menu}
              aria-haspopup="menu"
              onClick={() => setMenu(!menu)}
              className="rounded-lg bg-[var(--accent)] px-4 py-1.5 text-sm font-semibold text-[var(--on-accent)]"
            >
              New deck
            </button>
            {menu && (
              <div role="menu" className="absolute right-0 z-40 mt-2 w-64 overflow-hidden rounded-lg border border-[var(--line)] bg-[var(--panel)] shadow-xl">
                <Link role="menuitem" href="/import" className="block px-4 py-3 hover:bg-[var(--panel-2)]">
                  <span className="block text-sm font-semibold">Import a list</span>
                  <span className="block text-xs text-[var(--muted)]">Paste a decklist you already have</span>
                </Link>
                <Link role="menuitem" href="/build" className="block border-t border-[var(--line)] px-4 py-3 hover:bg-[var(--panel-2)]">
                  <span className="block text-sm font-semibold">Build from a commander</span>
                  <span className="block text-xs text-[var(--muted)]">The app builds 100 cards with EDHREC and Claude</span>
                </Link>
              </div>
            )}
          </div>
        </div>
      </div>
    </header>
  );
}
