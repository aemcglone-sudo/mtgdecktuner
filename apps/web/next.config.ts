import type { NextConfig } from "next";

const config: NextConfig = {
  transpilePackages: ["@commander-tuner/core"],
  serverExternalPackages: ["better-sqlite3"],
  experimental: {
    // Turbopack's on-disk dev cache sends pages newly added since the last start into an endless
    // "HMR hash mismatch" reload loop (Next 16.4). Compiling from scratch each start avoids it.
    turbopackFileSystemCacheForDev: false,
  },
};
export default config;
