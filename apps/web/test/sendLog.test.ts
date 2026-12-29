import { expect, it } from "vitest";
import { summarize } from "../lib/sendLog";

it("summarizes a log into readable lines with the robot plans", () => {
  const log = [
    { t: 0, ev: "start", mode: "play", robotPlans: "key\tBot\tRhystic Study\t8\n" },
    { t: 1000, ev: "phase", turn: 3, phase: "MAIN1", active: 2 },
    { t: 2000, ev: "game", text: "Bot's Chandra uses +1: card advantage." },
    { t: 2500, ev: "prompt", message: "ignored" },
    { t: 3000, ev: "forge-error", line: "NullPointerException" },
  ]
    .map((e) => JSON.stringify(e))
    .join("\n");
  const s = summarize(log);
  expect(s).toContain("ROBOT PLANS\nkey\tBot\tRhystic Study\t8");
  expect(s).toContain("1s ===== TURN 3 (player 2) =====");
  expect(s).toContain("2s Bot's Chandra uses +1");
  expect(s).not.toContain("ignored");
  expect(s).toContain("FORGE-ERROR");
});
