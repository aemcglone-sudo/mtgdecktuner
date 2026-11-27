import { describe, expect, it } from "vitest";
import { forgeCardName, parseForgeOutput, toForgeDck, winRateInterval } from "../src/index";
import { card, resolveText } from "./helpers";

// Lines copied from a real Forge 4-player Commander run (`sim -f Commander -n 3 -c 300`).
const LOG = `Ai(1)-HeiBai-User vs Ai(2)-Seluma-Sample vs Ai(3)-HeiBai-Built vs Ai(4)-Seluma-Built - 3 games of Commander
Turn: Turn 1 (Ai(2)-Seluma-Sample)
Turn: Turn 2 (Ai(3)-HeiBai-Built)
Game Outcome: Ai(3)-HeiBai-Built has lost because life total reached 0
Turn: Turn 27 (Ai(4)-Seluma-Built)
Game Outcome: Ai(2)-Seluma-Sample has lost because life total reached 0
Game Outcome: Ai(4)-Seluma-Built has lost because life total reached 0
Game Outcome: Ai(1)-HeiBai-User has won because all opponents have lost

Game Result: Game 1 ended in 70455 ms. Ai(1)-HeiBai-User has won!

Turn: Turn 1 (Ai(1)-HeiBai-User)
Game Outcome: Turn 30
Game Outcome: Ai(4)-Seluma-Built has won because all opponents have lost

Game Result: Game 2 ended in 10696 ms. Ai(4)-Seluma-Built has won!
Turn: Turn 41 (Ai(1)-HeiBai-User)
Stopping slow match as draw

Game Result: Game 3 ended in a Draw! Took 300004 ms.
`;

describe("Forge integration", () => {
  it("parses winners, draws, timeouts, turns and eliminations", () => {
    const r = parseForgeOutput(LOG, 4);
    expect(r.games.map((g) => g.winnerSeat)).toEqual([1, 4, null]);
    expect(r.wins).toEqual([1, 0, 0, 1]);
    expect(r.draws).toBe(1);
    expect(r.timeouts).toBe(1);
    expect(r.games.map((g) => g.turns)).toEqual([27, 30, 41]);
    expect(r.games[0]!.losses).toEqual([
      { seat: 3, reason: "life total reached 0" },
      { seat: 2, reason: "life total reached 0" },
      { seat: 4, reason: "life total reached 0" },
    ]);
    expect(r.games[1]!.losses).toEqual([]);
  });
  it("reports decks Forge could not load", () => {
    const r = parseForgeOutput("Could not load deck - x.dck, match cannot start", 4);
    expect(r.errors).toEqual(["Could not load deck - x.dck, match cannot start"]);
    expect(r.games).toEqual([]);
  });
  it("writes .dck with commander and main sections, front-face names for double-faced cards", async () => {
    const entries = await resolveText("1 Seluma, Light of Aysen\n\n1 Archangel Avacyn\n1 Fire // Ice\n28 Plains");
    const dck = toForgeDck("Seluma Test", entries);
    expect(dck).toBe("[metadata]\nName=Seluma Test\n[Commander]\n1 Seluma, Light of Aysen\n[Main]\n1 Archangel Avacyn\n1 Fire // Ice\n28 Plains\n");
    expect(forgeCardName(card("Delver of Secrets"))).toBe("Delver of Secrets");
  });
  it("gives an honest interval for small samples", () => {
    const w = winRateInterval(5, 8);
    expect(w.rate).toBeCloseTo(0.625);
    expect(w.low).toBeLessThan(0.35);
    expect(w.high).toBeGreaterThan(0.85);
  });
});
