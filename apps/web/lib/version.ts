import { execFileSync } from "node:child_process";

/** The running commit, so you can see when an update has arrived. */
export function currentVersion(): { sha: string; subject: string; date: string } | undefined {
  try {
    const out = execFileSync("git", ["log", "-1", "--format=%h%x09%s%x09%cr"], { encoding: "utf8", timeout: 2000 }).trim();
    const [sha = "", subject = "", date = ""] = out.split("\t");
    return { sha, subject, date };
  } catch {
    return undefined;
  }
}

/** The commit the running server started with (first time this module was asked), to spot a stale server. */
const g = globalThis as unknown as { __ctBootSha?: string };

export interface SyncState {
  /** The commit on disk differs from the one the app started with: an update arrived but the app wasn't restarted. */
  stale: boolean;
  bootSha?: string;
  /** From the auto-update service (scripts/dev-sync.sh), when it runs. */
  checkedAgoSec?: number;
  ok?: boolean;
  message?: string;
}

export function syncState(): SyncState {
  const disk = currentVersion()?.sha;
  g.__ctBootSha ??= disk;
  const out: SyncState = { stale: !!disk && !!g.__ctBootSha && disk !== g.__ctBootSha, bootSha: g.__ctBootSha };
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { readFileSync } = require("node:fs") as typeof import("node:fs");
    const j = JSON.parse(readFileSync("./data/sync-status.json", "utf8")) as { checkedAt: string; ok: boolean; message?: string };
    out.checkedAgoSec = Math.round((Date.now() - new Date(j.checkedAt).getTime()) / 1000);
    out.ok = j.ok;
    out.message = j.message || undefined;
  } catch {
    /* not run by the auto-update service */
  }
  return out;
}
