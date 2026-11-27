import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type ForgeGameResult, parseForgeOutput, toForgeDck } from "@commander-tuner/core";
import { getDb } from "./db";
import { getDeck } from "./decks";
import { analyze } from "./analyze";

/**
 * Runs Forge (card-forge/forge, open source) in its "sim" mode for AI-vs-AI Commander games.
 * Configure FORGE_DIR (the folder you unpacked Forge into). Optional: FORGE_JAVA (java binary),
 * FORGE_MEMORY (e.g. 3g). For development, FORGE_CLASSPATH + FORGE_DIR (its forge-gui folder) runs a
 * source build instead of the release jar.
 */

export interface ForgeStatus {
  ready: boolean;
  dir?: string;
  jar?: string;
  problem?: string;
}

export function forgeStatus(): ForgeStatus {
  const dir = process.env.FORGE_DIR;
  if (!dir) return { ready: false, problem: "FORGE_DIR is not set. Add the folder where Forge is installed to apps/web/.env.local." };
  if (!existsSync(dir)) return { ready: false, dir, problem: `FORGE_DIR does not exist: ${dir}` };
  if (process.env.FORGE_CLASSPATH) return { ready: true, dir };
  // Release archives ship forge-gui-desktop-<version>-jar-with-dependencies.jar; accept close variants.
  const jars = readdirSync(dir).filter((f) => /^forge.*\.jar$/i.test(f));
  const jar = jars.find((f) => /desktop.*with-dependencies/i.test(f)) ?? jars.find((f) => /with-dependencies/i.test(f)) ?? jars.find((f) => /desktop/i.test(f));
  if (!jar) return { ready: false, dir, problem: `No Forge desktop .jar found in ${dir}. Point FORGE_DIR at the unpacked Forge folder (the one containing forge.sh and res).` };
  if (!existsSync(join(dir, "res"))) return { ready: false, dir, jar, problem: `Forge's res folder is missing in ${dir}.` };
  return { ready: true, dir, jar };
}

export interface SimRequest {
  /** The deck being evaluated plus up to three opponents (deck ids), in seat order. */
  deckIds: number[];
  games: number;
  /** Seconds before Forge calls a game a draw. */
  clock: number;
}

export interface SimSeat {
  deckId: number;
  name: string;
  /** Deck version (its last update time) the run used. */
  deckUpdatedAt: string;
}

export interface SimRecord {
  id: number;
  deckId: number;
  status: "running" | "done" | "failed" | "cancelled";
  request: SimRequest;
  seats: SimSeat[];
  games: ForgeGameResult[];
  wins: number[];
  draws: number;
  timeouts: number;
  errors: string[];
  startedAt: string;
  finishedAt?: string;
}

const g = globalThis as unknown as { __ctSims?: Map<number, ChildProcess> };
const running = (g.__ctSims ??= new Map());

type Row = { id: number; deck_id: number; json: string };
const save = (r: SimRecord) => getDb().prepare("UPDATE sims SET json = ? WHERE id = ?").run(JSON.stringify(r), r.id);
const load = (id: number): SimRecord | undefined => {
  const row = getDb().prepare("SELECT * FROM sims WHERE id = ?").get(id) as Row | undefined;
  return row ? ({ ...(JSON.parse(row.json) as SimRecord), id: row.id }) : undefined;
};

export function listSims(deckId: number): SimRecord[] {
  const sims = (getDb().prepare("SELECT * FROM sims WHERE deck_id = ? ORDER BY id DESC LIMIT 20").all(deckId) as Row[]).map((r) => ({
    ...(JSON.parse(r.json) as SimRecord),
    id: r.id,
  }));
  // A run whose process is gone (the app restarted mid-run) can no longer finish.
  for (const s of sims) {
    if (s.status === "running" && !running.has(s.id)) {
      s.status = "failed";
      s.errors = [...s.errors, "Interrupted: the app restarted while this run was in progress."];
      s.finishedAt = new Date().toISOString();
      save(s);
    }
  }
  return sims;
}

/**
 * Start a simulation in the background and return its record immediately. Progress is saved after
 * every game, so the page can poll it (and the run survives closing the page).
 */
export async function startSim(req: SimRequest): Promise<SimRecord> {
  const st = forgeStatus();
  if (!st.ready) throw new Error(st.problem);
  if (req.deckIds.length < 2 || req.deckIds.length > 4) throw new Error("Choose one to three opponents.");
  const db = getDb();
  const decks = req.deckIds.map((id) => getDeck(db, id));
  if (decks.some((d) => !d)) throw new Error("A chosen deck no longer exists.");

  // Write each deck as a Forge .dck file, using the app's verified card names.
  const dir = mkdtempSync(join(tmpdir(), "ct-forge-"));
  const files: string[] = [];
  const seats: SimSeat[] = [];
  for (const [i, d] of decks.entries()) {
    const a = await analyze(d!.text, d!.settings);
    const unverified = a.entries.filter((e) => !e.card).map((e) => e.inputName);
    if (unverified.length) throw new Error(`${d!.name} has unverified cards (${unverified.slice(0, 3).join(", ")}); fix them before simulating.`);
    const label = `${i + 1}-${d!.name}`.replace(/[^\w\- ]+/g, "").slice(0, 40);
    const file = `seat${i + 1}.dck`;
    writeFileSync(join(dir, file), toForgeDck(label, a.entries));
    files.push(file);
    seats.push({ deckId: d!.id, name: d!.name, deckUpdatedAt: d!.updatedAt });
  }

  const record: SimRecord = {
    id: 0,
    deckId: req.deckIds[0]!,
    status: "running",
    request: req,
    seats,
    games: [],
    wins: seats.map(() => 0),
    draws: 0,
    timeouts: 0,
    errors: [],
    startedAt: new Date().toISOString(),
  };
  const info = db.prepare("INSERT INTO sims (deck_id, json, created_at) VALUES (?, ?, ?)").run(record.deckId, JSON.stringify(record), record.startedAt);
  record.id = Number(info.lastInsertRowid);
  save(record);

  const java = process.env.FORGE_JAVA || "java";
  const mem = process.env.FORGE_MEMORY || "3g";
  const simArgs = ["sim", "-D", dir, "-d", ...files, "-f", "Commander", "-n", String(req.games), "-c", String(req.clock)];
  const args = process.env.FORGE_CLASSPATH
    ? [`-Xmx${mem}`, "-Djava.awt.headless=true", "-cp", process.env.FORGE_CLASSPATH, "forge.view.Main", ...simArgs]
    : [`-Xmx${mem}`, "-Djava.awt.headless=true", "-jar", join(st.dir!, st.jar!), ...simArgs];
  const child = spawn(java, args, { cwd: st.dir, stdio: ["ignore", "pipe", "pipe"] });
  running.set(record.id, child);

  let out = "";
  let errText = "";
  const update = () => {
    const parsed = parseForgeOutput(out, seats.length);
    const cur = load(record.id);
    if (!cur || cur.status !== "running") return;
    Object.assign(cur, { games: parsed.games, wins: parsed.wins, draws: parsed.draws, timeouts: parsed.timeouts, errors: parsed.errors });
    save(cur);
  };
  child.stdout!.on("data", (chunk: Buffer) => {
    const before = out.length;
    out += chunk.toString();
    if (out.slice(Math.max(0, before - 200)).includes("Game Result:")) update();
  });
  child.stderr!.on("data", (chunk: Buffer) => {
    errText = (errText + chunk.toString()).slice(-4000);
  });
  child.on("error", (err) => finish("failed", `Could not start Java (${java}): ${err.message}`));
  child.on("close", (code) => finish(code === 0 ? "done" : "failed", code === 0 ? undefined : `Forge exited with code ${code}. ${errText.split("\n").filter((l) => /error|exception/i.test(l)).slice(-2).join(" ")}`));

  function finish(status: SimRecord["status"], error?: string) {
    running.delete(record.id);
    rmSync(dir, { recursive: true, force: true });
    const cur = load(record.id);
    if (!cur || cur.status !== "running") return;
    const parsed = parseForgeOutput(out, seats.length);
    Object.assign(cur, {
      status: parsed.errors.some((e) => /Could not load deck/.test(e)) ? "failed" : status,
      games: parsed.games,
      wins: parsed.wins,
      draws: parsed.draws,
      timeouts: parsed.timeouts,
      errors: [...parsed.errors, ...(error ? [error] : [])],
      finishedAt: new Date().toISOString(),
    });
    save(cur);
  }
  return load(record.id)!;
}

export function cancelSim(id: number): SimRecord | undefined {
  const child = running.get(id);
  const cur = load(id);
  if (cur && cur.status === "running") {
    cur.status = "cancelled";
    cur.finishedAt = new Date().toISOString();
    save(cur);
  }
  child?.kill("SIGTERM");
  running.delete(id);
  return load(id);
}
