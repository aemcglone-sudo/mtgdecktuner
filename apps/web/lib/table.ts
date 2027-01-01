import { spawn, type ChildProcess } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { toForgeDck, type Card, type ResolvedEntry } from "@commander-tuner/core";
import { getDb } from "./db";
import { getDeck } from "./decks";
import { analyze } from "./analyze";
import { forgeStatus } from "./forge";
import { imagesFor } from "./simReport";
import { TableLog } from "./tableLog";
import { PlayTracker, savePlayedGame, type PlayedGame } from "./playedGames";
import { currentVersion } from "./version";
import { playbookFile, storedPlaybooks, writePlaybooks, type Playbook } from "./walkerPlaybook";
import { appendPlanFile, appendThreatLines, robotPlan, storedRobotPlan, type RobotPlan } from "./robotPlan";

/**
 * Game tables: live games run by Forge's engine through our bridge (apps/web/forge-bridge), streamed to
 * the browser. Watch mode: every seat is a Forge AI player. Play mode: you play seat 1 (prompts,
 * clicks and questions go through the bridge's WebGui), Forge's AI plays the rest.
 */

export interface TableSeat {
  seat: number;
  deckId: number;
  name: string;
}

export interface TableState {
  type: "state";
  cause: string;
  turn: number;
  phase: string | null;
  activePlayer: number | null;
  priorityPlayer: number | null;
  players: Array<{
    id: number;
    name: string;
    life: number;
    poison: number;
    /** Other counters on the player (rad, energy, experience, tickets), by Forge's name for them. */
    counters?: Record<string, number>;
    lost: boolean;
    library: number;
    hand: TableCard[];
    /** Cards in hand (opponents' hands are hidden in play mode). */
    handCount?: number;
    /** Your floating mana, in play mode. */
    manaPool?: Record<string, number>;
    /** Your library's top card, when an effect lets you look at it (play mode, your seat only). */
    libraryTop?: TableCard;
    /** Lands you've played this turn and how many you may (play mode, your seat only). */
    landsPlayed?: number;
    maxLandPlays?: number;
    /** Card types among the cards in this graveyard (Land, Instant, …), for delirium. */
    graveyardTypes?: string[];
    graveyard: TableCard[];
    exile: TableCard[];
    command: TableCard[];
    battlefield: TableCard[];
    commanderDamage: Array<{ from: string; fromPlayer: number; amount: number }>;
    commanders: Array<{ name: string; casts: number }>;
  }>;
  stack: Array<{ card: string | null; id: number | null; player: number | null; text: string }>;
  log: string[];
}

export interface TableCard {
  id: number;
  name: string;
  tapped?: boolean;
  token?: boolean;
  commander?: boolean;
  land?: boolean;
  creature?: boolean;
  power?: number;
  toughness?: number;
  damage?: number;
  sick?: boolean;
  /** Combat keywords Forge says it has now (Flying, Deathtouch, First Strike…). */
  keywords?: string[];
  attacking?: boolean;
  /** The player this creature attacks. */
  attackingPlayer?: number;
  /** The attackers this creature blocks. */
  blocking?: number[];
  attachedTo?: number;
  counters?: Record<string, number>;
  controller?: number;
  /** Goaded by these players: it attacks each combat if able, and not them. */
  goadedBy?: number[];
}

/** What Forge is asking you to do now (play mode). */
export interface TablePrompt {
  seq: number;
  message: string;
  card?: number;
  ok: { label: string; enabled: boolean };
  cancel: { label: string; enabled: boolean };
  /** Cards Forge says you can pick now, and the ones already picked. */
  selectable: number[];
  targets: number[];
  players: number[];
  chosen: number[];
  /** Your cards with something you can do now. */
  actionable: number[];
  /** Whether your last action can be taken back now; why not (Forge's words: "Card drawn", "Phase Begin."…). */
  undo?: { can: boolean; why?: string };
  /** The name of `card` (it may be in no zone you can see, like a land entering). */
  cardName?: string;
  /** Names of the pickable cards (some aren't on the table, e.g. a library search). */
  cards?: Array<{ id: number; name: string }>;
  min: number;
  max: number;
}

/** A question that pauses the game until you answer (play mode). */
export interface TableAsk {
  id: number;
  kind: "choose" | "confirm" | "number" | "text" | "order" | "arrange";
  /** "arrange" (scry, surveil): where the cards you don't keep on top go. */
  away?: "bottom" | "graveyard";
  title: string;
  min?: number;
  max?: number;
  /** name: the card the choice is about (the card itself, or the source of an ability), for its picture. */
  options?: Array<{ i: number; label: string; card?: number; player?: number; name?: string }>;
  yes?: string;
  no?: string;
  card?: number;
  initial?: string;
}

export interface TableInfo {
  id: number;
  /** "play": you play seat 1; "watch": all seats are AI. */
  mode: "play" | "watch";
  /** Play tester: your deck against a goldfish that only plays lands, with library tools. */
  goldfish?: boolean;
  /** Your player id in the game (play mode). */
  you?: number;
  seats: TableSeat[];
  status: "starting" | "running" | "finished" | "failed" | "stopped";
  message?: string;
  /** Who goes first, by d20 roll ("Rolling for first (d20): You 14, Rocco 18. Rocco goes first."). */
  dice?: string;
  /** Planeswalker playbooks the robots follow this game, in words; or why they're off. */
  walkers?: string;
  winner?: string | null;
  delayMs: number;
  paused: boolean;
  startedAt: string;
  images: Record<string, string[]>;
}

interface Session extends TableInfo {
  child?: ChildProcess;
  state?: TableState;
  prompt?: TablePrompt;
  ask?: TableAsk;
  listeners: Set<(event: string, data: unknown) => void>;
  dir: string;
  /** The game's log file (data/game-logs), for looking into problems afterwards. */
  log?: TableLog;
  /** Your result, saved to the deck's played games (play mode only). */
  tracker?: PlayTracker;
}

const g = globalThis as unknown as {
  __ctTables?: Map<number, Session>;
  __ctTableSeq?: number;
  __ctPlanCalls?: Map<string, Promise<RobotPlan | undefined>>;
  __ctBookCalls?: Map<string, Promise<Map<string, Playbook>>>;
  __ctCompiling?: Map<string, Promise<string>>;
  __ctStarting?: Map<string, { stage: string; at: number; started: number }>;
};
const tables = (g.__ctTables ??= new Map());

const BRIDGE_SRC = resolve(process.cwd(), "forge-bridge", "src");

/** Set when the playbook code couldn't be compiled for this Forge version (the bridge then runs without it). */
let walkerProblem: string | undefined;

/** Compile the bridge against the Forge jar in use (once per source/jar version); returns the class folder. */
/** Compiles in progress, by output folder: a game started during the warm-up waits for the same compile. */
// On globalThis: a production build loads this module separately for the server's start-up warm-up and for the
// routes, and two compiles into one folder at once can leave broken class files.
const compiling: Map<string, Promise<string>> = (g.__ctCompiling ??= new Map());

/** Games being set up, by the token the Play page sent: the step they're on, for its "Setting up…" hint. */
const starting: Map<string, { stage: string; at: number; started: number }> = (g.__ctStarting ??= new Map());
export function startingStage(token: string) {
  const s = starting.get(token);
  return s ? { stage: s.stage, seconds: Math.round((Date.now() - s.started) / 1000), stepSeconds: Math.round((Date.now() - s.at) / 1000) } : undefined;
}
/** Fails with `what` if `p` takes longer than `ms`, so a stuck step ends the start with a message instead of hanging. */
function within<T>(p: Promise<T>, ms: number, what: string): Promise<T> {
  let t: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([p, new Promise<T>((_, rej) => (t = setTimeout(() => rej(new Error(`${what} took longer than ${Math.round(ms / 1000)} s; try again, and send the app log if it keeps happening.`)), ms)))]).finally(() => clearTimeout(t));
}

/** Compile the bridge in the background (at server start), so the first game after an update starts quickly. */
export function warmBridge(): void {
  try {
    const st = forgeStatus();
    if (st.ready && st.jar && st.dir) void bridgeClasses(join(st.dir, st.jar)).catch((e) => console.warn(`[table] bridge warm-up: ${(e as Error).message}`));
  } catch {
    /* Forge not set up: the first game reports it */
  }
}

/** Run javac without blocking the server (a compile takes up to a minute or so). */
function javacAsync(javac: string, args: string[]): Promise<{ status: number | null; stdout: string; stderr: string; error?: Error }> {
  return new Promise((res) => {
    let stdout = "";
    let stderr = "";
    let child: ChildProcess;
    try {
      child = spawn(javac, args);
    } catch (error) {
      res({ status: null, stdout, stderr, error: error as Error });
      return;
    }
    child.stdout?.on("data", (d) => (stdout += String(d)));
    child.stderr?.on("data", (d) => (stderr += String(d)));
    child.on("error", (error) => res({ status: null, stdout, stderr, error }));
    child.on("close", (status) => res({ status, stdout, stderr }));
  });
}

function bridgeClasses(jarPath: string): Promise<string> {
  const files = readdirSync(join(BRIDGE_SRC, "ct", "bridge")).filter((f) => f.endsWith(".java")).sort();
  const hash = createHash("sha1");
  hash.update(jarPath);
  for (const f of files) hash.update(readFileSync(join(BRIDGE_SRC, "ct", "bridge", f)));
  const out = resolve(dirname(process.env.DB_PATH ?? "./data/commander-tuner.db"), "bridge", hash.digest("hex").slice(0, 12));
  if (existsSync(join(out, "ct", "bridge", "Spectate.class"))) {
    walkerProblem = existsSync(join(out, "walkers-off.txt")) ? readFileSync(join(out, "walkers-off.txt"), "utf8") : undefined;
    return Promise.resolve(out);
  }
  const busy = compiling.get(out);
  if (busy) return busy;
  const job = compileBridge(jarPath, files, out).finally(() => compiling.delete(out));
  compiling.set(out, job);
  return job;
}

async function compileBridge(jarPath: string, files: string[], out: string): Promise<string> {
  mkdirSync(out, { recursive: true });
  const java = process.env.FORGE_JAVA || "java";
  const javac = java.endsWith("java") && java.includes("/") ? java.replace(/java$/, "javac") : "javac";
  const compile = (paths: string[]) => javacAsync(javac, ["-nowarn", "-encoding", "UTF-8", "-cp", jarPath, "-d", out, ...paths]);
  const paths = files.map((f) => join(BRIDGE_SRC, "ct", "bridge", f));
  let r = await compile(paths);
  if (r.error) throw new Error(`Couldn't run the Java compiler (javac): ${r.error.message}. Install a Java JDK (not just a JRE), e.g. Temurin 21.`);
  // Planeswalker playbooks use more of Forge's AI code than the rest of the bridge. If they don't compile against
  // this Forge version, build with a stand-in that does nothing: games run on Forge's own AI, as before.
  if (r.status !== 0 && files.includes("Robots.java")) {
    const stubDir = mkdtempSync(join(tmpdir(), "ct-walkers-"));
    const stub = join(stubDir, "Robots.java");
    writeFileSync(
      stub,
      `package ct.bridge;
final class Robots {
    static java.util.List<forge.game.spellability.SpellAbility> play(forge.ai.PlayerControllerAi c, forge.game.player.Player p, java.util.function.Supplier<java.util.List<forge.game.spellability.SpellAbility>> f) { return f.get(); }
    static Boolean keep(forge.game.player.Player p, int n) { return null; }
    static void focus(forge.game.player.Player p, forge.game.combat.Combat c) {}
}
`,
    );
    const first = (r.stderr || r.stdout).split("\n").filter((l) => /error/.test(l)).slice(0, 2).join(" ");
    r = await compile([...paths.filter((x) => !x.endsWith("Robots.java")), stub]);
    if (r.status === 0) {
      walkerProblem = `Robot plans and planeswalker playbooks are off: they didn't compile against this Forge version (${first}).`;
      console.warn(walkerProblem);
      writeFileSync(join(out, "walkers-off.txt"), walkerProblem);
    }
  }
  if (r.status !== 0) {
    rmSync(out, { recursive: true, force: true });
    throw new Error(`The game bridge didn't compile against this Forge version: ${(r.stderr || r.stdout).split("\n").filter((l) => /error/.test(l)).slice(0, 3).join(" ")}`);
  }
  return out;
}

const publicInfo = (s: Session): TableInfo => {
  const { child: _c, state: _s, listeners: _l, dir: _d, prompt: _p, ask: _a, ...info } = s;
  return info;
};

function broadcast(s: Session, event: string, data: unknown) {
  for (const l of s.listeners) {
    try {
      l(event, data);
    } catch {
      /* a closed stream */
    }
  }
}

// Plans being written right now, by deck version (and playbooks by card set), so the Play page's head start and
// the game's own start share one AI call instead of paying twice.
const planCalls: Map<string, Promise<RobotPlan | undefined>> = (g.__ctPlanCalls ??= new Map());
const bookCalls: Map<string, Promise<Map<string, Playbook>>> = (g.__ctBookCalls ??= new Map());
function planOnce(deck: { id: number; name: string; updatedAt: string }, entries: ResolvedEntry[]) {
  const key = `${deck.id}|${deck.updatedAt}`;
  let p = planCalls.get(key);
  if (!p) {
    p = robotPlan(deck, entries).finally(() => planCalls.delete(key));
    planCalls.set(key, p);
  }
  return p;
}
function booksOnce(cards: Card[]) {
  const key = cards.map((c) => c.name).sort().join("|");
  let p = bookCalls.get(key);
  if (!p) {
    p = writePlaybooks(cards).finally(() => bookCalls.delete(key));
    bookCalls.set(key, p);
  }
  return p;
}

/**
 * A head start for a game that's about to begin: writes (and stores) the AI plans for these decks and the playbooks
 * for the robots' planeswalkers, so pressing Start doesn't wait on them. deckIds: yours first, then the robots.
 * Returns at once; decks with a stored plan cost nothing.
 */
export function prepareTable(deckIds: number[]) {
  if (walkerProblem) return;
  void (async () => {
    const walkers = new Map<string, Card>();
    for (const [i, id] of deckIds.slice(0, 4).entries()) {
      const d = getDeck(getDb(), id);
      if (!d) continue;
      const a = await analyze(d.text, d.settings);
      if (a.entries.some((e) => !e.card)) continue;
      if (!storedRobotPlan(d.id, d.updatedAt)) void planOnce({ id: d.id, name: d.name, updatedAt: d.updatedAt }, a.entries).catch(() => undefined);
      if (i > 0) for (const e of a.entries) if (/planeswalker/i.test(e.card!.typeLine)) walkers.set(e.card!.name, e.card!);
    }
    if (walkers.size) void booksOnce([...walkers.values()]).catch(() => undefined);
  })().catch(() => undefined);
}

/** The play tester's opponent: 99 basic lands and no commander, so it plays a land a turn and nothing else. */
const GOLDFISH_DCK = ["[metadata]", "Name=Goldfish", "[Commander]", "[Main]", "99 Wastes", ""].join("\n");

export async function startTable(opts: { deckIds: number[]; delayMs?: number; seed?: number; play?: boolean; goldfish?: boolean; playbooks?: boolean; token?: string }): Promise<TableInfo> {
  const token = opts.token?.slice(0, 64);
  const t0 = Date.now();
  // Each step is in the app log with its time, and the Play page shows the current one.
  const stage = (what: string) => {
    console.log(`[table] ${what} (${((Date.now() - t0) / 1000).toFixed(1)} s)`);
    if (token) starting.set(token, { stage: what, at: Date.now(), started: t0 });
  };
  try {
    return await startTableSteps(opts, stage);
  } finally {
    if (token) setTimeout(() => starting.delete(token), 10_000);
  }
}

async function startTableSteps(opts: { deckIds: number[]; delayMs?: number; seed?: number; play?: boolean; goldfish?: boolean; playbooks?: boolean }, stage: (what: string) => void): Promise<TableInfo> {
  stage("Checking Forge");
  if (opts.goldfish) {
    if (opts.deckIds.length !== 1) throw new Error("Choose one deck to test.");
  } else if (opts.deckIds.length < 2 || opts.deckIds.length > 4) throw new Error("Choose 2 to 4 decks.");
  // Each game is a Java process with up to FORGE_MEMORY of RAM: keep it to two at a time.
  const running = [...tables.values()].filter((t) => t.status === "running" || t.status === "starting");
  if (running.length >= 2) throw new Error(`Two games are already running (tables ${running.map((t) => `#${t.id}`).join(", ")}). Stop one on the Games page.`);
  const st = forgeStatus();
  if (!st.ready || !st.jar || !st.dir) throw new Error(st.problem ?? "Forge is not set up.");
  const jarPath = join(st.dir, st.jar);
  stage("Compiling the game bridge (after an app update this can take a minute)");
  const classes = await within(bridgeClasses(jarPath), 240_000, "Compiling the game bridge");

  const dir = mkdtempSync(join(tmpdir(), "ct-table-"));
  const seats: TableSeat[] = [];
  const files: string[] = [];
  const names: string[] = [];
  const robotWalkers = new Map<string, Card>();
  type PlanDeck = { deck: { id: number; name: string; updatedAt: string }; entries: ResolvedEntry[] };
  const robotDecks: PlanDeck[] = [];
  let yourDeck: PlanDeck | undefined;
  for (const [i, id] of opts.deckIds.entries()) {
    const d = getDeck(getDb(), id);
    if (!d) throw new Error(`Deck ${id} no longer exists.`);
    stage(`Loading ${d.name}`);
    const a = await within(analyze(d.text, d.settings), 120_000, `Loading ${d.name} (Scryfall and Commander Spellbook)`);
    const unverified = a.entries.filter((e) => !e.card).map((e) => e.inputName);
    if (unverified.length) throw new Error(`${d.name} has unverified cards (${unverified.slice(0, 3).join(", ")}); fix them first.`);
    const file = join(dir, `seat${i + 1}.dck`);
    writeFileSync(file, toForgeDck(d.name, a.entries));
    files.push(file);
    seats.push({ seat: i + 1, deckId: id, name: d.name });
    names.push(...a.entries.map((e) => e.card!.faces?.[0]?.name ?? e.card!.name), ...a.entries.map((e) => e.card!.name));
    // Your deck gets a plan too: robots read its key cards as threats.
    if (i === 0) yourDeck = { deck: { id: d.id, name: d.name, updatedAt: d.updatedAt }, entries: a.entries };
    if (i > 0) {
      for (const e of a.entries) if (/planeswalker/i.test(e.card!.typeLine)) robotWalkers.set(e.card!.name, e.card!);
      robotDecks.push({ deck: { id: d.id, name: d.name, updatedAt: d.updatedAt }, entries: a.entries });
    }
  }

  // Robot plans (play games): a deck plan per robot deck and a playbook per planeswalker, written once by the AI and
  // stored (the Play page starts writing them as you pick the decks, see prepareTable). Writing waits at most 15 seconds; a slow or failed call starts the game with what's already stored (the
  // rest is saved for next time).
  const walkerArgs: string[] = [];
  let walkers: string | undefined;
  if (opts.play && !opts.goldfish && opts.playbooks !== false && robotDecks.length) {
    if (walkerProblem) walkers = walkerProblem;
    else {
      stage("Writing the robots' game plans (up to 15 s)");
      const cards = [...robotWalkers.values()];
      // Seat order: your deck first (threats only), then the robots.
      const planDecks = [...(yourDeck ? [yourDeck] : []), ...robotDecks];
      const stored = (): [Map<string, Playbook>, Array<RobotPlan | undefined>] => [storedPlaybooks(cards.map((c) => c.name)), planDecks.map((r) => storedRobotPlan(r.deck.id, r.deck.updatedAt))];
      const [books, plans] = await Promise.race([
        Promise.all([
          cards.length ? booksOnce(cards).catch(() => storedPlaybooks(cards.map((c) => c.name))) : Promise.resolve(new Map<string, Playbook>()),
          Promise.all(planDecks.map((r) => planOnce(r.deck, r.entries).catch(() => storedRobotPlan(r.deck.id, r.deck.updatedAt)))),
        ]),
        new Promise<ReturnType<typeof stored>>((res) => setTimeout(() => res(stored()), 15_000)),
      ]);
      if (books.size) {
        const file = join(dir, "walkers.tsv");
        playbookFile(file, books.values());
        walkerArgs.push(`-Dct.walkers=${file}`);
      }
      const offset = yourDeck ? 1 : 0;
      const planned = robotDecks.filter((_, i) => plans[i + offset]);
      if (planned.length || plans[0]) {
        const file = join(dir, "plans.tsv");
        writeFileSync(file, "");
        // A robot's player name is its deck name as written in the deck file; your seat is "You".
        const player = (r: PlanDeck) => r.deck.name.replace(/[\r\n]/g, " ").trim() || "Deck";
        if (yourDeck && plans[0]) appendThreatLines(file, "You", plans[0]);
        robotDecks.forEach((r, i) => {
          const p = plans[i + offset];
          if (!p) return;
          appendPlanFile(file, player(r), p);
          appendThreatLines(file, player(r), p);
        });
        walkerArgs.push(`-Dct.plans=${file}`);
      }
      walkers = books.size || planned.length ? "Robots follow AI game plans." : "Robot plans couldn't be written (is an AI provider set up?); robots play on Forge's own AI.";
    }
  }

  const id = (g.__ctTableSeq = (g.__ctTableSeq ?? 0) + 1);
  const session: Session = {
    id,
    mode: opts.play || opts.goldfish ? "play" : "watch",
    goldfish: opts.goldfish || undefined,
    seats,
    status: "starting",
    message: "Starting Forge",
    delayMs: opts.delayMs ?? (opts.goldfish ? 150 : opts.play ? 350 : 700),
    walkers,
    paused: false,
    startedAt: new Date().toISOString(),
    images: imagesFor(names),
    listeners: new Set(),
    dir,
  };
  tables.set(id, session);
  try {
    session.log = new TableLog(id, {
      mode: session.mode,
      goldfish: session.goldfish ?? false,
      seats: seats.map((x) => ({ seat: x.seat, deck: x.name })),
      forge: st.jar,
      app: currentVersion()?.sha,
      delayMs: session.delayMs,
      seed: opts.seed ?? null,
      robots: walkers,
      // The plans the robots follow this game, so a sent log shows what they were told.
      robotPlans: ["walkers.tsv", "plans.tsv"].map((f) => (existsSync(join(dir, f)) ? readFileSync(join(dir, f), "utf8") : "")).join("") || undefined,
    });
  } catch {
    /* no log is better than no game */
  }

  if (session.mode === "play") {
    const mine = getDeck(getDb(), opts.deckIds[0]!);
    if (mine)
      session.tracker = new PlayTracker({ deckId: mine.id, deckUpdatedAt: mine.updatedAt, goldfish: !!opts.goldfish, opponents: seats.slice(1).map((x) => x.name), startedAt: session.startedAt });
  }
  const record = (r: PlayedGame | undefined) => {
    if (!r) return;
    try {
      savePlayedGame(r);
    } catch {
      /* the game matters more than its record */
    }
  };

  stage("Starting Forge");
  const java = process.env.FORGE_JAVA || "java";
  const mem = process.env.FORGE_MEMORY || "3g";
  const child = spawn(
    java,
    [`-Xmx${mem}`, "-Djava.awt.headless=true", ...(opts.goldfish ? ["-Dct.goldfish=true"] : []), ...walkerArgs, "-Dstdout.encoding=UTF-8", "-Dfile.encoding=UTF-8", "-cp", `${jarPath}${process.platform === "win32" ? ";" : ":"}${classes}`, session.mode === "play" ? "ct.bridge.Play" : "ct.bridge.Spectate", String(session.delayMs), opts.seed === undefined ? "-" : String(opts.seed), ...files],
    { cwd: st.dir, stdio: ["pipe", "pipe", "pipe"] },
  );
  session.child = child;
  let buf = "";
  let errTail = "";
  child.stdout!.setEncoding("utf8");
  child.stdout!.on("data", (chunk: string) => {
    buf += chunk;
    let nl: number;
    while ((nl = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (!line.startsWith("CT>")) continue;
      let msg: { type: string; message?: string; winner?: string | null; player?: number; id?: number };
      try {
        msg = JSON.parse(line.slice(3));
      } catch {
        continue;
      }
      session.log?.fromForge(msg);
      if (msg.type === "state") {
        session.state = msg as unknown as TableState;
        record(session.tracker?.onState(session.state));
        if (session.status !== "running") {
          session.status = "running";
          console.log(`[table] #${session.id}: Forge is running the game.`);
          session.message = undefined;
          broadcast(session, "info", publicInfo(session));
        }
        broadcast(session, "state", msg);
      } else if (msg.type === "prompt") {
        session.prompt = msg as unknown as TablePrompt;
        broadcast(session, "prompt", msg);
      } else if (msg.type === "ask") {
        session.ask = msg as unknown as TableAsk;
        broadcast(session, "ask", msg);
      } else if (msg.type === "asked") {
        if (session.ask?.id === msg.id) session.ask = undefined;
        broadcast(session, "asked", { id: msg.id });
      } else if (msg.type === "library" || msg.type === "peek") {
        broadcast(session, msg.type, msg);
      } else if (msg.type === "warning" && session.goldfish) {
        broadcast(session, "notice", { type: "notice", message: msg.message });
      } else if (msg.type === "notice" || msg.type === "reveal") {
        broadcast(session, "notice", msg);
      } else if (msg.type === "seat") {
        session.you = msg.player;
        if (msg.player != null) session.tracker?.seat(msg.player);
        broadcast(session, "info", publicInfo(session));
      } else if (msg.type === "status") {
        session.message = msg.message;
        if (/^Rolling for first/.test(msg.message ?? "")) session.dice = msg.message;
        broadcast(session, "info", publicInfo(session));
      } else if (msg.type === "finished") {
        session.status = "finished";
        session.winner = msg.winner ?? null;
        record(session.tracker?.onFinished(session.winner));
        broadcast(session, "info", publicInfo(session));
      } else if (msg.type === "error") {
        session.status = "failed";
        session.message = msg.message;
        broadcast(session, "info", publicInfo(session));
      }
    }
  });
  child.stderr!.on("data", (c: Buffer) => {
    errTail = (errTail + c.toString()).slice(-3000);
    session.log?.stderr(c.toString());
  });
  child.on("error", (err) => {
    session.status = "failed";
    session.message = `Couldn't start Java: ${err.message}`;
    broadcast(session, "info", publicInfo(session));
  });
  child.on("close", (code) => {
    rmSync(dir, { recursive: true, force: true });
    session.log?.close(code);
    if (session.status === "running" || session.status === "starting") {
      session.status = code === 0 ? "finished" : "failed";
      if (code !== 0) session.message = `Forge stopped (exit ${code}). ${errTail.split("\n").filter((l) => /exception|error/i.test(l)).slice(-2).join(" ")}`;
    }
    broadcast(session, "info", publicInfo(session));
  });
  return publicInfo(session);
}

/** A game in progress, for the Games page. watching: browser tabs that have it open. */
export interface RunningTable extends Pick<TableInfo, "id" | "mode" | "goldfish" | "seats" | "status" | "paused" | "startedAt"> {
  turn?: number;
  watching: number;
}

export function listTables(): RunningTable[] {
  return [...tables.values()]
    .filter((t: Session) => t.status === "running" || t.status === "starting")
    .map((t: Session) => ({ id: t.id, mode: t.mode, goldfish: t.goldfish, seats: t.seats, status: t.status, paused: t.paused, startedAt: t.startedAt, turn: t.state?.turn, watching: t.listeners.size }));
}

export function getTable(id: number): (TableInfo & { state?: TableState; prompt?: TablePrompt; ask?: TableAsk }) | undefined {
  const s = tables.get(id);
  return s ? { ...publicInfo(s), state: s.state, prompt: s.prompt, ask: s.ask } : undefined;
}

export type TableAction =
  | { kind: "card"; id: number }
  | { kind: "player"; id: number }
  | { kind: "ok" }
  | { kind: "cancel" }
  /** Take back your last action (Forge's undo); end your turn. Forge's Cancel does one or the other, so these are explicit. */
  | { kind: "undo" }
  | { kind: "endturn" }
  | { kind: "concede" }
  /** End a game a robot is looping in: that player wins. */
  | { kind: "callwin"; id: number }
  | { kind: "mana"; color: "W" | "U" | "B" | "R" | "G" | "C" }
  | { kind: "answer"; id: number; value: string }
  /** Play tester only: library tools. */
  | { kind: "draw" | "peek" | "scry" | "surveil"; n: number }
  | { kind: "tutor"; id: number }
  | { kind: "shuffle" | "library" }
  /** Which steps Forge stops at for you to act (the rest pass on their own). */
  | { kind: "stops"; side: "mine" | "theirs"; phases: string[] };

export const PHASE_TYPES = ["UPKEEP", "DRAW", "MAIN1", "COMBAT_BEGIN", "COMBAT_DECLARE_ATTACKERS", "COMBAT_DECLARE_BLOCKERS", "COMBAT_DAMAGE", "COMBAT_END", "MAIN2", "END_OF_TURN"] as const;

export const TESTER_ACTIONS = ["draw", "peek", "scry", "surveil", "tutor", "shuffle", "library"] as const;

/** Your move in play mode: a click, a button, or an answer to a question. */
export function actOnTable(id: number, a: TableAction): boolean {
  const s = tables.get(id);
  const ok = sendAction(s, a);
  s?.log?.fromYou(a as unknown as { kind: string }, ok);
  return ok;
}

/** What the page reports about itself (freezes, errors), for the game's log. */
export function logFromPage(id: number, events: Array<{ kind: string; ms?: number; message?: string; ago?: number }>): boolean {
  const s = tables.get(id);
  if (!s?.log) return false;
  s.log.fromPage(events);
  return true;
}

export function tableLogName(id: number): string | undefined {
  return tables.get(id)?.log?.name;
}

function sendAction(s: Session | undefined, a: TableAction): boolean {
  if (!s || s.mode !== "play" || !s.child?.stdin?.writable || s.status !== "running") return false;
  const int = (n: unknown) => String(Math.trunc(Number(n)) || 0);
  if ((TESTER_ACTIONS as readonly string[]).includes(a.kind)) {
    if (!s.goldfish) return false;
    const arg = "n" in a ? ` ${int(a.n)}` : "id" in a ? ` ${int(a.id)}` : "";
    s.child.stdin.write(`${a.kind}${arg}\n`);
    return true;
  }
  const line =
    a.kind === "card" || a.kind === "player" || a.kind === "callwin"
      ? `${a.kind} ${int(a.id)}`
      : a.kind === "mana"
        ? `mana ${"WUBRGC".includes(a.color) ? a.color : "C"}`
        : a.kind === "stops"
          ? `stops ${a.side === "mine" ? "mine" : "theirs"} ${(Array.isArray(a.phases) ? a.phases : []).filter((x) => (PHASE_TYPES as readonly string[]).includes(x)).join(",")}`
        : a.kind === "answer"
          ? `answer ${int(a.id)} ${String(a.value).replace(/[\r\n]/g, " ").slice(0, 500)}`
          : a.kind;
  s.child.stdin.write(line + "\n");
  return true;
}

export function subscribeTable(id: number, fn: (event: string, data: unknown) => void): (() => void) | undefined {
  const s = tables.get(id);
  if (!s) return undefined;
  s.listeners.add(fn);
  fn("info", publicInfo(s));
  if (s.state) fn("state", s.state);
  if (s.prompt) fn("prompt", s.prompt);
  if (s.ask) fn("ask", s.ask);
  return () => s.listeners.delete(fn);
}

export function controlTable(id: number, cmd: { action: "pause" | "resume" | "speed" | "stop"; delayMs?: number }): TableInfo | undefined {
  const s = tables.get(id);
  if (!s) return undefined;
  const send = (line: string) => s.child?.stdin?.writable && s.child.stdin.write(line + "\n");
  s.log?.control(cmd.action, cmd.delayMs);
  if (cmd.action === "pause") {
    s.paused = true;
    send("pause");
  } else if (cmd.action === "resume") {
    s.paused = false;
    send("resume");
  } else if (cmd.action === "speed" && cmd.delayMs !== undefined) {
    s.delayMs = Math.max(0, Math.min(5000, cmd.delayMs));
    send(`speed ${s.delayMs}`);
  } else if (cmd.action === "stop") {
    send("stop");
    s.child?.kill("SIGTERM");
    s.status = "stopped";
  }
  broadcast(s, "info", publicInfo(s));
  return publicInfo(s);
}
