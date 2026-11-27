import type { Metadata } from "next";
import "./globals.css";
import { currentVersion } from "@/lib/version";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Commander Tuner",
  description: "Audit and tune Commander decks against verified Scryfall data.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen antialiased">
        <header className="border-b border-[var(--line)] bg-[var(--panel)]">
          <div className="mx-auto max-w-6xl px-4 py-3 flex items-baseline gap-3">
            <a href="/" className="font-semibold tracking-tight">Commander Tuner</a>
            <nav className="flex gap-4 text-sm">
              <a href="/" className="hover:underline">My decks</a>
              <a href="/import" className="hover:underline">Import</a>
              <a href="/build" className="hover:underline">Build</a>
              <a href="/gauntlet" className="hover:underline">Gauntlet</a>
              <a href="/sims" className="hover:underline">Simulations</a>
              <a href="/play" className="hover:underline">Play</a>
            </nav>
            <span className="ml-auto hidden text-sm text-[var(--muted)] sm:inline">card data from Scryfall · counts computed in code</span>
          </div>
        </header>
        <main className="mx-auto max-w-6xl px-4 py-6">{children}</main>
        <Footer />
      </body>
    </html>
  );
}

function Footer() {
  const v = currentVersion();
  if (!v) return null;
  return (
    <footer className="mx-auto max-w-6xl px-4 pb-6 text-xs text-[var(--muted)]">
      Version {v.sha} · {v.subject} · {v.date}
    </footer>
  );
}
