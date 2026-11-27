import type { Card, ResolvedEntry } from "../types";
import { normalizeName } from "../names";
import { frontFace } from "../scryfall/client";
import type { AuditReport, CardRef } from "../audit/audit";
import type { BracketPreset } from "../brackets/presets";
import { ROLE_LABELS, type Role } from "../audit/roles";
import type { ProtectRule } from "../tuning/protect";
import { evaluate } from "../rules/predicate";

/** The prose sections Claude writes. Everything else in the primer is built by code. */
export interface PrimerProse {
  idea: string;
  howItWins: string;
  gamePlan: { early: string; mid: string; late: string };
  mulligan: string;
  keyCards: Array<{ name: string; why: string }>;
}

export interface CardGroup {
  title: string;
  cards: CardRef[];
}

const ROLE_GROUPS: Array<{ metric: string; title: string }> = [
  { metric: "ramp", title: "Ramp" },
  { metric: "draw", title: "Card draw" },
  { metric: "removal", title: "Removal & interaction" },
  { metric: "wipes", title: "Board wipes" },
  { metric: "protection", title: "Protection" },
  { metric: "wincons", title: "Win conditions" },
  { metric: "tutors", title: "Tutors" },
  { metric: "other", title: "Other" },
  { metric: "lands", title: "Lands" },
];

/** Theme groups from protection rules (e.g. Shrines), then role groups from the audit. */
export function primerGroups(audit: AuditReport, deck: Card[], rules: ProtectRule[] = []): CardGroup[] {
  const groups: CardGroup[] = [];
  const qty = new Map(audit.cards.map((c) => [c.name, c.qty]));
  for (const r of rules.filter((x) => x.enabled && x.source !== "combo")) {
    const cards = deck.filter((c) => {
      try {
        return evaluate(r.match, c);
      } catch {
        return false;
      }
    });
    const title = r.label.replace(/^Protect /, "");
    if (cards.length) groups.push({ title: title.charAt(0).toUpperCase() + title.slice(1), cards: cards.map((c) => ({ name: c.name, qty: qty.get(c.name) ?? 1 })) });
  }
  for (const g of ROLE_GROUPS) {
    const m = audit.metrics[g.metric];
    if (m?.cards.length) groups.push({ title: g.title, cards: m.cards.map((c) => ({ name: c.name, qty: c.qty })) });
  }
  return groups;
}

const linkKey = (n: string) => normalizeName(frontFace(n));

/**
 * Replace each [[Name]] with the deck's canonical name. Links to cards that are not in the deck are
 * unwrapped to plain text and reported, so the primer never links a card the list doesn't contain.
 */
export function linkCards(text: string, deckNames: string[]): { text: string; unknown: string[] } {
  const byKey = new Map(deckNames.map((n) => [linkKey(n), n]));
  const unknown: string[] = [];
  const out = text.replace(/\[\[([^\]]+)\]\]/g, (_m, raw: string) => {
    const name = byKey.get(linkKey(raw.trim()));
    if (name) return `[[${name}]]`;
    unknown.push(raw.trim());
    return raw.trim();
  });
  return { text: out, unknown: [...new Set(unknown)] };
}

export interface PrimerInput {
  deckName: string;
  commanders: Card[];
  entries: ResolvedEntry[];
  audit: AuditReport;
  preset: BracketPreset;
  rules?: ProtectRule[];
  plan?: string;
  prose?: PrimerProse;
}

const list = (cards: CardRef[]) => cards.map((c) => `- ${c.qty > 1 ? `${c.qty}× ` : ""}[[${c.name}]]`).join("\n");

/** Assemble the Moxfield primer in markdown. Numbers and groups come from the audit; prose is optional. */
export function assemblePrimer(input: PrimerInput): { markdown: string; unknownLinks: string[] } {
  const { audit, prose } = input;
  const deckCards = input.entries.filter((e) => e.card).map((e) => e.card!);
  const names = [...deckCards.map((c) => c.name)];
  const groups = primerGroups(audit, deckCards.filter((c) => !input.commanders.some((k) => k.oracleId === c.oracleId)), input.rules);
  const parts: string[] = [];

  parts.push(`# ${input.deckName}`);
  parts.push(`*Commander: ${input.commanders.map((c) => `[[${c.name}]]`).join(" + ")} · ${input.preset.name}*`);

  if (prose) {
    parts.push(`## The idea\n\n${prose.idea}`);
    parts.push(`## How it wins\n\n${prose.howItWins}`);
    parts.push(`## Game plan\n\n### Early game\n\n${prose.gamePlan.early}\n\n### Mid game\n\n${prose.gamePlan.mid}\n\n### Late game\n\n${prose.gamePlan.late}`);
    parts.push(`## Mulligan guide\n\n${prose.mulligan}`);
    if (prose.keyCards.length) parts.push(`## Key cards\n\n${prose.keyCards.map((k) => `- [[${k.name}]]: ${k.why}`).join("\n")}`);
  } else if (input.plan?.trim()) {
    parts.push(`## The idea\n\n${input.plan.trim()}`);
  }

  if (audit.combos.length) {
    parts.push(
      `## Combos\n\n${audit.combos
        .map((c) => `- ${c.cards.map((n) => `[[${n}]]`).join(" + ")}: ${c.produces.slice(0, 3).join(", ")} ([steps](${c.url}))`)
        .join("\n")}`,
    );
  }

  parts.push(`## Card groups\n\n${groups.map((g) => `### ${g.title} (${g.cards.reduce((s, c) => s + c.qty, 0)})\n\n${list(g.cards)}`).join("\n\n")}`);

  const rows = audit.checks
    .filter((c) => c.status !== "info" || ["gameChangers", "tutors", "multiRole"].includes(c.id))
    .map((c) => `| ${c.label} | ${c.value} | ${c.target} | ${c.status === "pass" ? "✓" : c.status === "fail" ? "✗" : c.status === "warn" ? "!" : "–"} |`);
  parts.push(
    `## By the numbers\n\n| Check | Value | Target | |\n|---|---|---|---|\n${rows.join("\n")}\n\nAverage mana value ${audit.curve.average.toFixed(2)} across ${audit.curve.nonlandCount} nonland cards. Curve: ${audit.curve.buckets.map((b) => `${b.label}: ${b.count}`).join(" · ")}.`,
  );
  parts.push(`---\n*Card data from Scryfall · combos from Commander Spellbook · numbers computed by Commander Tuner.*`);

  return { ...finish(parts.join("\n\n") + "\n", names) };
}

function finish(markdown: string, names: string[]) {
  const linked = linkCards(markdown, names);
  return { markdown: linked.text, unknownLinks: linked.unknown };
}

export interface PrimerPromptInput {
  deckName: string;
  commanders: Card[];
  entries: ResolvedEntry[];
  audit: AuditReport;
  plan?: string;
  groups: CardGroup[];
}

/** Prompt for the prose sections only. It is told to mention cards as [[Name]] and only from the list. */
export function buildPrimerPrompt(input: PrimerPromptInput): { system: string; user: string } {
  const system = `You write the prose sections of a Moxfield primer for a Magic: The Gathering Commander deck.
Rules:
- Use only the card text given here; do not rely on memory for what a card does.
- Mention cards as [[Card Name]], copied exactly from the DECK list. Do not mention cards that are not in the deck.
- Do not state counts, totals, percentages or averages; the app adds all numbers itself.
- If the player's PLAN is given, follow it: it is how the deck is meant to work.
- Write for another player picking up the deck: clear, concrete, short paragraphs. No headings inside fields.
- keyCards: 5 to 8 cards that matter most to the plan, each with one sentence on why.`;
  const roleOf = new Map(input.audit.cards.map((c) => [c.name, c.classification.roles]));
  const deck = input.entries
    .filter((e) => e.card && !e.isCommander)
    .map((e) => {
      const c = e.card!;
      const roles = (roleOf.get(c.name) ?? []).map((r: Role) => ROLE_LABELS[r]).join(", ");
      return `${c.name} | ${c.manaCost || "no cost"} | ${c.typeLine}${roles ? ` | ${roles}` : ""}\n  ${c.oracleText.replace(/\n/g, " / ")}`;
    })
    .join("\n");
  const user = `DECK NAME
${input.deckName}

COMMANDER
${input.commanders.map((c) => `${c.name} | ${c.manaCost} | ${c.typeLine}\n  ${c.oracleText.replace(/\n/g, " / ")}`).join("\n")}

PLAYER'S PLAN
${input.plan?.trim() || "- (not given; infer it from the commander and the deck)"}

COMBOS (Commander Spellbook)
${input.audit.combos.length ? input.audit.combos.map((c) => `${c.cards.join(" + ")}: ${c.produces.slice(0, 3).join(", ")}`).join("\n") : "- None"}

CARD GROUPS (computed by the app)
${input.groups.map((g) => `${g.title}: ${g.cards.map((c) => c.name).join(", ")}`).join("\n")}

DECK
${deck}`;
  return { system, user };
}

/** Run linkCards over all prose fields and drop key cards that are not in the deck. */
export function checkPrimerProse(prose: PrimerProse, deckNames: string[]): { prose: PrimerProse; unknown: string[] } {
  const unknown = new Set<string>();
  const fix = (t: string) => {
    const r = linkCards(t, deckNames);
    r.unknown.forEach((u) => unknown.add(u));
    return r.text;
  };
  const keyNames = new Map(deckNames.map((n) => [linkKey(n), n]));
  const keyCards = prose.keyCards.flatMap((k) => {
    const name = keyNames.get(linkKey(k.name.replace(/^\[\[|\]\]$/g, "")));
    if (!name) {
      unknown.add(k.name);
      return [];
    }
    return [{ name, why: fix(k.why) }];
  });
  return {
    prose: {
      idea: fix(prose.idea),
      howItWins: fix(prose.howItWins),
      gamePlan: { early: fix(prose.gamePlan.early), mid: fix(prose.gamePlan.mid), late: fix(prose.gamePlan.late) },
      mulligan: fix(prose.mulligan),
      keyCards,
    },
    unknown: [...unknown],
  };
}

