import type { Metadata } from "next";
import "./globals.css";
import { currentVersion, syncState } from "@/lib/version";
import { AppHeader } from "@/components/AppHeader";
import { themeScript } from "@/components/ThemeToggle";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Commander Tuner",
  description: "Audit and tune Commander decks against verified Scryfall data.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        {/* Applies a theme you chose before the page draws, so it doesn't flash. */}
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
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
  const sync = syncState();
  const ago = (sec: number) => (sec < 90 ? `${sec}s ago` : sec < 5400 ? `${Math.round(sec / 60)} min ago` : `${Math.round(sec / 3600)} h ago`);
  return (
    <footer className="mx-auto max-w-6xl space-y-1 px-4 pb-6 text-xs text-[var(--muted)]">
      <div>
        Version {v.sha} · {v.subject} · {v.date}
        {sync.checkedAgoSec !== undefined && sync.ok && sync.checkedAgoSec < 180 && <> · auto-update checked {ago(sync.checkedAgoSec)}</>}
      </div>
      {sync.stale && (
        <div className="text-[var(--warn)]">
          ⚠ Version {v.sha} was downloaded, but the app is still running {sync.bootSha}. It restarts itself after updates; if this stays for more
          than two minutes, restart your Mac.
        </div>
      )}
      {sync.ok === false && <div className="text-[var(--warn)]">⚠ Updates are blocked: {sync.message}</div>}
      {sync.ok && sync.checkedAgoSec !== undefined && sync.checkedAgoSec >= 180 && (
        <div className="text-[var(--warn)]">⚠ Auto-update last checked {ago(sync.checkedAgoSec)}; it may have stopped (the app itself keeps working). Restart your Mac to start it again, but only when no simulation is running: a restart stops running games.</div>
      )}
    </footer>
  );
}
