import { describe, expect, it } from "vitest";
import {
  type AuditReport,
  type Candidate,
  type Card,
  addProblem,
  applySwapToText,
  auditDeck,
  buildCandidates,
  buildTuningPrompt,
  checkSwaps,
  detectCustomRules,
  finalListGate,
  getPreset,
  identityClause,
  parseDecklist,
  planCandidateQueries,
  quoteIsVerbatim,
  roleGaps,
  swapsNeeded,
  DEFAULT_NEVER_CUT,
  validateDeck,
} from "../src/index";
import { card, fixtureGameChangers, resolveText, sampleDeck, swap, tagsFor } from "./helpers";

const preset = getPreset("bracket-3");
const seluma = card("Seluma, Light of Aysen");
const rules = detectCustomRules([seluma]);

async function setup(text = sampleDeck()) {
  const entries = await resolveText(text);
  const validation = validateDeck(entries, { customRules: rules });
  const audit = auditDeck({ entries, preset, tags: tagsFor(entries), gameChangerNames: fixtureGameChangers, validation });
  const ctx = { deck: entries, preset, identity: validation.commanderIdentity, rules, gameChangers: audit.metrics.gameChangers!.value };
  return { entries, validation, audit, ctx };
}
const cand = (name: string, roles: Candidate["roles"] = ["removal"]): Candidate => ({ card: card(name), roles });

describe("role gaps (computed in code)", () => {
  it("reports surpluses for the sample deck", async () => {
    const { audit } = await setup();
    const { needs, surpluses } = roleGaps(audit, preset);
    expect(needs).toEqual([]);
    expect(surpluses.map((s) => [s.checkId, s.over])).toEqual([
      ["interaction", 5],
      ["wipes", 1],
    ]);
  });
  it("reports how many cards a role is short", async () => {
    // Cut three ramp cards (12 -> 9) for non-ramp fixture cards.
    const text = swap(swap(swap(sampleDeck(), "Sol Ring", "Swords to Plowshares"), "Arcane Signet", "Changeling Outcast"), "Mind Stone", "Snow-Covered Plains");
    const { audit } = await setup(text);
    const ramp = roleGaps(audit, preset).needs.find((n) => n.checkId === "ramp")!;
    expect(ramp.current).toBe(9);
    expect(ramp.short).toBe(1);
  });
});

describe("candidate queries", () => {
  it("widens the identity for Rulebreaker", () => {
    expect(identityClause(["W"], rules)).toBe("(id<=w or t:angel)");
    expect(identityClause([], [])).toBe("id<=c");
    expect(identityClause(["W", "U"], [])).toBe("id<=wu");
  });
  it("searches cheap ramp/draw/removal when the curve is high, excluding Game Changers at the cap", async () => {
    const { audit, validation } = await setup();
    const all = planCandidateQueries({ audit, preset, identity: validation.commanderIdentity, rules });
    // This Seluma deck splashes Angels and is short of splash sources, so fixing searches come too.
    const fixing = all.filter((q) => q.tag === "fixing");
    expect(fixing.map((q) => q.role)).toEqual(["land", "ramp"]);
    for (const q of fixing) expect(q.query).toContain('-o:"commander\'s color identity"');
    const qs = all.filter((q) => q.tag !== "fixing");
    expect(qs.map((q) => q.role)).toEqual(["ramp", "draw", "removal"]);
    for (const q of qs) {
      expect(q.query).toContain("legal:commander");
      expect(q.query).toContain("(id<=w or t:angel)");
      expect(q.query).toContain("-is:gamechanger");
      expect(q.query).toContain("mv<=3");
    }
  });
});

describe("candidate filtering", () => {
  it("explains why a card cannot be added", async () => {
    const { ctx } = await setup();
    expect(addProblem(card("Dockside Extortionist"), ctx)).toBe("Banned in Commander");
    expect(addProblem(card("Mana Crypt"), ctx)).toBe("Banned in Commander");
    expect(addProblem(card("Counterspell"), ctx)).toMatch(/Outside the commander's color identity \{W\}/);
    expect(addProblem(card("Sol Ring"), ctx)).toBe("Already in the deck");
    expect(addProblem(card("Enlightened Tutor"), ctx)).toMatch(/Game Changer.*cap of 3/);
    expect(addProblem(card("Armageddon"), ctx)).toMatch(/Mass land denial/);
    expect(addProblem(card("Changeling Outcast"), ctx)).toBeUndefined(); // off-color Angel via Rulebreaker
  });
  it("keeps Arena-only decks to cards on MTG Arena", async () => {
    const { ctx, audit, validation } = await setup();
    const arena = { ...ctx, onlyNames: { names: new Set(["changeling outcast"]), label: "MTG Arena" } };
    expect(addProblem(card("Changeling Outcast"), arena)).toBeUndefined();
    expect(addProblem(card("Armageddon"), { ...arena, preset: { ...ctx.preset, restrictions: { ...ctx.preset.restrictions, massLandDenial: "allowed" } } })).toBe("Not on MTG Arena");
    const qs = planCandidateQueries({ audit, preset, identity: validation.commanderIdentity, rules, arenaOnly: true });
    for (const q of qs) expect(q.query).toContain("game:paper game:arena");
  });
  it("drops illegal results and merges roles across searches", async () => {
    const { ctx } = await setup();
    const q = (role: Candidate["roles"][number]) => ({ role, tag: role, query: "" });
    const list = buildCandidates(
      [
        { query: q("removal"), cards: [card("Dockside Extortionist"), card("Changeling Outcast"), card("Counterspell")] },
        { query: q("draw"), cards: [card("Changeling Outcast"), card("Sol Ring")] },
      ],
      ctx,
    );
    expect(list.map((c) => c.card.name)).toEqual(["Changeling Outcast"]);
    expect(list[0]!.roles).toEqual(expect.arrayContaining(["removal", "draw"]));
  });
});

describe("checkSwaps", () => {
  const candidates = [cand("Changeling Outcast", ["removal"])];
  it("rejects a banned card and an off-color card the model suggests, with reasons", async () => {
    const { ctx } = await setup();
    const out = checkSwaps(
      [
        { cut: "Serra Angel", add: "Dockside Extortionist", role: "ramp", reason: "treasure" },
        { cut: "Bishop of Wings", add: "Counterspell", role: "removal", reason: "interaction" },
      ],
      { ...ctx, candidates, lookup: (n) => { try { return card(n); } catch { return undefined; } } },
    );
    expect(out.every((s) => s.status === "rejected")).toBe(true);
    expect(out[0]!.problems).toEqual(["Not in the candidate list the app searched on Scryfall", "Banned in Commander"]);
    expect(out[1]!.problems[0]).toMatch(/candidate list/);
    expect(out[1]!.problems[1]).toMatch(/Outside the commander's color identity/);
  });
  it("accepts a valid swap and verifies its quote", async () => {
    const { ctx } = await setup();
    const quote = card("Changeling Outcast").oracleText.split("\n")[0]!.slice(0, 30);
    const [s] = checkSwaps([{ cut: "Serra Angel", add: "Changeling Outcast", role: "removal", reason: "cheap", quote }], { ...ctx, candidates });
    expect(s!.status).toBe("ok");
    expect(s!.addName).toBe("Changeling Outcast");
    expect(s!.verifiedQuote).toBe(quote);
    expect(s!.quoteRejected).toBe(false);
  });
  it("drops an invented quote but keeps the swap", async () => {
    const { ctx } = await setup();
    const [s] = checkSwaps([{ cut: "Serra Angel", add: "Changeling Outcast", role: "removal", reason: "x", quote: "Destroy target creature. Draw a card." }], { ...ctx, candidates });
    expect(s!.status).toBe("ok");
    expect(s!.verifiedQuote).toBeUndefined();
    expect(s!.quoteRejected).toBe(true);
    expect(s!.addOracleText).toBe(card("Changeling Outcast").oracleText);
  });
  it("rejects cutting the commander, a card not in the deck, and duplicate adds", async () => {
    const { ctx } = await setup();
    const out = checkSwaps(
      [
        { cut: "Seluma, Light of Aysen", add: "Changeling Outcast", role: "x", reason: "" },
        { cut: "Black Lotus", add: "Changeling Outcast", role: "x", reason: "" },
        { cut: "Serra Angel", add: "Changeling Outcast", role: "x", reason: "" },
        { cut: "Bishop of Wings", add: "Changeling Outcast", role: "x", reason: "" },
      ],
      { ...ctx, candidates },
    );
    expect(out[0]!.problems).toContain("Cannot cut the commander");
    expect(out[1]!.problems).toContain('"Black Lotus" is not in the deck');
    expect(out[2]!.status).toBe("ok");
    expect(out[3]!.problems).toContain("Same card suggested twice");
  });
});

describe("quoteIsVerbatim", () => {
  it("ignores case, whitespace and curly quotes but not invented words", () => {
    const sw = card("Swords to Plowshares");
    expect(quoteIsVerbatim("exile target creature", sw)).toBe(true);
    expect(quoteIsVerbatim("“Exile   target creature.”", sw)).toBe(true);
    expect(quoteIsVerbatim("exile target permanent", sw)).toBe(false);
    expect(quoteIsVerbatim("exile", sw)).toBe(false); // too short to be meaningful
  });
});

describe("applySwapToText", () => {
  it("replaces a single card and leaves the commander alone", () => {
    const out = applySwapToText(sampleDeck(), "Serra Angel", "Changeling Outcast");
    const p = parseDecklist(out);
    expect(p.commanders).toEqual(["Seluma, Light of Aysen"]);
    expect(p.cards.some((c) => c.name === "Serra Angel")).toBe(false);
    expect(p.cards.some((c) => c.name === "Changeling Outcast")).toBe(true);
    expect(p.cards.reduce((s, c) => s + c.quantity, 0)).toBe(100);
  });
  it("decrements a basic land stack", () => {
    const p = parseDecklist(applySwapToText(sampleDeck(), "Plains", "Emeria Shepherd"));
    expect(p.cards.find((c) => c.name === "Plains")!.quantity).toBe(27);
    expect(p.cards.reduce((s, c) => s + c.quantity, 0)).toBe(100);
  });
  it("refuses to cut the commander or a missing card", () => {
    expect(() => applySwapToText(sampleDeck(), "Seluma, Light of Aysen", "Sol Ring")).toThrow(/not in the deck/);
    expect(() => applySwapToText(sampleDeck(), "Black Lotus", "Sol Ring")).toThrow();
  });
});

describe("prompt and final gate", () => {
  it("prompt carries code-computed gaps, the deck and only the candidates", async () => {
    const { entries, audit } = await setup();
    const { system, user } = buildTuningPrompt({ commanders: [seluma], entries, audit, preset, candidates: [cand("Changeling Outcast")] });
    expect(system).toMatch(/must be copied exactly from the CANDIDATES list/);
    expect(user).toMatch(/Removal \/ interaction: 15 now, target 8–10 \(over by 5\)/);
    expect(user).toContain("CANDIDATES (the only cards you may add)\nChangeling Outcast");
    expect(user).toContain(seluma.oracleText.replace(/\n/g, " / "));
  });
  it("final gate passes the sample deck and blocks a 101-card list", async () => {
    const ok = await setup();
    expect(finalListGate(ok.validation, ok.audit)).toEqual({ ready: true, problems: [] });
    const bad = await setup(sampleDeck() + "1 Snow-Covered Plains\n");
    const g = finalListGate(bad.validation, bad.audit);
    expect(g.ready).toBe(false);
    expect(g.problems[0]).toMatch(/101 cards/);
  });
});

describe("review fixes", () => {
  it("role searches exclude lands; only basic lands may be added again", async () => {
    const { audit, validation, ctx } = await setup();
    for (const q of planCandidateQueries({ audit, preset, identity: validation.commanderIdentity, rules }).filter((x) => x.tag !== "fixing")) expect(q.query).toContain("-t:land");
    expect(addProblem(card("Myriad Landscape"), ctx)).toBe("Already in the deck");
    expect(addProblem(card("Plains"), ctx)).toBeUndefined();
  });
  it("accepts a quote that spans a line break shown as ' / '", () => {
    const c = { ...card("Swords to Plowshares"), oracleText: "Flying\nWhen this enters, draw a card." } as Card;
    expect(quoteIsVerbatim("Flying / When this enters, draw a card.", c)).toBe(true);
  });
});

describe("swap count, Keep list and no downgrades", () => {
  const talisman = { ...card("Sol Ring"), id: "t", oracleId: "talisman", name: "Talisman of Testing", cmc: 2, manaCost: "{2}" } as Card;
  const cheapRock = { ...card("Sol Ring"), id: "c", oracleId: "cheap", name: "Cheap Rock", cmc: 1, manaCost: "{1}" } as Card;
  const rolesOf = (audit: AuditReport) => (n: string) => audit.cards.find((c) => c.name === n)?.classification.roles;

  it("computes how many swaps the gaps need", async () => {
    const { audit } = await setup();
    // surplus: interaction over by 5 + wipes over by 1 = 6; average MV failing adds 2
    expect(swapsNeeded(audit, preset)).toBe(8);
  });
  it("never cuts Sol Ring (default staple) or a card you marked Keep", async () => {
    const { ctx, audit } = await setup();
    const candidates = [{ card: talisman, roles: ["ramp"] as Candidate["roles"] }];
    const keep = [...DEFAULT_NEVER_CUT, "Wayfarer's Bauble"];
    const out = checkSwaps(
      [
        { cut: "Sol Ring", add: "Talisman of Testing", role: "ramp", reason: "" },
        { cut: "Wayfarer's Bauble", add: "Talisman of Testing", role: "ramp", reason: "" },
      ],
      { ...ctx, candidates, keep, rolesOf: rolesOf(audit) },
    );
    expect(out[0]!.problems).toContain("Sol Ring is on your Keep list");
    expect(out[1]!.problems).toContain("Wayfarer's Bauble is on your Keep list");
  });
  it("rejects a same-role swap that costs more, but allows a cheaper one", async () => {
    const { ctx, audit } = await setup();
    const candidates = [{ card: talisman, roles: ["ramp"] as Candidate["roles"] }, { card: cheapRock, roles: ["ramp"] as Candidate["roles"] }];
    const out = checkSwaps(
      [
        { cut: "Sol Ring", add: "Talisman of Testing", role: "ramp", reason: "" },
        { cut: "Arcane Signet", add: "Cheap Rock", role: "ramp", reason: "" },
      ],
      { ...ctx, candidates, rolesOf: rolesOf(audit) },
    );
    expect(out[0]!.problems).toEqual(["No improvement: same role as Sol Ring but costs more (MV 2 vs 1)"]);
    expect(out[1]!.status).toBe("ok");
  });
  it("prompt asks for the computed number of swaps and lists the Keep cards and rejected swaps", async () => {
    const { entries, audit } = await setup();
    const { system, user } = buildTuningPrompt({ commanders: [seluma], entries, audit, preset, candidates: [], keep: ["Sol Ring"], avoid: ["Serra Angel -> Changeling Outcast"] });
    expect(system).toContain("Propose at least 8 and at most 12 swaps");
    expect(user).toContain("NEVER CUT\nSol Ring");
    expect(user).toContain("ALREADY REJECTED BY THE USER (do not suggest again)\nSerra Angel -> Changeling Outcast");
  });
  it("prompt lists combos one card away, only when there are some", async () => {
    const { entries, audit } = await setup();
    const withNear = buildTuningPrompt({ commanders: [seluma], entries, audit, preset, candidates: [], nearCombos: ["Faerie Mastermind + Smothering Tithe + [Mirrormade]: Infinite draw triggers"] });
    expect(withNear.user).toContain("COMBOS ONE CARD AWAY");
    expect(withNear.user).toContain("[Mirrormade]");
    expect(withNear.user).toMatch(/only if the combo fits the player's PRIMARY plan/);
    expect(buildTuningPrompt({ commanders: [seluma], entries, audit, preset, candidates: [] }).user).not.toContain("ONE CARD AWAY");
  });
  it("prompt treats small simulation samples as context only and asks what each swap fixes", async () => {
    const { entries, audit } = await setup();
    const ev = { summary: "8 games", games: 8, reliable: false, problems: ["(weak signal, do not act on it alone) Slow start"], keyCards: ["Sol Ring"], stuckCards: [], unusedCards: [], threats: [], minSwaps: 0 };
    const small = buildTuningPrompt({ commanders: [seluma], entries, audit, preset, candidates: [], simulation: ev });
    expect(small.user).toContain("SIMULATED GAMES: TOO FEW TO TRUST (8 games");
    expect(small.user).not.toContain("NEVER CAST (weak evidence");
    expect(small.system).toContain('"fixes"');
    const big = buildTuningPrompt({ commanders: [seluma], entries, audit, preset, candidates: [], simulation: { ...ev, games: 20, reliable: true, stuckCards: ["Serra Angel"], unusedCards: ["Mind Stone"] } });
    expect(big.user).toContain("STUCK IN HAND (drawn, then discarded unused at hand size twice or more)\nSerra Angel");
    expect(big.user).toContain("NEVER CAST (weak evidence: tiebreaker only; reactive cards and combo pieces are left out)\nMind Stone");
    expect(big.system).toContain("never as the reason for a swap");
  });
});
