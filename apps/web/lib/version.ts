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
