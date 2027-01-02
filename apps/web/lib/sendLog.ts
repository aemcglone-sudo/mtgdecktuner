import { explainLeave } from "./leaveCause";
import { execFile } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { promisify } from "node:util";
import { LOG_NAME, logDir } from "./tableLog";

const run = promisify(execFile);

/**
 * "Send to Claude": copies a game's log into a private GitHub repository that a Claude Code session can read,
 * so a game can be looked into without downloading and pasting it. The repository is set in .env.local as
 * CLAUDE_LOG_REPO (its git URL); pushing uses this computer's own git sign-in. It refuses the app's own
 * repository, which is public: game logs don't belong there.
 */

/** A log over this size is sent as its readable summary only. */
const FULL_MAX = 8 * 1024 * 1024;
/** The summary's size limit; a longer one keeps its newest lines. */
const SUMMARY_MAX = 400 * 1024;

export type SendResult = { ok: true; file: string; repo: string } | { ok: false; setup?: boolean; message: string };

const normal = (u: string) => u.trim().replace(/\.git$/, "").replace(/^git@github\.com:/, "https://github.com/").replace(/\/+$/, "").toLowerCase();

/** The readable part of a log: Forge's game lines, robot plans and focus, warnings and errors. */
export function summarize(jsonl: string): string {
  const out: string[] = [];
  let lastTurn: unknown;
  // Every game line so far, so a "put into Graveyard from Battlefield" line can get its cause.
  const game: string[] = [];
  for (const line of jsonl.split("\n")) {
    if (!line) continue;
    let e: Record<string, unknown>;
    try {
      e = JSON.parse(line);
    } catch {
      continue;
    }
    const t = `${Math.round(Number(e.t) / 1000)}s`;
    switch (e.ev) {
      case "start":
        out.push(`START ${JSON.stringify({ ...e, robotPlans: undefined })}`);
        if (e.robotPlans) out.push(`ROBOT PLANS\n${String(e.robotPlans)}`);
        break;
      case "phase":
        // One line per turn; steps where nothing happened would only be noise.
        if (e.turn && e.turn !== lastTurn) {
          lastTurn = e.turn;
          out.push(`${t} ===== TURN ${e.turn} (player ${e.active}) =====`);
        }
        break;
      case "field":
        for (const p of (e.players as Array<{ name?: string; p: number; cards: string[] }>) ?? []) out.push(`${t} FIELD ${p.name ?? `player ${p.p}`}: ${p.cards.join(", ") || "-"}`);
        break;
      case "game": {
        const text = String(e.text);
        const at = game.length;
        game.push(...text.split("\n"));
        out.push(`${t} ${!text.includes("\n") && / from Battlefield\.?$/.test(text) ? explainLeave(game, at) : text}`);
        break;
      }
      case "life":
        out.push(`${t} LIFE ${e.name} ${e.life}${e.poison ? ` poison ${e.poison}` : ""}${e.lost ? " LOST" : ""}`);
        break;
      case "you":
        if (e.what === "ok" || e.what === "stops") break;
        out.push(`${t} YOU ${e.what}${e.delivered === false ? " (not delivered)" : ""}`);
        break;
      case "stall":
        out.push(`${t} STALL ${e.who} silent ${e.seconds}s; Forge threads:\n${((e.stacks as string[]) ?? []).join("\n")}`);
        break;
      case "no-reply":
      case "warning":
      case "error":
      case "forge-error":
      case "page-error":
      case "page-freeze":
      case "finished":
      case "end":
      case "log-full":
        out.push(`${t} ${String(e.ev).toUpperCase()} ${JSON.stringify({ ...e, t: undefined, at: undefined, ev: undefined })}`);
        break;
    }
  }
  let text = out.join("\n") + "\n";
  if (text.length > SUMMARY_MAX) text = "(older lines cut)\n" + text.slice(text.length - SUMMARY_MAX);
  return text;
}

export async function sendLog(name: string, note?: string): Promise<SendResult> {
  if (!LOG_NAME.test(name)) return { ok: false, message: "No such log." };
  const src = join(logDir(), name);
  if (!existsSync(src)) return { ok: false, message: "That log is gone (only the newest 100 are kept)." };
  const repo = process.env.CLAUDE_LOG_REPO?.trim();
  if (!repo)
    return { ok: false, setup: true, message: "Set CLAUDE_LOG_REPO in apps/web/.env.local to the git URL of a private GitHub repository for game logs, then restart the app." };
  if (!/^(https:\/\/github\.com\/|git@github\.com:)[\w.-]+\/[\w.-]+?(\.git)?\/?$/.test(repo)) return { ok: false, setup: true, message: "CLAUDE_LOG_REPO must be a github.com repository URL." };
  const appRemote = await run("git", ["remote", "get-url", "origin"], { cwd: process.cwd() }).then((r) => r.stdout, () => "");
  if (appRemote && normal(appRemote) === normal(repo))
    return { ok: false, setup: true, message: "CLAUDE_LOG_REPO points at the app's own repository, which is public. Use a separate private repository for game logs." };

  const env = { ...process.env, GIT_TERMINAL_PROMPT: "0" };
  const git = (args: string[], cwd: string) => run("git", args, { cwd, env, timeout: 60_000 });
  const clone = join(dirname(resolve(process.env.DB_PATH ?? "./data/commander-tuner.db")), "claude-log-repo");
  try {
    if (!existsSync(join(clone, ".git"))) {
      mkdirSync(dirname(clone), { recursive: true });
      await git(["clone", "--depth", "1", repo, clone], dirname(clone)).catch(async (e) => {
        // A brand-new empty repository can't be cloned on some git versions: start one and point it there.
        if (!/empty repository/i.test(String(e?.stderr ?? e))) throw e;
      });
      if (!existsSync(join(clone, ".git"))) {
        mkdirSync(clone, { recursive: true });
        await git(["init", "-q", "-b", "main"], clone);
        await git(["remote", "add", "origin", repo], clone);
      }
    } else {
      await git(["pull", "-q", "--rebase", "origin", "main"], clone).catch(() => {});
    }
    const base = name.replace(/\.jsonl$/, "");
    const dir = join(clone, "logs");
    mkdirSync(dir, { recursive: true });
    const raw = readFileSync(src, "utf8");
    writeFileSync(join(dir, `${base}.txt`), (note ? `NOTE FROM PLAYER: ${note.slice(0, 2000)}\n\n` : "") + summarize(raw));
    const files = [`logs/${base}.txt`];
    if (raw.length <= FULL_MAX) {
      copyFileSync(src, join(dir, name));
      files.push(`logs/${name}`);
    }
    await git(["add", ...files], clone);
    await git(["-c", "user.name=PodLab", "-c", "user.email=podlab@localhost", "commit", "-q", "-m", `Game log ${base}`, "--allow-empty"], clone);
    await git(["push", "-q", "origin", "HEAD:main"], clone);
    return { ok: true, file: `logs/${base}.txt`, repo: repo.replace(/\.git$/, "") };
  } catch (e) {
    const msg = String((e as { stderr?: string })?.stderr || (e as Error)?.message || e).trim().split("\n").slice(-3).join(" ");
    const auth = /authentication|permission|403|could not read username|denied/i.test(msg);
    return {
      ok: false,
      message: auth
        ? `GitHub refused the push: this computer's git isn't signed in for that repository. In Terminal, run "gh auth login" then "gh auth setup-git" (or sign in however you push to GitHub), then try again. (${msg.slice(0, 200)})`
        : `Couldn't send the log: ${msg.slice(0, 300)}`,
    };
  }
}
