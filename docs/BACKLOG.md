# Backlog

Features to build after Milestones 1–5.

## Deck intent: how the deck wins, why it struggles, what to change

**Goal.** Detect what a deck is trying to do and how it is supposed to win, explain why it may
struggle to win that way, suggest changes that support the plan, and suggest other ways it could win.

**What the user sees**
- **Game plan:** the primary win route(s), e.g. "go wide with Angels and win through anthem damage",
  "commander damage", "two-card combo X + Y", "drain", "alt-win". Each route lists the cards
  that make it up.
- **Why it might struggle:** concrete, checkable reasons tied to the audit, e.g. too few enablers or
  payoffs for the plan, a curve too high for the speed the plan needs, little protection for a
  commander-centric plan, few ways to close games, plan cards that don't work together.
- **Changes for the plan:** swaps that strengthen the main route (same swap flow and guardrails as
  Milestone 4).
- **Other ways to win:** alternate routes that fit the commander and the colors, with the cards each
  would need (from verified candidates) and what it would replace.

**How it should work (same guardrails as the rest of the app)**
- Detection inputs, all computed or fetched by code: Scryfall oracle text, Tagger tags (e.g.
  `win-condition`, plus theme tags such as tokens, +1/+1 counters, aristocrats, voltron, spellslinger),
  creature types, keywords, the audit report, Commander Spellbook combos (Milestone 3), and optional
  EDHREC theme hints.
- Code computes candidate signals (e.g. % of creatures sharing a type, count of anthem effects,
  count of token makers, combo pieces present). Claude interprets the signals and the commander's
  text into a plan, citing only fetched text. All numbers shown come from code.
- Suggested cards come only from Scryfall searches the app runs (color identity, legality, Bracket
  rules, Game Changer cap); anything outside the candidate list is rejected automatically.
- "Struggles" must point at the specific cards and audit figures behind each claim.
- Store the detected plan with the deck version so v1 and v2 can be compared.

**Depends on:** Milestone 3 (combos), Milestone 4 (candidate search and Claude flow).
