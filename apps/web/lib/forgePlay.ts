import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir, platform } from "node:os";
import { join } from "node:path";
import { toForgeDck } from "@commander-tuner/core";
import { getDb } from "./db";
import { getDeck } from "./decks";
import { analyze } from "./analyze";
import { forgeStatus } from "./forge";

/** Prefix on deck files the app writes, so they are easy to find in Forge and safe to replace. */
const PREFIX = "CT - ";

/**
 * Forge's user deck folder, as Forge itself works it out: FORGE_DECKS_DIR if set, then
 * decksDir/userDir in <Forge folder>/forge.profile.properties, then the per-OS default
 * (macOS: ~/Library/Application Support/Forge/decks).
 */
export function forgeDecksDir(): string {
  if (process.env.FORGE_DECKS_DIR) return process.env.FORGE_DECKS_DIR;
  const dir = process.env.FORGE_DIR;
  if (dir) {
    const props = join(dir, "forge.profile.properties");
    if (existsSync(props)) {
      const text = readFileSync(props, "utf8");
      const get = (k: string) => new RegExp(`^\\s*${k}\\s*=\\s*(.+?)\\s*$`, "m").exec(text)?.[1]?.replace(/\\\\/g, "\\");
      const decks = get("decksDir");
      if (decks) return decks;
      const user = get("userDir");
      if (user) return join(user, "decks");
    }
  }
  const home = homedir();
  if (platform() === "darwin") return join(home, "Library", "Application Support", "Forge", "decks");
  if (platform() === "win32") return join(process.env.APPDATA || join(home, ".forge"), "Forge", "decks");
  return join(home, ".forge", "decks");
}

const fileSafe = (s: string) => s.replace(/[\\/:*?"<>|\r\n]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 80);

export interface ExportResult {
  dir: string;
  written: Array<{ deckId: number; name: string; file: string }>;
  problems: string[];
}

/** Write decks as Forge Commander decks ("CT - <name>.dck"), replacing earlier copies of the same deck. */
export async function exportDecksToForge(deckIds: number[]): Promise<ExportResult> {
  const dir = join(forgeDecksDir(), "commander");
  mkdirSync(dir, { recursive: true });
  const written: ExportResult["written"] = [];
  const problems: string[] = [];
  for (const id of deckIds) {
    const d = getDeck(getDb(), id);
    if (!d) {
      problems.push(`Deck ${id} no longer exists.`);
      continue;
    }
    const a = await analyze(d.text, d.settings);
    const unverified = a.entries.filter((e) => !e.card).map((e) => e.inputName);
    if (unverified.length) problems.push(`${d.name}: ${unverified.length} unverified card(s) left out (${unverified.slice(0, 3).join(", ")}). Fix them on the deck page.`);
    const name = `${PREFIX}${fileSafe(d.name)}`;
    const file = `${name}.dck`;
    // A renamed deck would otherwise leave its old file behind: remove files carrying this deck's id.
    for (const f of readdirSync(dir)) {
      if (f.startsWith(PREFIX) && f !== file && readFileSync(join(dir, f), "utf8").includes(`\nComment=commander-tuner deck ${id}\n`)) unlinkSync(join(dir, f));
    }
    const text = toForgeDck(name, a.entries.filter((e) => e.card)).replace("[metadata]\n", `[metadata]\nComment=commander-tuner deck ${id}\n`);
    writeFileSync(join(dir, file), text);
    written.push({ deckId: id, name, file });
  }
  return { dir, written, problems };
}

/** Open Forge's desktop app (its normal window, for playing yourself). */
export function launchForge(): { ok: boolean; message: string } {
  const st = forgeStatus();
  if (!st.ready || !st.jar) return { ok: false, message: st.problem ?? "Forge is not set up (FORGE_DIR)." };
  try {
    const java = process.env.FORGE_JAVA || "java";
    const child = spawn(java, ["-Xmx4096m", "-Dio.netty.tryReflectionSetAccessible=true", "-Dfile.encoding=UTF-8", "-jar", join(st.dir!, st.jar)], {
      cwd: st.dir,
      detached: true,
      stdio: "ignore",
    });
    child.on("error", () => {});
    child.unref();
    return { ok: true, message: "Forge is starting; its window appears in 10–30 seconds." };
  } catch (err) {
    return { ok: false, message: `Couldn't start Forge: ${(err as Error).message}` };
  }
}
