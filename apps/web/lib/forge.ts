import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { cpus, homedir, tmpdir, totalmem } from "node:os";
import { join } from "node:path";
import {
  type ForgeGameResult,
  type GameLog,
  type SimSeatInfo,
  forgeCardName,
  parseForgeOutput,
  parseGameLog,
  takeGameBlocks,
  toForgeDck,
} from "@commander-tuner/core";
import { getDb, getSetting, setSetting } from "./db";
import { getDeck } from "./decks";
import { analyze } from "./analyze";

/**
 * Runs Forge (card-forge/forge, open source) in its "sim" mode for AI-vs-AI Commander games.
 * Configure FORGE_DIR (the folder you unpacked Forge into). Optional: FORGE_JAVA (java binary),
 * FORGE_MEMORY (e.g. 3g). For development, FORGE_CLASSPATH + FORGE_DIR (its forge-gui folder) runs a
 * source build instead of the release jar.
 */

export interface ForgeInstall {
  dir: string;
  jar: string;
  /** From the jar name, e.g. "2.0.17-SNAPSHOT". */
  version: string;
  /** Has Forge's newer (mobile-style) interface launcher. */
  modern: boolean;
}

export interface ForgeStatus {
  ready: boolean;
  dir?: string;
  jar?: string;
  version?: string;
  problem?: string;
  /** Where the folder came from: chosen in the app, FORGE_DIR in .env.local, or found automatically. */
  source?: "chosen" | "env" | "found";
  /** Forge installs found on this computer, newest first. */
  installs?: ForgeInstall[];
  /** A newer install than the one in use, if one was found. */
  newer?: ForgeInstall;
  /** Games this computer plays at once by default. */
  parallel?: number;
}

const DESKTOP_JAR = /^forge-gui-desktop-(.+?)-jar-with-dependencies\.jar$/i;

/** A folder is a usable Forge install if it has the desktop jar and the res folder. */
export function inspectForgeDir(dir: string): ForgeInstall | { problem: string } {
  if (!existsSync(dir)) return { problem: `This folder doesn't exist: ${dir}` };
  let files: string[];
  try {
    files = readdirSync(dir);
  } catch {
    return { problem: `Can't read ${dir}.` };
  }
  // Release archives ship forge-gui-desktop-<version>-jar-with-dependencies.jar; accept close variants.
  const jars = files.filter((f) => /^forge.*\.jar$/i.test(f));
  const jar = jars.find((f) => DESKTOP_JAR.test(f)) ?? jars.find((f) => /desktop.*with-dependencies/i.test(f)) ?? jars.find((f) => /desktop/i.test(f));
  if (!jar) return { problem: `No Forge desktop .jar in ${dir}. Choose the Forge folder (the one containing forge.command and res).` };
  if (!files.includes("res")) return { problem: `Forge's res folder is missing in ${dir}.` };
  return { dir, jar, version: DESKTOP_JAR.exec(jar)?.[1] ?? "unknown", modern: files.includes("forge-adventure.command") || files.includes("forge-adventure.sh") };
}

/** Compare Forge versions: 2.0.17-SNAPSHOT is newer than 2.0.16, older than 2.0.17. */
export function compareForgeVersions(a: string, b: string): number {
  const parse = (v: string) => {
    const [num, tag] = v.split("-");
    return { n: (num ?? "").split(".").map((x) => Number(x) || 0), snap: !!tag };
  };
  const pa = parse(a);
  const pb = parse(b);
  for (let i = 0; i < Math.max(pa.n.length, pb.n.length); i++) {
    const d = (pa.n[i] ?? 0) - (pb.n[i] ?? 0);
    if (d) return d;
  }
  return Number(pb.snap) - Number(pa.snap);
}

/** Look for Forge in the usual places: Applications, your home folder, Downloads (and one folder deeper). */
export function findForgeInstalls(): ForgeInstall[] {
  const home = homedir();
  const roots = ["/Applications", join(home, "Applications"), home, join(home, "Downloads"), join(home, "Desktop")];
  const seen = new Map<string, ForgeInstall>();
  const consider = (dir: string) => {
    const r = inspectForgeDir(dir);
    if ("jar" in r) seen.set(r.dir, r);
  };
  for (const extra of [process.env.FORGE_DIR, getSetting("forgeDir")]) if (extra) consider(extra);
  for (const root of roots) {
    let entries: string[] = [];
    try {
      entries = readdirSync(root).filter((e) => /forge/i.test(e));
    } catch {
      continue;
    }
    for (const e of entries) {
      const dir = join(root, e);
      try {
        if (!statSync(dir).isDirectory()) continue;
        consider(dir);
        for (const sub of readdirSync(dir).filter((x) => /forge/i.test(x))) {
          const d2 = join(dir, sub);
          if (statSync(d2).isDirectory()) consider(d2);
        }
      } catch {
        /* unreadable folders are skipped */
      }
    }
  }
  return [...seen.values()].sort((a, b) => compareForgeVersions(b.version, a.version));
}

/**
 * The Forge folder to use: the one you chose in the app, else the newest install found (FORGE_DIR
 * included), so installing a newer Forge is picked up without editing settings.
 * FORGE_CLASSPATH (development) runs a source build with FORGE_DIR as its working folder.
 */
export function forgeStatus(opts: { scan?: boolean } = {}): ForgeStatus {
  if (process.env.FORGE_CLASSPATH && process.env.FORGE_DIR) return { ready: true, dir: process.env.FORGE_DIR, source: "env", parallel: defaultWorkers() };
  const chosen = getSetting("forgeDir");
  const installs = opts.scan || !chosen ? findForgeInstalls() : undefined;
  const dir = chosen ?? installs?.[0]?.dir ?? process.env.FORGE_DIR;
  const source: ForgeStatus["source"] = chosen ? "chosen" : dir === process.env.FORGE_DIR ? "env" : "found";
  if (!dir) {
    return { ready: false, installs, problem: "No Forge install found. Download Forge and unpack it into Applications (or your home folder), or set FORGE_DIR in apps/web/.env.local." };
  }
  const r = inspectForgeDir(dir);
  if (!("jar" in r)) return { ready: false, dir, source, installs, problem: r.problem };
  const newer = installs?.find((i) => i.dir !== r.dir && compareForgeVersions(i.version, r.version) > 0);
  return { ready: true, dir: r.dir, jar: r.jar, version: r.version, source, installs, newer, parallel: defaultWorkers() };
}

/** Use this Forge folder from now on (null = back to FORGE_DIR / automatic). */
export function chooseForgeDir(dir: string | null): ForgeStatus {
  if (dir) {
    const r = inspectForgeDir(dir);
    if (!("jar" in r)) throw new Error(r.problem);
  }
  setSetting("forgeDir", dir);
  return forgeStatus({ scan: true });
}

export interface SimRequest {
  /** The deck being evaluated plus up to three opponents (deck ids), in seat order. */
  deckIds: number[];
  games: number;
  /** Seconds before Forge calls a game a draw. */
  clock: number;
  /** Forge's random seed. The same seed, decks and seats give the same shuffles, so runs can be compared game by game. */
  seed?: number;
  /** The run this one repeats (same opponents and seed). */
  repeatOf?: number;
  /**
   * Forge processes playing at once. Worker k gets seed + k and its share of the games, so the same
   * seed and worker count replay the same games. Runs saved before this existed used one.
   */
  workers?: number;
  /** The opponents were a random table the app picked (near this deck's power). */
  randomTable?: boolean;
  /**
   * Play a saved version of the deck in seat 1 instead of its current list (version tests). Its games
   * are tagged with the version and kept out of the current version's statistics.
   */
  play?: { versionId: number; label: string; text: string };
  /** Table k of a store night (series): a new random table every few games. */
  series?: { id: number; table: number };
  /**
   * Goldfish run: deckIds is just your deck, played by Forge's AI against an opponent that only plays lands.
   * These runs measure speed (kill turn, commander turn, mana) and are kept out of win-rate statistics.
   */
  goldfish?: boolean;
  /** A benchmark run: the deck's fixed table, batch k of its current version (seed = benchmark seed + 1000·k). */
  benchmark?: { batch: number; versionId?: number };
}

/** How many games to play at once on this computer: leave a core free, 6 GB for everything else, and 4 GB per game (Forge's 3 GB plus Java's own). */
export function defaultWorkers(): number {
  if (process.env.FORGE_PARALLEL) return Math.max(1, Number(process.env.FORGE_PARALLEL) || 1);
  const byCpu = Math.max(1, cpus().length - 1);
  const byMem = Math.max(1, Math.floor((totalmem() / 2 ** 30 - 6) / 4));
  return Math.min(4, byCpu, byMem);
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
  /** Each seat's Forge label and cards, kept so game logs can be read later even if the decks change. */
  seatInfo?: SimSeatInfo[];
  /** Live status while running: which game is being played and since when. */
  live?: { game: number; startedAt: string; active?: number };
  /** Forge's most recent output lines (noise removed), for diagnosing a stalled run. */
  tail?: string[];
  lastOutputAt?: string;
  /** Cards Forge doesn't know (left out of the decks it played). */
  unsupported?: Array<{ card: string; deck?: string }>;
}

const g = globalThis as unknown as { __ctSims?: Map<number, ChildProcess> };
const running = (g.__ctSims ??= new Map());

type Row = { id: number; deck_id: number; json: string };
const save = (r: SimRecord) => getDb().prepare("UPDATE sims SET json = ? WHERE id = ?").run(JSON.stringify(r), r.id);
const load = (id: number): SimRecord | undefined => {
  const row = getDb().prepare("SELECT * FROM sims WHERE id = ?").get(id) as Row | undefined;
  return row ? ({ ...(JSON.parse(row.json) as SimRecord), id: row.id }) : undefined;
};

/** Goldfish runs (your deck alone vs. a land-only opponent) are left out unless asked for: they say nothing about win rates. */
export function listSims(deckId?: number, limit = 20, opts: { goldfish?: "exclude" | "only" | "include" } = {}): SimRecord[] {
  const which = opts.goldfish ?? "exclude";
  return allSims(deckId, which === "exclude" ? limit * 2 : limit * 4)
    .filter((s) => which === "include" || (which === "only") === !!s.request.goldfish)
    .slice(0, limit);
}

function allSims(deckId: number | undefined, limit: number): SimRecord[] {
  const rows = (
    deckId === undefined
      ? getDb().prepare("SELECT * FROM sims ORDER BY id DESC LIMIT ?").all(limit)
      : getDb().prepare("SELECT * FROM sims WHERE deck_id = ? ORDER BY id DESC LIMIT ?").all(deckId, limit)
  ) as Row[];
  const sims = rows.map((r) => ({ ...(JSON.parse(r.json) as SimRecord), id: r.id }));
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

export function getSim(id: number): SimRecord | undefined {
  const s = load(id);
  if (s && s.status === "running" && !running.has(s.id)) return listSims(s.deckId, 100, { goldfish: "include" }).find((x) => x.id === id);
  return s;
}

/** Recent runs this deck played in, in any seat. */
export function simsWithDeck(deckId: number, limit = 10): Array<SimRecord & { seat: number }> {
  return listSims(undefined, 200)
    .map((s) => ({ ...s, seat: s.seats.findIndex((x) => x.deckId === deckId) + 1 }))
    .filter((s) => s.seat > 0 && s.seatInfo && s.games.length > 0)
    .slice(0, limit);
}

export function simGames(simId: number): GameLog[] {
  return (getDb().prepare("SELECT json FROM sim_games WHERE sim_id = ? ORDER BY game").all(simId) as Array<{ json: string }>).map((r) => JSON.parse(r.json) as GameLog);
}

export function simGame(simId: number, game: number): GameLog | undefined {
  const r = getDb().prepare("SELECT json FROM sim_games WHERE sim_id = ? AND game = ?").get(simId, game) as { json: string } | undefined;
  return r ? (JSON.parse(r.json) as GameLog) : undefined;
}

/**
 * Start a simulation in the background and return its record immediately. Progress is saved after
 * every game, so the page can poll it (and the run survives closing the page).
 */
export async function startSim(req: SimRequest): Promise<SimRecord> {
  const st = forgeStatus();
  if (!st.ready) throw new Error(st.problem);
  if (req.goldfish ? req.deckIds.length !== 1 : req.deckIds.length < 2 || req.deckIds.length > 4) throw new Error(req.goldfish ? "Choose one deck." : "Choose one to three opponents.");
  const db = getDb();
  const decks = req.deckIds.map((id) => getDeck(db, id));
  if (decks.some((d) => !d)) throw new Error("A chosen deck no longer exists.");

  // Write each deck as a Forge .dck file, using the app's verified card names.
  const dir = mkdtempSync(join(tmpdir(), "ct-forge-"));
  const files: string[] = [];
  const seats: SimSeat[] = [];
  const seatInfo: SimSeatInfo[] = [];
  for (const [i, d] of decks.entries()) {
    const text = i === 0 && req.play ? req.play.text : d!.text;
    const a = await analyze(text, d!.settings);
    const unverified = a.entries.filter((e) => !e.card).map((e) => e.inputName);
    if (unverified.length) throw new Error(`${d!.name} has unverified cards (${unverified.slice(0, 3).join(", ")}); fix them before simulating.`);
    const label = `${i + 1}-${d!.name}`.replace(/[^\w\- ]+/g, "").replace(/\s+/g, " ").slice(0, 40).trim();
    const file = `seat${i + 1}.dck`;
    writeFileSync(join(dir, file), toForgeDck(label, a.entries));
    files.push(file);
    const fn = (e: (typeof a.entries)[number]) => forgeCardName(e.card!);
    seatInfo.push({
      label,
      commanders: a.entries.filter((e) => e.isCommander).map(fn),
      commanderMv: a.entries.filter((e) => e.isCommander).map((e) => e.card!.cmc),
      cards: a.entries
        .filter((e) => !e.isCommander)
        .map((e) => ({ name: fn(e), mv: e.card!.cmc, land: /\bLand\b/.test(e.card!.typeLine.split(" // ")[0]!) })),
    });
    seats.push({
      deckId: d!.id,
      name: i === 0 && req.play ? `${d!.name} (${req.play.label})` : d!.name,
      // A played version never matches the deck's current version, so its games don't pool with it.
      deckUpdatedAt: i === 0 && req.play ? `version-${req.play.versionId}` : d!.updatedAt,
    });
  }

  if (req.goldfish) {
    // The goldfish: 99 Wastes and no commander, so it plays a land a turn and nothing else.
    const label = "2-Goldfish";
    writeFileSync(join(dir, "seat2.dck"), ["[metadata]", `Name=${label}`, "[Commander]", "[Main]", "99 Wastes", ""].join("\n"));
    files.push("seat2.dck");
    seatInfo.push({ label, commanders: [], cards: [{ name: "Wastes", mv: 0, land: true }] });
    seats.push({ deckId: 0, name: "Goldfish", deckUpdatedAt: "" });
  }

  req = { ...req, seed: req.seed ?? Math.floor(Math.random() * 2_000_000_000), workers: Math.max(1, Math.min(req.workers ?? defaultWorkers(), req.games)) };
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
    seatInfo,
  };
  const info = db.prepare("INSERT INTO sims (deck_id, json, created_at) VALUES (?, ?, ?)").run(record.deckId, JSON.stringify(record), record.startedAt);
  record.id = Number(info.lastInsertRowid);
  save(record);

  const java = process.env.FORGE_JAVA || "java";
  // Each worker is its own Forge process (its own seed, its own share of the games); games are numbered
  // worker by worker, so a repeat run with the same seed and split plays the same games in the same order.
  const W = req.workers!;
  const mem = process.env.FORGE_MEMORY || "3g";
  const shares = Array.from({ length: W }, (_, w) => Math.floor(req.games / W) + (w < req.games % W ? 1 : 0)).filter((n) => n > 0);
  const offsets = shares.map((_, w) => shares.slice(0, w).reduce((a, b) => a + b, 0));

  const results: ForgeGameResult[] = [];
  const insertGame = db.prepare("INSERT OR REPLACE INTO sim_games (sim_id, game, json) VALUES (?, ?, ?)");
  let out = "";
  let tail: string[] = [];
  const launchedAt = Date.now();
  let lastOutputAt = launchedAt;
  const unsupported = new Map<string, string | undefined>();
  const NOISE = /^(SVar |The card .* not assigned to any set|Phase:|Mana:|Resolve Stack:|Add To Stack:|Zone Change:|Damage:|Life:|Combat:|Land:|Replacement Effect:|Player Control:|Turn:|Discard:|Ai\(\d+\)-.* (?:didn't block|assigned) |\s*at |Picked up )/;

  interface Worker { child: ChildProcess; buffer: string; errText: string; done: number; share: number; offset: number; playing: boolean; gameStartedAt: number; closed: boolean }
  const workers: Worker[] = [];
  const errors: string[] = [];

  const saveTotals = () => {
    const cur = load(record.id);
    if (!cur || cur.status !== "running") return;
    Object.assign(cur, summarize([...results].sort((a, b) => a.game - b.game), seats.length, parseForgeOutput(out, seats.length).errors));
    save(cur);
  };
  const takeGames = (wk: Worker) => {
    const { blocks, rest } = takeGameBlocks(wk.buffer);
    wk.buffer = rest;
    if (!blocks.length) return;
    for (const block of blocks) {
      out += block.split("\n").filter((l) => /Could not load deck|match cannot start|Exception|Unknown AI profile|Stopping slow match|^Game Result:/.test(l)).join("\n") + "\n";
      const parsed = parseGameLog(block, seatInfo);
      if (!parsed) continue;
      const log = { ...parsed, game: wk.offset + parsed.game };
      wk.done = Math.max(wk.done, parsed.game);
      insertGame.run(record.id, log.game, JSON.stringify(log));
      results.push({
        game: log.game,
        turns: log.turns,
        losses: log.stats.filter((x) => x.result === "lost").sort((x, y) => (x.eliminatedRound ?? 0) - (y.eliminatedRound ?? 0)).map((x) => ({ seat: x.seat, reason: x.reason ?? "" })),
        winnerSeat: log.winnerSeat,
        ms: log.ms,
        timedOut: log.timedOut,
      });
    }
    saveTotals();
  };
  // Live status: Forge prints the player lineup when each game starts, and warns about unknown cards.
  const watch = (wk: Worker | undefined, text: string) => {
    lastOutputAt = Date.now();
    for (const raw of text.split(/\r?\n/)) {
      const line = raw.trim();
      if (!line) continue;
      if (wk && /^Ai\(\d+\)-.* vs Ai\(\d+\)-/.test(line)) {
        wk.playing = true;
        wk.gameStartedAt = Date.now();
      }
      const u = /An unsupported card was requested: "([^"]+)"/.exec(line);
      if (u && !unsupported.has(u[1]!)) {
        const deck = seatInfo.findIndex((si) => si.cards.some((c) => c.name === u[1]) || si.commanders.includes(u[1]!));
        unsupported.set(u[1]!, deck >= 0 ? seats[deck]!.name : undefined);
      }
      if (!NOISE.test(line)) tail = [...tail, (W > 1 && wk ? `[${workers.indexOf(wk) + 1}] ` : "") + line.slice(0, 300)].slice(-25);
    }
  };
  const publish = () => {
    const cur = load(record.id);
    if (!cur || cur.status !== "running") return;
    const active = workers.filter((w) => !w.closed && w.playing);
    const oldest = active.length ? Math.min(...active.map((w) => w.gameStartedAt)) : launchedAt;
    Object.assign(cur, {
      live: { game: active.length ? results.length + 1 : 0, startedAt: new Date(oldest).toISOString(), ...(W > 1 ? { active: active.length } : {}) },
      tail,
      lastOutputAt: new Date(lastOutputAt).toISOString(),
      unsupported: [...unsupported].map(([card, deck]) => ({ card, deck })),
    });
    save(cur);
  };

  shares.forEach((share, w) => {
    const seed = req.seed! + w;
    const simArgs = ["sim", "-D", dir, "-d", ...files, "-f", "Commander", "-n", String(share), "-c", String(req.clock), "-s", String(seed)];
    const args = process.env.FORGE_CLASSPATH
      ? [`-Xmx${mem}`, "-Djava.awt.headless=true", "-cp", process.env.FORGE_CLASSPATH, "forge.view.Main", ...simArgs]
      : [`-Xmx${mem}`, "-Djava.awt.headless=true", "-jar", join(st.dir!, st.jar!), ...simArgs];
    const child = spawn(java, args, { cwd: st.dir, stdio: ["ignore", "pipe", "pipe"] });
    const wk: Worker = { child, buffer: "", errText: "", done: 0, share, offset: offsets[w]!, playing: false, gameStartedAt: launchedAt, closed: false };
    workers.push(wk);
    child.stdout!.on("data", (chunk: Buffer) => {
      const text = chunk.toString();
      wk.buffer += text;
      watch(wk, text);
      if (wk.buffer.includes("Game Result:")) {
        takeGames(wk);
        wk.gameStartedAt = Date.now(); // the next game starts right away
        wk.playing = wk.done < wk.share;
      }
    });
    child.stderr!.on("data", (chunk: Buffer) => {
      const text = chunk.toString();
      wk.errText = (wk.errText + text).slice(-4000);
      watch(wk, text);
    });
    child.on("error", (err) => workerDone(wk, `Could not start Java (${java}): ${err.message}`));
    child.on("close", (code) =>
      workerDone(wk, code === 0 || code === null ? undefined : `Forge exited with code ${code}. ${wk.errText.split("\n").filter((l) => /error|exception/i.test(l)).slice(-2).join(" ")}`),
    );
  });
  // One handle so cancelling stops every worker.
  running.set(record.id, { kill: (sig?: NodeJS.Signals | number) => workers.every((w) => w.child.kill(sig)) } as unknown as ChildProcess);

  // Watchdog: Forge ends a game at the time limit itself; if a game runs far past it, or no game
  // starts at all, that worker is stuck, so stop it rather than spin forever.
  const ticker = setInterval(() => {
    publish();
    const now = Date.now();
    for (const wk of workers) {
      if (wk.closed) continue;
      if (!wk.playing && wk.done === 0 && now - launchedAt > 5 * 60_000) {
        wk.child.kill("SIGKILL");
        workerDone(wk, "Forge didn't start a game within 5 minutes. See its last output below.");
      } else if (wk.playing && now - wk.gameStartedAt > (req.clock + 180) * 1000) {
        wk.child.kill("SIGKILL");
        workerDone(wk, `Forge stopped responding: a game ran ${Math.round((now - wk.gameStartedAt) / 60000)} minutes, past its ${Math.round(req.clock / 60)}-minute limit. Games finished before it are kept.`);
      }
    }
  }, 5000);

  function workerDone(wk: Worker, error?: string) {
    if (wk.closed) return;
    wk.closed = true;
    wk.buffer += "\n";
    takeGames(wk);
    out += wk.buffer.split("\n").filter((l) => /Could not load deck|match cannot start|Exception|Unknown AI profile/.test(l)).join("\n");
    if (error) errors.push(error);
    if (workers.length === shares.length && workers.every((w) => w.closed)) finish();
  }

  function finish() {
    clearInterval(ticker);
    running.delete(record.id);
    rmSync(dir, { recursive: true, force: true });
    const cur = load(record.id);
    if (!cur || cur.status !== "running") return;
    const parsed = summarize([...results].sort((a, b) => a.game - b.game), seats.length, parseForgeOutput(out, seats.length).errors);
    const uniqueErrors = [...new Set(errors)];
    Object.assign(cur, {
      status: parsed.errors.some((e) => /Could not load deck/.test(e)) || uniqueErrors.length ? "failed" : "done",
      ...parsed,
      live: undefined,
      tail,
      unsupported: [...unsupported].map(([card, deck]) => ({ card, deck })),
      errors: [...parsed.errors, ...uniqueErrors],
      finishedAt: new Date().toISOString(),
    });
    save(cur);
  }
  return load(record.id)!;
}

function summarize(games: ForgeGameResult[], seats: number, errors: string[]) {
  return {
    games: [...games],
    wins: Array.from({ length: seats }, (_, i) => games.filter((g) => g.winnerSeat === i + 1).length),
    draws: games.filter((g) => g.winnerSeat === null).length,
    timeouts: games.filter((g) => g.timedOut).length,
    errors,
  };
}

/** Run again with the same opponents, seats and seed, using each deck as it is now. */
export async function repeatSim(id: number, games?: number): Promise<SimRecord> {
  const prev = getSim(id);
  if (!prev) throw new Error("Simulation not found.");
  if (prev.request.seed === undefined) throw new Error("That run has no recorded seed (it was made before seeds were saved), so it can't be repeated exactly. Start a new run instead.");
  // Same seed and same split into workers, so each game replays from the same shuffles.
  return startSim({ ...prev.request, games: games ?? prev.request.games, repeatOf: id, workers: prev.request.workers ?? 1 });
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
