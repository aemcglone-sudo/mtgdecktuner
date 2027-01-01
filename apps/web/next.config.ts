import type { NextConfig } from "next";

const config: NextConfig = {
  // The Mac's auto-update script builds each update into a spare folder (.next-a / .next-b) while the
  // running app keeps serving the last one, then switches over. `next dev` keeps using .next.
  distDir: process.env.NEXT_DIST_DIR || ".next",
  transpilePackages: ["@commander-tuner/core"],
  serverExternalPackages: ["better-sqlite3"],
  experimental: {
    // Turbopack's on-disk dev cache sends pages newly added since the last start into an endless
    // "HMR hash mismatch" reload loop (Next 16.4). Compiling from scratch each start avoids it.
    turbopackFileSystemCacheForDev: false,
  },
};
export default config;
