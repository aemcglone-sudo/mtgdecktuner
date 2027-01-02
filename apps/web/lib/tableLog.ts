import { newLines } from "./logLines";
export { newLines };
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

/**
 * A log of every game on the table, one JSON line per event, so a game that hangs or misbehaves can be
 * looked at afterwards: what you clicked, what Forge asked for, how long Forge took to answer, turns and
 * phases, board sizes, warnings, and moments the page itself froze. Kept next to the database
 * (data/game-logs), never in git, and pruned to the newest MAX_LOGS files.
 */

const MAX_LOGS = 100;
/** A log stops growing here (a runaway loop shouldn't fill the disk); the last line says so. */
const MAX_BYTES = 25 * 1024 * 1024;
/** A click Forge hasn't answered after this long is logged as unanswered. */
const SLOW_MS = 3000;

export const logDir = () => join(dirname(resolve(process.env.DB_PATH ?? "./data/commander-tuner.db")), "game-logs");

/** Log file names: 2026-12-26T14-03-12-table3.jsonl. Anything else is refused by the download route. */
export const LOG_NAME = /^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-table\d+\.jsonl$/;

interface Card {
  id: number;
  name: string;
}
interface Player {
  id: number;
  name: string;
  hand: Card[];
  handCount?: number;
  battlefield: Card[];
  library: number;
  graveyard: Card[];
  exile: Card[];
}

export class TableLog {
  readonly name: string;
  private file: string;
  private started = Date.now();
  private bytes = 0;
  private full = false;
  /** The newest click or button press still waiting for Forge to react. */
  private pending?: { at: number; what: string; timer: ReturnType<typeof setTimeout> };
  private lastTurnPhase = "";
  private lastPrompt = "";
  /** What the prompt's two buttons said last, so a logged "ok"/"cancel" says which button it was. */
  private buttons: { ok?: string; cancel?: string } = {};
  private lastFieldTurn = -1;
  private names = new Map<number, string>();

  constructor(tableId: number, info: Record<string, unknown>) {
    const dir = logDir();
    mkdirSync(dir, { recursive: true });
    this.name = `${new Date().toISOString().slice(0, 19).replace(/:/g, "-")}-table${tableId}.jsonl`;
    this.file = join(dir, this.name);
    prune(dir);
    this.write("start", info);
  }

  private write(ev: string, data: Record<string, unknown> = {}) {
    if (this.full) return;
    const line = JSON.stringify({ t: Date.now() - this.started, at: new Date().toISOString(), ev, ...data }) + "\n";
    this.bytes += line.length;
    try {
      if (this.bytes > MAX_BYTES) {
        this.full = true;
        appendFileSync(this.file, JSON.stringify({ t: Date.now() - this.started, ev: "log-full", note: "Log size limit reached; later events are not recorded." }) + "\n");
        return;
      }
      appendFileSync(this.file, line);
    } catch {
      this.full = true; // a disk problem must never break the game
    }
  }

  /** Forge reacted (a new prompt, question or state): close the pending click with how long it took. */
  private answered(by: string) {
    if (!this.pending) return;
    clearTimeout(this.pending.timer);
    const ms = Date.now() - this.pending.at;
    if (ms >= 500) this.write("reply", { to: this.pending.what, by, ms });
    this.pending = undefined;
  }

  /** A message from the bridge (Forge's side). */
  private vitals = new Map<number, string>();
  /** Forge's game log as last sent (its newest 60 lines), to write only the lines added since. */
  private seen: string[] = [];

  fromForge(msg: { type: string; [k: string]: unknown }) {
    switch (msg.type) {
      case "state": {
        const s = msg as unknown as { turn: number; phase: string | null; activePlayer: number | null; priorityPlayer: number | null; cause: string; players: Player[]; stack: unknown[] };
        for (const p of s.players) for (const c of [...p.hand, ...p.battlefield, ...p.graveyard, ...p.exile]) this.names.set(c.id, c.name);
        // Each player's battlefield once a turn, by name, so a sent log shows what was on the table.
        if (s.turn !== this.lastFieldTurn && s.turn > 0) {
          this.lastFieldTurn = s.turn;
          this.write("field", {
            turn: s.turn,
            players: s.players.map((p) => {
              const counts = new Map<string, number>();
              for (const c of p.battlefield) counts.set(c.name, (counts.get(c.name) ?? 0) + 1);
              return { p: p.id, name: (p as Player & { name?: string }).name, cards: [...counts].map(([n, k]) => (k > 1 ? `${n} x${k}` : n)) };
            }),
          });
        }
        const tp = `${s.turn}|${s.phase}|${s.activePlayer}`;
        if (tp !== this.lastTurnPhase) {
          this.lastTurnPhase = tp;
          this.write("phase", {
            turn: s.turn,
            phase: s.phase,
            active: s.activePlayer,
            board: s.players.map((p) => ({ p: p.id, hand: p.handCount ?? p.hand.length, field: p.battlefield.length, lib: p.library, gy: p.graveyard.length })),
            stack: s.stack.length,
            kb: Math.round(JSON.stringify(msg).length / 1024),
          });
        }
        // Life, poison and loss changes, and Forge's own lines on why someone lost or what an attack cost.
        const s2 = s as unknown as { players: Array<Player & { life: number; poison?: number; lost?: boolean }>; log?: string[] };
        for (const p of s2.players) {
          const now = `${p.life}|${p.poison ?? 0}|${p.lost ? 1 : 0}`;
          const was = this.vitals.get(p.id);
          if (was !== now) {
            this.vitals.set(p.id, now);
            if (was !== undefined) this.write("life", { p: p.id, name: p.name, life: p.life, poison: p.poison || undefined, lost: p.lost || undefined });
          }
        }
        // Every new line of Forge's game log, for every player: casts, land plays, attacks, triggers, losses.
        for (const l of newLines(this.seen, s2.log ?? [])) this.write("game", { text: l });
        this.seen = s2.log ?? this.seen;
        this.answered("state");
        break;
      }
      case "prompt": {
        const p = msg as unknown as { seq: number; message: string; actionable: number[]; selectable: number[]; targets: number[]; players: number[]; ok: { label: string; enabled: boolean }; cancel: { label: string; enabled: boolean } };
        const key = `${p.message}|${p.actionable.length}|${p.selectable.length}|${p.targets.length}`;
        this.answered("prompt");
        this.buttons = { ok: p.ok.enabled ? p.ok.label : undefined, cancel: p.cancel.enabled ? p.cancel.label : undefined };
        if (key === this.lastPrompt) break;
        this.lastPrompt = key;
        this.write("prompt", {
          seq: p.seq,
          message: p.message,
          playable: p.actionable.length,
          pick: p.selectable.length + p.targets.length,
          players: p.players.length,
          ok: p.ok.enabled ? p.ok.label : undefined,
          cancel: p.cancel.enabled ? p.cancel.label : undefined,
        });
        break;
      }
      case "ask": {
        const a = msg as unknown as { id: number; kind: string; title: string; options?: unknown[] };
        this.answered("ask");
        this.write("ask", { id: a.id, kind: a.kind, title: a.title, options: a.options?.length });
        break;
      }
      case "asked":
        this.write("asked", { id: msg.id });
        break;
      case "warning":
      case "notice":
      case "status":
      case "error":
        this.write(msg.type, { message: msg.message });
        break;
      case "finished":
        this.write("finished", { winner: msg.winner ?? null });
        break;
      case "seat":
        this.write("seat", { you: msg.player });
        break;
      case "stall": {
        // A robot silent for over a minute: where Forge's game threads are stuck (for a sent log).
        const stacks = Array.isArray(msg.stacks) ? (msg.stacks as unknown[]).map((x) => String(x).slice(0, 6000)).slice(0, 8) : [];
        this.write("stall", { who: msg.who, seconds: msg.seconds, stacks });
        break;
      }
    }
  }

  /** Your click or button, and whether it reached Forge. */
  fromYou(a: { kind: string; id?: unknown; [k: string]: unknown }, delivered: boolean) {
    const id = typeof a.id === "number" ? a.id : Number(a.id);
    const button = a.kind === "ok" || a.kind === "cancel" ? this.buttons[a.kind] : undefined;
    const what =
      a.kind === "card" ? `card ${id} ${this.names.get(id) ?? "?"}` : a.kind === "player" ? `player ${id}` : button && button !== "OK" ? `${a.kind} (${button})` : button === undefined && (a.kind === "ok" || a.kind === "cancel") ? `${a.kind} (button off)` : a.kind;
    const extra = Object.fromEntries(Object.entries(a).filter(([k]) => k !== "kind" && k !== "id"));
    this.write("you", { what, ...(Object.keys(extra).length ? extra : {}), ...(delivered ? {} : { delivered: false }) });
    // Settings (which phases to stop in) get no answer from Forge; everything else should.
    if (!delivered || a.kind === "stops") return;
    if (this.pending) clearTimeout(this.pending.timer);
    const at = Date.now();
    this.pending = {
      at,
      what,
      // Forge sends nothing at all when a click doesn't fit what it's waiting for: record that.
      timer: setTimeout(() => {
        if (this.pending?.at !== at) return;
        this.write("no-reply", { to: what, after: SLOW_MS, waitingFor: this.lastPrompt.split("|")[0] || undefined });
      }, SLOW_MS),
    };
  }

  /** Pause, resume, speed and stop, from the table's controls or the Games page. */
  control(action: string, delayMs?: number) {
    this.write("control", { action, ...(delayMs !== undefined ? { delayMs } : {}) });
  }

  /** What the page reports: moments it froze, and its own errors. */
  fromPage(events: Array<{ kind: string; ms?: number; message?: string; ago?: number }>) {
    for (const e of events.slice(0, 50)) {
      if (e.kind === "freeze") this.write("page-freeze", { ms: Math.round(Number(e.ms) || 0), ago: Math.round(Number(e.ago) || 0) });
      else if (e.kind === "error") this.write("page-error", { message: String(e.message ?? "").slice(0, 500) });
      else if (e.kind === "coach") this.write("coach", { message: String(e.message ?? "").slice(0, 1500) });
      else if (e.kind === "hidden-card") this.write("page-hidden-card", { detail: String(e.message ?? "").slice(0, 500) });
    }
  }

  /** Forge's own error output (Java exceptions). */
  stderr(text: string) {
    for (const line of text.split("\n")) if (/exception|error|caused by/i.test(line)) this.write("forge-error", { line: line.trim().slice(0, 500) });
  }

  close(code: number | null) {
    if (this.pending) clearTimeout(this.pending.timer);
    this.write("end", { code });
  }
}

function prune(dir: string) {
  try {
    const files = readdirSync(dir).filter((f) => LOG_NAME.test(f)).sort();
    for (const f of files.slice(0, Math.max(0, files.length - MAX_LOGS + 1))) rmSync(join(dir, f), { force: true });
  } catch {
    /* nothing to prune */
  }
}

/** The saved logs, newest first, for the Games page. */
export function listLogs(): Array<{ name: string; bytes: number; modified: string; table: number }> {
  const dir = logDir();
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => LOG_NAME.test(f))
    .sort()
    .reverse()
    .map((name) => {
      const st = statSync(join(dir, name));
      return { name, bytes: st.size, modified: st.mtime.toISOString(), table: Number(name.match(/table(\d+)/)![1]) };
    });
}

export function readLog(name: string): string | undefined {
  if (!LOG_NAME.test(name)) return undefined;
  const f = join(logDir(), name);
  return existsSync(f) ? readFileSync(f, "utf8") : undefined;
}

