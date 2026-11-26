import type { Metadata } from "next";
import "./globals.css";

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
            <span className="font-semibold tracking-tight">Commander Tuner</span>
            <span className="text-sm text-[var(--muted)]">card data from Scryfall · counts computed in code</span>
          </div>
        </header>
        <main className="mx-auto max-w-6xl px-4 py-6">{children}</main>
      </body>
    </html>
  );
}
