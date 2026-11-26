import type { NextConfig } from "next";

const config: NextConfig = {
  transpilePackages: ["@commander-tuner/core"],
  serverExternalPackages: ["better-sqlite3"],
};
export default config;
