import type { Metadata } from "next";
import "./globals.css";
import { currentVersion } from "@/lib/version";
import { AppHeader } from "@/components/AppHeader";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Commander Tuner",
  description: "Audit and tune Commander decks against verified Scryfall data.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="" />
        {/* eslint-disable-next-line @next/next/no-page-custom-font */}
        <link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=Space+Grotesk:wght@500;600;700&display=swap" rel="stylesheet" />
      </head>
      <body className="min-h-screen antialiased">
        <AppHeader />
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
