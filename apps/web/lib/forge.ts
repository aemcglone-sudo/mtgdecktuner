import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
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
  /** Forge's random seed. The same seed, decks and seats give the same shuffles, so runs can be compared game by game. */
  seed?: number;
  /** The run this one repeats (same opponents and seed). */
  repeatOf?: number;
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
  live?: { game: number; startedAt: string } | { game: 0; startedAt: string };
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

export function listSims(deckId?: number, limit = 20): SimRecord[] {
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
  if (s && s.status === "running" && !running.has(s.id)) return listSims(s.deckId, 100).find((x) => x.id === id);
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
  if (req.deckIds.length < 2 || req.deckIds.length > 4) throw new Error("Choose one to three opponents.");
  const db = getDb();
  const decks = req.deckIds.map((id) => getDeck(db, id));
  if (decks.some((d) => !d)) throw new Error("A chosen deck no longer exists.");

  // Write each deck as a Forge .dck file, using the app's verified card names.
  const dir = mkdtempSync(join(tmpdir(), "ct-forge-"));
  const files: string[] = [];
  const seats: SimSeat[] = [];
  const seatInfo: SimSeatInfo[] = [];
  for (const [i, d] of decks.entries()) {
    const a = await analyze(d!.text, d!.settings);
    const unverified = a.entries.filter((e) => !e.card).map((e) => e.inputName);
    if (unverified.length) throw new Error(`${d!.name} has unverified cards (${unverified.slice(0, 3).join(", ")}); fix them before simulating.`);
    const label = `${i + 1}-${d!.name}`.replace(/[^\w\- ]+/g, "").slice(0, 40);
    const file = `seat${i + 1}.dck`;
    writeFileSync(join(dir, file), toForgeDck(label, a.entries));
    files.push(file);
    const fn = (e: (typeof a.entries)[number]) => forgeCardName(e.card!);
    seatInfo.push({
      label,
      commanders: a.entries.filter((e) => e.isCommander).map(fn),
      cards: a.entries
        .filter((e) => !e.isCommander)
        .map((e) => ({ name: fn(e), mv: e.card!.cmc, land: /\bLand\b/.test(e.card!.typeLine.split(" // ")[0]!) })),
    });
    seats.push({ deckId: d!.id, name: d!.name, deckUpdatedAt: d!.updatedAt });
  }

  req = { ...req, seed: req.seed ?? Math.floor(Math.random() * 2_000_000_000) };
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
  const mem = process.env.FORGE_MEMORY || "3g";
  const simArgs = ["sim", "-D", dir, "-d", ...files, "-f", "Commander", "-n", String(req.games), "-c", String(req.clock), "-s", String(req.seed)];
  const args = process.env.FORGE_CLASSPATH
    ? [`-Xmx${mem}`, "-Djava.awt.headless=true", "-cp", process.env.FORGE_CLASSPATH, "forge.view.Main", ...simArgs]
    : [`-Xmx${mem}`, "-Djava.awt.headless=true", "-jar", join(st.dir!, st.jar!), ...simArgs];
  const child = spawn(java, args, { cwd: st.dir, stdio: ["ignore", "pipe", "pipe"] });
  running.set(record.id, child);

  // Each game's full log arrives when the game ends; store it and update the totals, then drop it from
  // memory. Only lines that look like problems are kept for the final error check.
  let buffer = "";
  let out = "";
  let errText = "";
  const results: ForgeGameResult[] = [];
  const insertGame = db.prepare("INSERT OR REPLACE INTO sim_games (sim_id, game, json) VALUES (?, ?, ?)");
  const takeGames = () => {
    const { blocks, rest } = takeGameBlocks(buffer);
    buffer = rest;
    if (!blocks.length) return;
    for (const block of blocks) {
      out += block.split("\n").filter((l) => /Could not load deck|match cannot start|Exception|Unknown AI profile|Stopping slow match|^Game Result:/.test(l)).join("\n") + "\n";
      const log = parseGameLog(block, seatInfo);
      if (!log) continue;
      insertGame.run(record.id, log.game, JSON.stringify(log));
      results.push({
        game: log.game,
        turns: log.turns,
        losses: log.stats.filter((s) => s.result === "lost").sort((x, y) => (x.eliminatedRound ?? 0) - (y.eliminatedRound ?? 0)).map((s) => ({ seat: s.seat, reason: s.reason ?? "" })),
        winnerSeat: log.winnerSeat,
        ms: log.ms,
        timedOut: log.timedOut,
      });
    }
    const cur = load(record.id);
    if (!cur || cur.status !== "running") return;
    const parsed = summarize(results, seats.length, parseForgeOutput(out, seats.length).errors);
    Object.assign(cur, parsed);
    save(cur);
  };
  // Live status: Forge prints the player lineup when each game starts, and warns about unknown cards.
  const launchedAt = Date.now();
  let gameNo = 0;
  let gameStartedAt = launchedAt;
  let tail: string[] = [];
  let lastOutputAt = launchedAt;
  const unsupported = new Map<string, string | undefined>();
  const NOISE = /^(SVar |The card .* not assigned to any set|Phase:|Mana:|Resolve Stack:|Add To Stack:|Zone Change:|Damage:|Life:|Combat:|Land:|Replacement Effect:|Player Control:|Turn:|Discard:|Ai\(\d+\)-.* (?:didn't block|assigned) |\s*at |Picked up )/;
  const watch = (text: string) => {
    lastOutputAt = Date.now();
    for (const raw of text.split(/\r?\n/)) {
      const line = raw.trim();
      if (!line) continue;
      if (/^Ai\(\d+\)-.* vs Ai\(\d+\)-/.test(line)) {
        gameNo = results.length + 1;
        gameStartedAt = Date.now();
      }
      const u = /An unsupported card was requested: "([^"]+)"/.exec(line);
      if (u && !unsupported.has(u[1]!)) {
        const deck = seatInfo.findIndex((si) => si.cards.some((c) => c.name === u[1]) || si.commanders.includes(u[1]!));
        unsupported.set(u[1]!, deck >= 0 ? seats[deck]!.name : undefined);
      }
      if (!NOISE.test(line)) tail = [...tail, line.slice(0, 300)].slice(-25);
    }
  };
  const publish = () => {
    const cur = load(record.id);
    if (!cur || cur.status !== "running") return;
    Object.assign(cur, {
      live: { game: gameNo, startedAt: new Date(gameStartedAt).toISOString() },
      tail,
      lastOutputAt: new Date(lastOutputAt).toISOString(),
      unsupported: [...unsupported].map(([card, deck]) => ({ card, deck })),
    });
    save(cur);
  };
  // Watchdog: Forge ends a game at the time limit itself; if a game runs far past it, or no game
  // starts at all, Forge is stuck, so stop it rather than spin forever.
  const ticker = setInterval(() => {
    publish();
    const now = Date.now();
    if (gameNo === 0 && now - launchedAt > 5 * 60_000) {
      child.kill("SIGKILL");
      finish("failed", "Forge didn't start a game within 5 minutes. See its last output below.");
    } else if (gameNo > 0 && now - gameStartedAt > (req.clock + 180) * 1000) {
      child.kill("SIGKILL");
      finish("failed", `Forge stopped responding: game ${gameNo} ran ${Math.round((now - gameStartedAt) / 60000)} minutes, past its ${Math.round(req.clock / 60)}-minute limit. Games finished before it are kept.`);
    }
  }, 5000);
  child.stdout!.on("data", (chunk: Buffer) => {
    const text = chunk.toString();
    buffer += text;
    watch(text);
    if (buffer.includes("Game Result:")) {
      takeGames();
      gameStartedAt = Date.now(); // the next game starts right away
      gameNo = results.length + 1;
    }
  });
  child.stderr!.on("data", (chunk: Buffer) => {
    const text = chunk.toString();
    errText = (errText + text).slice(-4000);
    watch(text);
  });
  child.on("error", (err) => finish("failed", `Could not start Java (${java}): ${err.message}`));
  child.on("close", (code) => finish(code === 0 ? "done" : "failed", code === 0 ? undefined : `Forge exited with code ${code}. ${errText.split("\n").filter((l) => /error|exception/i.test(l)).slice(-2).join(" ")}`));

  function finish(status: SimRecord["status"], error?: string) {
    clearInterval(ticker);
    running.delete(record.id);
    rmSync(dir, { recursive: true, force: true });
    buffer += "\n";
    takeGames();
    out += buffer.split("\n").filter((l) => /Could not load deck|match cannot start|Exception|Unknown AI profile/.test(l)).join("\n");
    const cur = load(record.id);
    if (!cur || cur.status !== "running") return;
    const parsed = summarize(results, seats.length, parseForgeOutput(out, seats.length).errors);
    Object.assign(cur, {
      status: parsed.errors.some((e) => /Could not load deck/.test(e)) ? "failed" : status,
      ...parsed,
      tail,
      unsupported: [...unsupported].map(([card, deck]) => ({ card, deck })),
      errors: [...parsed.errors, ...(error ? [error] : [])],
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
  return startSim({ ...prev.request, games: games ?? prev.request.games, repeatOf: id });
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
