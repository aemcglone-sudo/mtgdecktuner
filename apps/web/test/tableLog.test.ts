import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

describe("TableLog", () => {
  it("records life changes, losses and attack taxes once each", async () => {
    process.env.DB_PATH = join(mkdtempSync(join(tmpdir(), "tl-")), "x.db");
    const { TableLog, logDir } = await import("../lib/tableLog");
    const log = new TableLog(7, {});
    const player = (life: number, lost = false) => ({ id: 0, name: "You", life, lost, hand: [], battlefield: [], graveyard: [], exile: [], library: 50 });
    const state = (life: number, lines: string[], lost = false) => ({ type: "state", turn: 5, phase: "Combat damage", activePlayer: 1, priorityPlayer: 1, cause: "x", stack: [], players: [player(life, lost)], log: lines });
    log.fromForge(state(22, []));
    log.fromForge(state(16, ["Ygra paid {2} to attack You with 1 creature (Ghostly Prison)."]));
    log.fromForge(state(16, ["Ygra paid {2} to attack You with 1 creature (Ghostly Prison).", "You lost the game: took 21 combat damage from Ygra, Eater of All (21 from one commander is lethal)."], true));
    log.fromPage([{ kind: "coach", message: "Turn 16: cast Bog Knight" }]);
    const events = readFileSync(join(logDir(), log.name), "utf8").trim().split("\n").map((l) => JSON.parse(l));
    const life = events.filter((e) => e.ev === "life");
    const game = events.filter((e) => e.ev === "game");
    expect(life).toHaveLength(2);
    expect(events.find((e) => e.ev === "coach")?.message).toBe("Turn 16: cast Bog Knight");
    expect(game.map((e) => e.text)).toEqual([expect.stringMatching(/paid \{2\}/), expect.stringMatching(/lost the game: took 21/)]);
  });
});
