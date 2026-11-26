# Commander Tuner

Audit and tune Magic: The Gathering Commander decks against **verified card data**.
Card text, mana values, color identity, legality and Game Changer status always come
from the Scryfall API, and every number the app shows is computed in code. The model
(Claude, from Milestone 4) only chooses among candidates the app has already verified.

## Layout

```
packages/core   Pure TypeScript, no UI or DB: parser, Scryfall client, validator, rules.
                Embeddable in other apps (e.g. a collection manager).
apps/web        Next.js (App Router) UI + API routes, SQLite cache (better-sqlite3), Tailwind.
```

## Setup

Requires Node 22.12+.

```bash
npm install
cp .env.example apps/web/.env.local   # fill in values; never commit .env.local
npm test                              # core + web unit tests (offline, fixture data)
npm run dev                           # http://localhost:3000
npm run dev:sync                      # same, and pulls new commits from GitHub every 30 s
```

On a Mac you can instead run `bash scripts/install-mac-autostart.sh` once: the app then starts at
every login in the background, pulls updates from GitHub every 30 s, and opens at http://localhost:3000.
Log: `~/Library/Logs/commander-tuner.log`. Remove with `bash scripts/uninstall-mac-autostart.sh`.

Test fixtures in `packages/core/test/fixtures/cards.json` are real Scryfall data.
Refresh them with `npm run fixtures -w @commander-tuner/core`.

## Scryfall usage

- Descriptive `User-Agent` and `Accept` headers on every request (`SCRYFALL_USER_AGENT`).
- At least 100 ms between requests, serialized through one shared client; 429/5xx retried with backoff (honors `Retry-After`).
- Names resolved with `POST /cards/collection`, 75 identifiers per request; split and double-faced cards match by full or face name.
- Every card cached in SQLite with a timestamp and refreshed after 7 days. If Scryfall is unreachable, stale data is used and the UI shows a warning.
- The Game Changer list is fetched with `is:gamechanger`, never hard-coded.

## Validation (Milestone 1)

- Exactly 100 cards including the commander; reports how many over or under.
- Singleton, except basic lands and cards whose own text allows more copies (Relentless Rats, Seven Dwarves...).
- Color identity against the commander(s); commander legality (banned / not legal).
- Commander eligibility and pairing: Partner, Partner with, Partner—group, Friends forever, Choose a Background, Doctor's companion.
- Unresolved names are marked **unverified**, fail validation, and get fuzzy suggestions.
- **Custom per-deck rules** are JSON predicates you can toggle. Rules are auto-detected from the commander's fetched text.
  For example, Seluma's Rulebreaker becomes `{ kind: "allow-color-identity", match: { any: [{ subtype: "Angel" }, { isBasicLand: true }] } }`.

## Audit (Milestone 2)

- Roles (land, ramp, draw, removal, wipe, protection, tutor, win condition, extra turn) come from
  Scryfall Tagger `otag:` data plus conservative oracle-text checks, so cards too new to be tagged are
  still classified. Each role records its evidence. Known Tagger over-reach is corrected and listed as
  "not counted": lands count only as lands, opponent-only land searches (Path to Exile) are not ramp,
  basic-land searches are not tutors, and cycling reminder text is not draw.
- Manual role overrides are stored per deck.
- Unverified cards are excluded from every count. The commander is not counted in roles, curve or pips.
- Mana curve and average MV (nonland), 1–3 MV plays, color pips vs. land/all sources, and the Game
  Changer list (refreshed from `is:gamechanger`).
- Bracket presets live in `packages/core/src/brackets/presets.json` (Brackets 1–5, default Bracket 3).
  Each target has a range and a severity (fail/warn). The per-deck land adjustment and manual land target
  are shown in the report.
- Every figure in the report expands to the exact cards behind it.

## Combos and Bracket restrictions (Milestone 3)

- Commander Spellbook's public API (`POST /estimate-bracket`, which also powers EDHREC's combo pages)
  returns the deck's combos, each with its pieces, results, steps, Spellbook's bracket tag
  (Exhibition/Core/Oddball/Powerful/Spicy/Ruthless), and whether it is definitely or arguably two-card.
  Results are cached for a day; the app sends canonical Scryfall names and a descriptive User-Agent.
- **Mass land denial:** Spellbook's curated card flags plus a text check (destroy/exile/bounce all lands,
  each player sacrifices lands, lands don't untap, nonbasics become basic types).
- **Extra turns:** Bracket 1 allows none; Brackets 2–3 allow extra-turn cards but fail on a Spellbook
  extra-turn loop and warn when several could chain; Brackets 4–5 allow them.
- **Two-card combos:** forbidden in Brackets 1–2. In Bracket 3 each one is flagged for you to review and
  **Mark as OK** (saved per deck) or cut. Allowed in Brackets 4–5.
- Tutors are listed; Spellbook's own estimate for the deck is shown as information, not as a Bracket number.
- If Spellbook is unreachable, land-denial and extra-turn checks still run from card text.

## Milestones

1. ✅ Project setup, Scryfall client with caching, parser and validator, tests
2. ✅ Audit engine + Bracket presets, report page
3. ✅ Commander Spellbook combos, extra-turn and land-denial flags
4. ⬜ Candidate search + Claude suggestion flow with automatic rejection
5. ⬜ Export, primer generator, deck versions

Next after the milestones: deck intent detection (how it wins, why it struggles, what to change,
other win routes). See [docs/BACKLOG.md](docs/BACKLOG.md).
