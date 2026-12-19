import { describe, expect, it } from "vitest";
import { type Fighter, adviseAttack, adviseBlock, fight } from "../src";

let n = 1;
const f = (name: string, power: number, toughness: number, keywords: string[] = [], extra: Partial<Fighter> = {}): Fighter => ({ id: n++, name, power, toughness, keywords, ...extra });

describe("fight", () => {
  it("first strike kills before taking damage", () => {
    expect(fight(f("Knight", 2, 2, ["First Strike"]), f("Bear", 2, 2))).toEqual({ attackerDies: false, blockerDies: true });
  });
  it("deathtouch kills anything that isn't indestructible", () => {
    expect(fight(f("Big", 6, 6), f("Snake", 1, 1, ["Deathtouch"]))).toEqual({ attackerDies: true, blockerDies: true });
    expect(fight(f("God", 6, 6, ["Indestructible"]), f("Snake", 1, 1, ["Deathtouch"]))).toEqual({ attackerDies: false, blockerDies: true });
  });
});

describe("adviseAttack", () => {
  it("sends fliers past ground blockers and holds what would die", () => {
    const bird = f("Serra Angel", 4, 4, ["Flying", "Vigilance"]);
    const bear = f("Grizzly Bears", 2, 2);
    const a = adviseAttack({ attackers: [bird, bear], others: [], myLife: 40, opponents: [{ id: 100, name: "Bob", life: 40, creatures: [f("Hill Giant", 3, 3)] }] });
    expect(a.attack.map((x) => x.name)).toEqual(["Serra Angel"]);
    expect(a.hold.map((x) => x.name)).toEqual(["Grizzly Bears"]);
    expect(a.attack[0]!.why).toMatch(/flying/);
  });

  it("finds lethal through blockers", () => {
    const a = adviseAttack({
      attackers: [f("A", 5, 5), f("B", 5, 5), f("C", 5, 5)],
      others: [],
      myLife: 40,
      opponents: [{ id: 100, name: "Bob", life: 9, creatures: [f("Wall", 0, 6)] }, { id: 101, name: "Cy", life: 40, creatures: [] }],
    });
    expect(a.lethal).toBe(true);
    expect(a.target?.name).toBe("Bob");
  });

  it("sees lethal commander damage", () => {
    const cmd = f("Kaalia of the Vast", 2, 2, ["Flying"], { commander: true });
    const a = adviseAttack({ attackers: [cmd], others: [], myLife: 40, opponents: [{ id: 100, name: "Bob", life: 30, creatures: [f("Bear", 2, 2)], commanderDamage: { "Kaalia of the Vast": 19 } }] });
    expect(a.lethal).toBe(true);
    expect(a.headline).toMatch(/commander damage/);
  });

  it("keeps blockers home when the crack-back is lethal", () => {
    const a = adviseAttack({ attackers: [f("Wall-ish", 1, 5), f("Flier", 3, 1, ["Flying"])], others: [], myLife: 6, opponents: [{ id: 100, name: "Bob", life: 40, creatures: [f("Giant", 7, 7, [], { tapped: true })] }] });
    expect(a.hold.some((h) => /Keep it home/.test(h.why))).toBe(true);
  });
});

describe("adviseAttack swarm", () => {
  it("sends cheap creatures when they outnumber the blockers", () => {
    const team = [f("Goblin Warchief", 2, 2, ["Haste"]), f("Siege-Gang", 2, 2), f("Goblin Token", 1, 1, [], { token: true }), f("Goblin Token", 1, 1, [], { token: true })];
    const a = adviseAttack({ attackers: team, others: [], myLife: 38, opponents: [{ id: 100, name: "Bob", life: 38, creatures: [f("Lyra", 6, 6, ["Flying", "First Strike", "Lifelink"])] }] });
    expect(a.attack).toHaveLength(4);
    expect(a.attack[0]!.why).toMatch(/Swarm/);
  });

  it("doesn't swarm one creature into one blocker", () => {
    const a = adviseAttack({ attackers: [f("Bear", 2, 2)], others: [], myLife: 40, opponents: [{ id: 100, name: "Bob", life: 40, creatures: [f("Giant", 5, 5)] }] });
    expect(a.attack).toHaveLength(0);
  });
});

describe("adviseBlock", () => {
  it("eats, trades and lets small hits through", () => {
    const b = adviseBlock({
      attackers: [f("Bear", 2, 2), f("Dragon", 5, 5, ["Flying"])],
      blockers: [f("Wall of Stone", 0, 8), f("Giant", 3, 3)],
      myLife: 30,
    });
    const giantBlock = b.blocks.find((x) => x.blocker.name === "Giant");
    expect(giantBlock?.attacker.name).toBe("Bear");
    expect(giantBlock?.kind).toBe("eat");
    expect(b.through.map((x) => x.attacker.name)).toEqual(["Dragon"]);
  });

  it("chumps when the damage would kill you", () => {
    const b = adviseBlock({ attackers: [f("Colossus", 10, 10)], blockers: [f("Squirrel", 1, 1, [], { token: true })], myLife: 8 });
    expect(b.blocks[0]?.kind).toBe("chump");
    expect(b.lifeAfter).toBe(8);
  });

  it("blocks to save the most life when the attack is lethal anyway", () => {
    const goblins = Array.from({ length: 12 }, () => f("Goblin Token", 1, 1, [], { token: true }));
    const b = adviseBlock({
      attackers: [f("Krenko, Mob Boss", 3, 3, [], { commander: true }), f("Ringleader", 2, 2), f("Prospector", 1, 1), ...goblins],
      blockers: [f("Isshin", 3, 4), f("Kaalia of the Vast", 2, 2, ["Flying"], { commander: true })],
      myLife: 10,
    });
    expect(b.dead).toBe(true);
    expect(b.damage).toBe(13);
    expect(b.blocks.map((x) => x.attacker.name).sort()).toEqual(["Krenko, Mob Boss", "Ringleader"]);
    expect(b.through.find((t) => t.attacker.name === "Goblin Token")?.count).toBe(12);
    expect(b.headline).toMatch(/lethal whatever you do/);
  });

  it("doesn't send a 0-power creature", () => {
    const a = adviseAttack({ attackers: [f("Chirurgeon", 0, 2), f("Grenzo", 2, 2)], others: [], myLife: 40, opponents: [{ id: 100, name: "Bob", life: 40, creatures: [] }] });
    expect(a.attack.map((x) => x.name)).toEqual(["Grenzo"]);
    expect(a.hold[0]?.why).toMatch(/no power/);
  });
});
