import { describe, expect, it } from "vitest";
import { type AdviceCard, adviseKeep, adviseShock, atLeast, canPay, extraLandPlays, entersTapped, castBlocker, manaSources, parseCost, retraceCards, planOpening, recommendPlays } from "../src";

const C = (name: string, manaCost: string, typeLine: string, extra: Partial<AdviceCard> = {}): AdviceCard => ({
  name, manaCost, typeLine, mv: (manaCost.match(/\{(\d+)\}/)?.[1] ? Number(manaCost.match(/\{(\d+)\}/)![1]) : 0) + (manaCost.match(/\{[WUBRG]\}/g)?.length ?? 0),
  oracleText: "", producedMana: [], roles: [], ...extra,
});
const cards = new Map(
  [
    C("Forest", "", "Basic Land — Forest", { producedMana: ["G"], roles: ["land"] }),
    C("Island", "", "Basic Land — Island", { producedMana: ["U"], roles: ["land"] }),
    C("Thornwood Falls", "", "Land — Forest Island", { producedMana: ["G", "U"], oracleText: "Thornwood Falls enters the battlefield tapped.\nWhen Thornwood Falls enters, you gain 1 life.", roles: ["land"] }),
    C("Arcane Signet", "{2}", "Artifact", { producedMana: ["W", "U", "B", "R", "G"], oracleText: "{T}: Add one mana of any color in your commander's color identity.", roles: ["ramp"] }),
    C("Sol Ring", "{1}", "Artifact", { producedMana: ["C"], oracleText: "{T}: Add {C}{C}.", roles: ["ramp"] }),
    C("Llanowar Elves", "{G}", "Creature — Elf Druid", { producedMana: ["G"], oracleText: "{T}: Add {G}.", roles: ["ramp"] }),
    C("Kinnan, Bonder Prodigy", "{G}{U}", "Legendary Creature — Human Druid"),
    C("Counterspell", "{U}{U}", "Instant", { oracleText: "Counter target spell." }),
    C("Swords to Plowshares", "{W}", "Instant", { roles: ["removal"] }),
    C("Rhystic Study", "{2}{U}", "Enchantment", { roles: ["draw"] }),
    C("Azusa, Lost but Seeking", "{2}{G}", "Legendary Creature — Human Monk", { oracleText: "You may play two additional lands on each of your turns." }),
    C("Exploration", "{G}", "Enchantment", { oracleText: "You may play an additional land on each of your turns." }),
    C("Muad'Dib, Prophet Foretold", "{G}{U}{R}", "Legendary Creature — Human Noble Warrior", { oracleText: "Landfall — Whenever a land you control enters, you may mill a card." }),
    C("Mountain", "", "Basic Land — Mountain", { producedMana: ["R"], roles: ["land"] }),
    C("Steam Vents", "", "Land — Island Mountain", { producedMana: ["U", "R"], oracleText: "({T}: Add {U} or {R}.)\nAs Steam Vents enters, you may pay 2 life. If you don't, it enters tapped.", roles: ["land"] }),
    C("Sabotender", "{1}{R}", "Creature — Plant", { oracleText: "Reach\nLandfall — Whenever a land you control enters, this creature deals 1 damage to each opponent." }),
    C("Craterhoof Behemoth", "{5}{G}{G}{G}", "Creature — Beast", { roles: ["wincon"] }),
  ].map((c) => [c.name, c]),
);

describe("play advice", () => {
  it("parses costs and pays them with the right colors", () => {
    expect(parseCost("{2}{U}{U}")).toEqual({ generic: 2, pips: { U: 2 }, hybrid: [] });
    expect(canPay(parseCost("{U}{U}"), [{ colors: ["U"], amount: 1 }, { colors: ["G"], amount: 1 }])).toBe(false);
    expect(canPay(parseCost("{1}{U}"), [{ colors: ["G", "U"], amount: 1 }, { colors: ["G"], amount: 1 }])).toBe(true);
    expect(canPay(parseCost("{G}{U}"), [{ colors: ["G", "U"], amount: 1 }, { colors: ["U"], amount: 1 }])).toBe(true);
    expect(entersTapped(cards.get("Thornwood Falls")!)).toBe(true);
  });

  it("turn 1: plays the untapped land that lets the elf come down", () => {
    const a = recommendPlays({ turn: 1, hand: ["Thornwood Falls", "Forest", "Llanowar Elves", "Counterspell"], battlefield: [], command: [{ name: "Kinnan, Bonder Prodigy" }], landPlayed: false }, cards, ["G", "U"]);
    expect(a.land?.name).toBe("Forest");
    expect(a.casts.map((c) => c.name)).toEqual(["Llanowar Elves"]);
    expect(a.hold.map((h) => h.name)).toEqual(["Counterspell"]);
  });

  it("plays the tapped land when the mana isn't needed this turn", () => {
    const a = recommendPlays({ turn: 1, hand: ["Thornwood Falls", "Forest", "Craterhoof Behemoth"], battlefield: [], command: [], landPlayed: false }, cards, ["G", "U"]);
    expect(a.land?.name).toBe("Thornwood Falls");
    expect(a.casts).toEqual([]);
    expect(a.waiting[0]!.why).toMatch(/costs 8/);
  });

  const b0 = () => recommendPlays({ turn: 1, hand: [], battlefield: [{ name: "Forest" }], command: [], landPlayed: true }, cards, ["G"]);
  it("Sol Ring first, then more with its mana; commander when it can", () => {
    const a = recommendPlays({ turn: 2, hand: ["Island", "Sol Ring", "Arcane Signet"], battlefield: [{ name: "Forest" }], command: [{ name: "Kinnan, Bonder Prodigy" }], landPlayed: false }, cards, ["G", "U"]);
    expect(a.land?.name).toBe("Island");
    expect(a.casts[0]!.name).toBe("Sol Ring");
    expect(a.casts.map((c) => c.name)).toContain("Arcane Signet");
    // Sol Ring, Signet and Kinnan cost 5: every source gets tapped.
    expect(a.casts.map((c) => c.name)).toEqual(["Sol Ring", "Arcane Signet", "Kinnan, Bonder Prodigy"]);
    expect([...a.tap].sort()).toEqual(["Arcane Signet", "Forest", "Island", "Sol Ring"]);
    // Sol Ring alone off two lands: only one land is tapped.
    const one = recommendPlays({ turn: 2, hand: ["Sol Ring"], battlefield: [{ name: "Forest" }, { name: "Island" }], command: [], landPlayed: true }, cards, ["G", "U"]);
    expect(one.tap).toHaveLength(1);
    expect(b0().tap).toEqual([]);
    const b = recommendPlays({ turn: 3, hand: ["Rhystic Study"], battlefield: [{ name: "Forest" }, { name: "Island" }], command: [{ name: "Kinnan, Bonder Prodigy" }], landPlayed: true }, cards, ["G", "U"]);
    expect(b.casts.map((c) => c.name)).toEqual(["Kinnan, Bonder Prodigy"]);
    expect(b.casts[0]!.fromCommand).toBe(true);
  });

  it("respects what the engine says is playable, and tapped or sick sources", () => {
    const a = recommendPlays({ turn: 2, hand: ["Llanowar Elves"], battlefield: [{ name: "Forest", tapped: true }], command: [], landPlayed: true }, cards, ["G"]);
    expect(a.casts).toEqual([]);
    expect(a.summary).toMatch(/pass/i);
    const b = recommendPlays({ turn: 2, hand: ["Llanowar Elves", "Forest"], battlefield: [], command: [], landPlayed: false, playable: ["Forest"] }, cards, ["G"]);
    expect(b.casts).toEqual([]);
  });

  it("plans the opening turns", () => {
    const p = planOpening(["Forest", "Island", "Thornwood Falls", "Llanowar Elves", "Arcane Signet", "Rhystic Study", "Counterspell"], ["Kinnan, Bonder Prodigy"], cards, ["G", "U"]);
    expect(p).toHaveLength(3);
    expect(p[0]!.summary).toMatch(/Llanowar Elves/);
    expect(p.map((x) => x.summary).join(" ")).toMatch(/Kinnan/);
  });

  it("keep or mulligan, with reasons", () => {
    // Library: 38 lands in 92 cards.
    const library = [...Array(19).fill("Forest"), ...Array(19).fill("Island"), ...Array(54).fill("Craterhoof Behemoth")];
    const good = adviseKeep({ hand: ["Forest", "Island", "Forest", "Llanowar Elves", "Rhystic Study", "Craterhoof Behemoth", "Sol Ring"], library, command: ["Kinnan, Bonder Prodigy"], mulligans: 0 }, cards, ["G", "U"]);
    expect(good.headline).toBe("Keep");
    expect(good.reasons[0]!.tone).toBe("good");
    expect(good.reasons.map((r) => r.text).join(" ")).toMatch(/Kinnan, Bonder Prodigy comes down by turn 3/);
    expect(good.plan).toHaveLength(3);

    const bad = adviseKeep({ hand: ["Forest", "Craterhoof Behemoth", "Craterhoof Behemoth", "Rhystic Study", "Counterspell", "Swords to Plowshares", "Kinnan, Bonder Prodigy"], library, command: [], mulligans: 0 }, cards, ["G", "U"]);
    expect(bad.keep).toBe(false);
    expect(bad.reasons[0]!.text).toMatch(/Only 1 land/);
    expect(bad.reasons.map((r) => r.text).join(" ")).toMatch(/first mulligan is free/);

    // Two lands, no ramp: mulligan for free; after a mulligan it's closer.
    const two = ["Forest", "Island", "Rhystic Study", "Craterhoof Behemoth", "Craterhoof Behemoth", "Craterhoof Behemoth", "Swords to Plowshares"];
    expect(adviseKeep({ hand: two, library, command: [], mulligans: 0 }, cards, ["G", "U"]).keep).toBe(false);
    expect(adviseKeep({ hand: two, library, command: [], mulligans: 1, toBottom: 0, onPlay: false }, cards, ["G", "U"]).reasons.some((r) => /3rd land by turn 3/.test(r.text))).toBe(true);
  });

  it("ramp that needs a missing color doesn't count as a source of it", () => {
    const library = Array(90).fill("Island");
    const a = adviseKeep({ hand: ["Island", "Island", "Island", "Llanowar Elves", "Rhystic Study", "Counterspell", "Kinnan, Bonder Prodigy"], library, command: [], mulligans: 0 }, cards, ["G", "U"]);
    expect(a.reasons.map((r) => r.text).join(" ")).toMatch(/No source of \{G\}/);
  });

  it("plays the top of the library when an effect allows it", () => {
    const a = recommendPlays({ turn: 3, hand: ["Craterhoof Behemoth"], battlefield: [{ name: "Forest" }, { name: "Island" }], command: [], landPlayed: false, top: "Forest" }, cards, ["G", "U"]);
    expect(a.land).toEqual(expect.objectContaining({ name: "Forest", fromTop: true }));
    expect(a.summary).toMatch(/Play Forest from the top of your library/);
    const b = recommendPlays({ turn: 3, hand: ["Forest"], battlefield: [{ name: "Forest" }, { name: "Island" }, { name: "Island" }], command: [], landPlayed: true, top: "Rhystic Study" }, cards, ["G", "U"]);
    expect(b.casts[0]).toEqual(expect.objectContaining({ name: "Rhystic Study", fromTop: true }));
  });

  it("plays cards from exile (Rocco, Light Up the Stage) before they expire", () => {
    // An exiled land goes before the same land in hand, and the summary says where it comes from.
    const a = recommendPlays({ turn: 3, hand: ["Island", "Craterhoof Behemoth"], battlefield: [{ name: "Forest" }, { name: "Island" }], command: [], landPlayed: false, exile: ["Forest"] }, cards, ["G", "U"]);
    expect(a.land).toEqual(expect.objectContaining({ name: "Forest", fromExile: true }));
    expect(a.summary).toMatch(/Play Forest from exile/);
    expect(a.land!.why).toMatch(/land in your hand keeps/);
    // The same land in hand and in exile: the exiled copy is the one to play.
    const d = recommendPlays({ turn: 3, hand: ["Forest", "Craterhoof Behemoth"], battlefield: [{ name: "Forest" }, { name: "Island" }], command: [], landPlayed: false, exile: ["Forest"] }, cards, ["G", "U"]);
    expect(d.land).toEqual(expect.objectContaining({ name: "Forest", fromExile: true }));
    // An exiled spell is cast like one in hand, flagged, with a reminder that it won't stay.
    const b = recommendPlays({ turn: 3, hand: ["Forest"], battlefield: [{ name: "Forest" }, { name: "Island" }, { name: "Island" }], command: [], landPlayed: true, exile: ["Rhystic Study"] }, cards, ["G", "U"]);
    expect(b.casts[0]).toEqual(expect.objectContaining({ name: "Rhystic Study", fromExile: true }));
    expect(b.casts[0]!.why).toMatch(/in exile/);
    expect(b.summary).toMatch(/cast Rhystic Study from exile/i);
    // Given the choice, the exiled card goes first: the one in hand keeps.
    const c = recommendPlays({ turn: 4, hand: ["Arcane Signet"], battlefield: [{ name: "Forest" }, { name: "Island" }], command: [], landPlayed: true, exile: ["Kinnan, Bonder Prodigy"] }, cards, ["G", "U"]);
    expect(c.casts.map((x) => x.name)).toEqual(["Kinnan, Bonder Prodigy"]);
  });

  it("extra land drops: from the battlefield, from the rules engine, and after casting Azusa", () => {
    expect(extraLandPlays(cards.get("Azusa, Lost but Seeking"))).toBe(2);
    expect(extraLandPlays(cards.get("Exploration"))).toBe(1);
    // Exploration out: two lands this turn.
    const a = recommendPlays({ turn: 3, hand: ["Forest", "Island", "Rhystic Study"], battlefield: [{ name: "Exploration" }, { name: "Forest" }], command: [], landPlayed: false }, cards, ["G", "U"]);
    expect(a.lands.map((l) => l.name).sort()).toEqual(["Forest", "Island"]);
    expect(a.casts.map((c) => c.name)).toEqual(["Rhystic Study"]);
    // Forge says 3 plays allowed, 1 used: two more.
    const b = recommendPlays({ turn: 5, hand: ["Forest", "Island", "Forest"], battlefield: [{ name: "Forest" }], command: [], landPlayed: true, landsPlayed: 1, maxLandPlays: 3 }, cards, ["G", "U"]);
    expect(b.lands).toHaveLength(2);
    expect(b.lands[0]!.why).toMatch(/2nd land this turn/);
    // Cast Azusa, then play two more lands.
    const c = recommendPlays({ turn: 3, hand: ["Forest", "Island", "Forest", "Island"], battlefield: [{ name: "Forest" }, { name: "Island" }], command: [{ name: "Azusa, Lost but Seeking" }], landPlayed: false }, cards, ["G", "U"]);
    expect(c.casts.map((x) => x.name)).toEqual(["Azusa, Lost but Seeking"]);
    expect(c.lands).toHaveLength(3);
    expect(c.lands.filter((l) => l.afterCasts)).toHaveLength(2);
    expect(c.summary).toMatch(/then play .* and .* \(extra lands from Azusa, Lost but Seeking\)/);
  });

  it("after Azusa, lands the engine doesn't allow yet are still suggested", () => {
    const a = recommendPlays({ turn: 4, hand: ["Forest", "Island"], battlefield: [{ name: "Forest" }, { name: "Island" }, { name: "Forest" }], command: [{ name: "Azusa, Lost but Seeking" }], landPlayed: true, landsPlayed: 1, maxLandPlays: 1, playable: ["Azusa, Lost but Seeking"] }, cards, ["G", "U"]);
    expect(a.casts.map((x) => x.name)).toEqual(["Azusa, Lost but Seeking"]);
    expect(a.lands.map((l) => l.afterCasts)).toEqual([true, true]);
  });

  it("names landfall triggers", () => {
    const a = recommendPlays({ turn: 4, hand: ["Forest"], battlefield: [{ name: "Muad'Dib, Prophet Foretold" }], command: [], landPlayed: false }, cards, ["G", "U", "R"]);
    expect(a.land!.why).toMatch(/Landfall: triggers Muad'Dib/);
  });

  it("hypergeometric odds", () => {
    expect(atLeast(0, 3, 10, 90)).toBe(1);
    expect(atLeast(1, 1, 38, 92)).toBeCloseTo(38 / 92, 6);
    expect(atLeast(2, 2, 38, 92)).toBeCloseTo((38 / 92) * (37 / 91), 6);
  });

  it("casts a landfall creature before the land when the mana is already there", () => {
    const a = recommendPlays({ turn: 3, hand: ["Mountain", "Sabotender"], battlefield: [{ name: "Mountain" }, { name: "Forest" }], command: [], landPlayed: false }, cards, ["G", "R"]);
    expect(a.casts.map((c) => c.name)).toEqual(["Sabotender"]);
    expect(a.lands[0]).toEqual(expect.objectContaining({ name: "Mountain", afterCast: "Sabotender" }));
    expect(a.summary).toMatch(/^Cast Sabotender, then play Mountain \(landfall\)/);
    // Without the mana for it yet, the land still comes first.
    const b = recommendPlays({ turn: 2, hand: ["Mountain", "Sabotender"], battlefield: [{ name: "Forest" }], command: [], landPlayed: false }, cards, ["G", "R"]);
    expect(b.lands[0]!.afterCast).toBeUndefined();
    expect(b.summary).toMatch(/^Play Mountain, then cast Sabotender/);
  });

  it("shocklands: pay only when the untapped land is used this turn", () => {
    const t1 = adviseShock("Steam Vents", { turn: 1, hand: ["Steam Vents", "Forest", "Sabotender"], battlefield: [], command: [], landPlayed: false, life: 40 }, cards, ["U", "R", "G"]);
    expect(t1.pay).toBe(false);
    expect(t1.headline).toMatch(/Don't pay/);
    const t2 = adviseShock("Steam Vents", { turn: 2, hand: ["Steam Vents", "Sabotender"], battlefield: [{ name: "Forest" }], command: [], landPlayed: false, life: 40 }, cards, ["U", "R", "G"]);
    expect(t2.pay).toBe(true);
    expect(t2.headline).toMatch(/Sabotender/);
    const low = adviseShock("Steam Vents", { turn: 2, hand: ["Steam Vents", "Sabotender"], battlefield: [{ name: "Forest" }], command: [], landPlayed: false, life: 4 }, cards, ["U", "R", "G"]);
    expect(low.close).toBe(true);
  });
});

describe("manaSources", () => {
  it("lists each mana maker with its colors and whether it can tap now", () => {
    const s = manaSources(
      [{ name: "Forest" }, { name: "Steam Vents", tapped: true }, { name: "Sol Ring" }, { name: "Llanowar Elves", sick: true }, { name: "Arcane Signet" }, { name: "Rhystic Study" }],
      cards,
      ["G", "U"],
    );
    expect(s.map((x) => [x.name, x.colors.join(""), x.amount, x.ready])).toEqual([
      ["Forest", "G", 1, true],
      ["Steam Vents", "UR", 1, false],
      ["Sol Ring", "", 2, true],
      ["Llanowar Elves", "G", 1, false],
      ["Arcane Signet", "GU", 1, true],
    ]);
    expect(s.find((x) => x.name === "Llanowar Elves")?.sick).toBe(true);
  });
});

describe("castBlocker", () => {
  const on = { myTurn: true, main: true, stackEmpty: true, landsLeft: 1 };
  const g = [{ colors: ["G" as const], amount: 1 }];
  it("says what stops a card in hand", () => {
    expect(castBlocker(cards.get("Rhystic Study")!, g, on)).toBe("Needs 2 more mana");
    expect(castBlocker(cards.get("Counterspell")!, [...g, ...g], on)).toBe("Needs {U}");
    expect(castBlocker(cards.get("Forest")!, g, { ...on, landsLeft: 0 })).toBe("Land drop used");
    expect(castBlocker(cards.get("Llanowar Elves")!, g, { ...on, myTurn: false })).toBe("Your turn only");
    expect(castBlocker(cards.get("Llanowar Elves")!, g, on)).toBeUndefined();
    expect(castBlocker(cards.get("Counterspell")!, [{ colors: ["U"], amount: 2 }], { ...on, myTurn: false })).toBeUndefined();
  });
});

describe("retrace (Six)", () => {
  const six = C("Six", "{2}{G}", "Legendary Creature — Treefolk", { oracleText: "Reach\nWhenever Six attacks, mill three cards. You may put a land card from among them into your hand.\nDuring your turn, nonland permanent cards in your graveyard have retrace." });
  const bear = C("Grizzly Bears", "{1}{G}", "Creature — Bear");
  const giant = C("Hill Giant", "{3}{R}", "Creature — Giant");
  const m = new Map([...cards, ["Six", six], ["Grizzly Bears", bear], ["Hill Giant", giant]]);
  it("finds cards with retrace from Six, on your turn only", () => {
    expect(retraceCards(["Grizzly Bears", "Forest", "Counterspell"], ["Six"], m, true)).toEqual(["Grizzly Bears"]);
    expect(retraceCards(["Grizzly Bears"], ["Six"], m, false)).toEqual([]);
  });
  it("casts from the graveyard with a spare land, keeping the land drop", () => {
    const a = recommendPlays({ turn: 6, hand: ["Forest", "Forest"], battlefield: ["Six", "Forest", "Forest", "Forest"].map((name) => ({ name })), command: [], landPlayed: false, graveyard: ["Grizzly Bears"] }, m, ["G"]);
    expect(a.land?.name).toBe("Forest");
    expect(a.casts).toEqual([expect.objectContaining({ name: "Grizzly Bears", fromGrave: true, discard: "Forest" })]);
    expect(a.summary).toMatch(/from your graveyard \(discard Forest\)/);
  });
  it("needs a land card to discard", () => {
    const a = recommendPlays({ turn: 6, hand: ["Forest"], battlefield: ["Six", "Forest", "Forest", "Forest"].map((name) => ({ name })), command: [], landPlayed: false, graveyard: ["Grizzly Bears"] }, m, ["G"]);
    expect(a.casts).toEqual([]);
  });
});

describe("X spells", () => {
  const corn = C("Astral Cornucopia", "{X}{X}{X}", "Artifact", { producedMana: ["W", "U", "B", "R", "G"], oracleText: "Astral Cornucopia enters with X charge counters on it.\n{T}: Choose a color. Add one mana of that color for each charge counter on Astral Cornucopia.", roles: ["ramp"] });
  const m = new Map([...cards, ["Astral Cornucopia", corn]]);
  it("doesn't cast an X spell for X=0", () => {
    const a = recommendPlays({ turn: 2, hand: ["Astral Cornucopia"], battlefield: [{ name: "Forest" }], command: [], landPlayed: true }, m, ["G"]);
    expect(a.casts).toEqual([]);
    expect(a.waiting[0]?.why).toMatch(/X=2 or more, which takes 6 mana/);
    expect(castBlocker(corn, [{ colors: ["G"], amount: 1 }], { myTurn: true, main: true, stackEmpty: true, landsLeft: 0 })).toBe("X=2 needs 5 more");
  });
  it("casts it with the largest X the mana pays for", () => {
    const a = recommendPlays({ turn: 6, hand: ["Astral Cornucopia"], battlefield: Array.from({ length: 7 }, () => ({ name: "Forest" })), command: [], landPlayed: true }, m, ["G"]);
    expect(a.casts).toEqual([expect.objectContaining({ name: "Astral Cornucopia", x: 2 })]);
    expect(a.summary).toMatch(/Astral Cornucopia \(X=2\)/);
  });
});

describe("rituals", () => {
  const r = new Map(cards);
  for (const c of [
    C("Swamp", "", "Basic Land — Swamp", { producedMana: ["B"], roles: ["land"] }),
    C("Dark Ritual", "{B}", "Instant", { producedMana: ["B"], oracleText: "Add {B}{B}{B}.", roles: ["ramp"] }),
    C("Phyrexian Arena", "{1}{B}{B}", "Enchantment", { roles: ["draw"] }),
    C("Doom Whisperer", "{3}{B}{B}", "Creature — Nightmare Demon"),
    C("Arcane Signet", "{2}", "Artifact", { producedMana: ["B"], oracleText: "{T}: Add one mana of any color in your commander's color identity.", roles: ["ramp"] }),
    C("Bog Knight", "{2}{B}{B}", "Creature — Human Knight"),
  ])
    r.set(c.name, c);
  const field = (n: number) => Array.from({ length: n }, () => ({ name: "Swamp", tapped: false }));

  it("doesn't cast a ritual with nothing to spend it on", () => {
    const a = recommendPlays({ turn: 5, hand: ["Dark Ritual", "Swamp"], battlefield: field(3), command: [], landPlayed: true }, r, ["B"]);
    expect(a.casts).toEqual([]);
    expect(a.waiting.find((w) => w.name === "Dark Ritual")?.why).toMatch(/only makes mana/);
  });
  it("casts it when its mana pays for a bigger spell, and says which", () => {
    const a = recommendPlays({ turn: 3, hand: ["Dark Ritual", "Doom Whisperer"], battlefield: field(3), command: [], landPlayed: true }, r, ["B"]);
    expect(a.casts.map((c) => c.name)).toEqual(["Dark Ritual", "Doom Whisperer"]);
    expect(a.casts[0]!.why).toMatch(/pays for Doom Whisperer/);
  });
  it("doesn't count it as ramp when judging an opening hand", () => {
    const k = adviseKeep({ hand: ["Swamp", "Swamp", "Dark Ritual", "Doom Whisperer", "Phyrexian Arena", "Doom Whisperer", "Phyrexian Arena"], library: [], command: [], mulligans: 0 }, r, ["B"]);
    expect(JSON.stringify(k)).not.toMatch(/Dark Ritual for mana/);
  });
  it("doesn't spend a ritual just to get a mana rock out early", () => {
    // 5 lands: the 4-drop fits without it; the ritual would only add Arcane Signet.
    const a = recommendPlays({ turn: 16, hand: ["Dark Ritual", "Arcane Signet"], battlefield: field(5), command: [{ name: "Bog Knight", casts: 0 }], landPlayed: true }, r, ["B"]);
    expect(a.casts.map((c) => c.name)).not.toContain("Dark Ritual");
    expect(a.casts.map((c) => c.name)).toContain("Bog Knight");
  });
  it("skips it when the spell is castable without it", () => {
    const a = recommendPlays({ turn: 3, hand: ["Dark Ritual", "Phyrexian Arena"], battlefield: field(3), command: [], landPlayed: true }, r, ["B"]);
    expect(a.casts.map((c) => c.name)).toEqual(["Phyrexian Arena"]);
  });
});
