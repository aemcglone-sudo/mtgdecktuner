# PodLab

A free app you run on your own computer to build, test and get better at Magic: The Gathering Commander decks.

- **Audit a deck** against verified card data: lands, ramp, draw, removal, curve, colors, combos and your bracket's
  rules. Card facts always come from Scryfall, and every number is computed by the app.
- **Simulate games** against other decks with Forge's computer players, and see win rates, why you lose and whether a
  change helped.
- **Play it yourself** at a game table against robots or a goldfish, with a rule-based Coach that suggests plays,
  attacks, blocks and mulligans, and reviews your game afterwards.
- **Tune and build** with AI (optional): card swaps chosen from cards the app already checked, a deck from just a
  commander, a primer, and "Ask why" on any spot in a game. Works with Claude or any OpenAI-compatible provider,
  including free local models.
- Import from a Moxfield link, export for Moxfield, MTG Arena or MTGO, print proxies, compare decks in Rankings.

Everything stays on your machine. The only things it sends out are card and deck lookups (Scryfall, EDHREC, Commander
Spellbook, a Moxfield link you paste) and, if you set one up, requests to your AI provider.

## Quick start

You need **Node.js 22.12+** ([nodejs.org](https://nodejs.org), the LTS download). For simulations and the game table you
also need **Java 17+** ([adoptium.net](https://adoptium.net)) and **[Forge](https://github.com/Card-Forge/forge/releases)**
(download the desktop release and unpack it in your home folder or Applications; the app finds it).

```bash
git clone https://github.com/aemcglone-sudo/mtgdecktuner.git
cd mtgdecktuner
npm run setup        # checks Node, Java and Forge, installs packages, creates apps/web/.env.local
npm run start:app    # builds and starts the app at http://localhost:3000
```

Works on macOS and Linux; on Windows, use WSL. To add AI features, put a key in `apps/web/.env.local`
(see [AI providers](#ai-providers)); the rest of the app works without one. Update later with `git pull` and
`npm run start:app` again.

| Feature | Needs |
|---|---|
| Import, audit, card views, export, proxies, Rankings | Node only |
| Simulations, Gauntlet, Play table, Play tester, Coach | + Java 17 and Forge |
| Tuning suggestions, Build, Primer, Deck summary, Ask why, AI review | + an AI provider key (or a local model) |
| Tournament decks in the Gauntlet | + a free TopDeck.gg API key |

Credits, data sources and the fine print: [CREDITS.md](CREDITS.md). Code license: [MIT](LICENSE) (the bridge to Forge, in `apps/web/forge-bridge`, is [GPL v3](apps/web/forge-bridge/LICENSE) like Forge). PodLab is
unofficial Fan Content permitted under the Wizards of the Coast Fan Content Policy, not approved or endorsed by Wizards.

---

The rest of this file is the detailed manual and developer notes.

## Layout

```
packages/core   Pure TypeScript, no UI or DB: parser, Scryfall client, validator, rules.
                Embeddable in other apps (e.g. a collection manager).
apps/web        Next.js (App Router) UI + API routes, SQLite cache (better-sqlite3), Tailwind.
```

## Developer setup

Requires Node 22.12+. `npm run dev` runs the app in development mode (reloads on every change).

```bash
npm install
cp .env.example apps/web/.env.local   # fill in values; never commit .env.local
npm test                              # core + web unit tests (offline, fixture data)
npm run dev                           # http://localhost:3000
npm run dev:sync                      # runs a production build and pulls new commits from GitHub every 30 s
# On a Mac with the login service installed (scripts/install-mac-autostart.sh), the app already runs in the
# background: don't start dev:sync by hand. Only one copy can run; a second one now exits with a note.
# The background copy's log: ~/Library/Logs/commander-tuner.log
```

On a Mac you can instead run `bash scripts/install-mac-autostart.sh` once: the app then starts at
every login in the background, pulls updates from GitHub every 30 s, and opens at http://localhost:3000.
Log: `~/Library/Logs/commander-tuner.log`. Remove with `bash scripts/uninstall-mac-autostart.sh`.

**The auto-update script runs a production build.** Pages open at once (the dev server compiles each page on
its first visit and runs slower React code). Each update is built into a spare folder (`apps/web/.next-a` or
`.next-b`) while the app keeps serving the last build, then the app restarts onto it in about a second. If an
update doesn't build, the app keeps running the last good version, the footer says why, and the full output is in
`apps/web/data/build.log`. If no build has ever worked, it starts the dev server instead. To run the dev server
anyway, start the script with `APP_MODE=dev`.

Test fixtures in `packages/core/test/fixtures/cards.json` are real Scryfall data.
Refresh them with `npm run fixtures -w @commander-tuner/core`.

## Using the app

- **My decks** (home page) lists your decks with commander, bracket and last simulation result. Search, rename, delete one
  deck or tick several and delete them together. Deleting a deck also deletes its versions, suggestions and the simulation
  runs it started. Each tile shows the bracket the list **measures** (Game Changers, combos, extra turns, land
  denial; amber with "target N" when it differs from the bracket you set) and its **play style** in players' words:
  Landfall, Artifacts, Aristocrats, Spellslinger, Storm, Tokens, +1/+1 Counters, Graveyard, Voltron, Lifegain, Blink,
  Enchantress, Superfriends, Mill, Treasure, Wheels, a tribe ("Elves tribal"), or Goodstuff when nothing stands out.
  The style comes from the cards: the theme most of them share, with the commander counting most (hover the label for
  the cards). New decks are measured in the background and fill in after a few seconds.
- Every deck needs a **distinct name**: Import and Build ask for one, and a name you already use is refused (ignoring case).
- **Import from a Moxfield link:** paste a public deck's link (`moxfield.com/decks/…`) into *From a Moxfield link* (or
  into the decklist box) and the app fills in the commander(s), the other cards and the deck name. Companion,
  sideboard and maybeboard cards aren't imported (it says how many). Moxfield has no public API and refuses cloud
  servers and VPNs; from a home connection it works. If it refuses, the message says to use Moxfield's
  *Export → Copy as plain text* and paste that instead. Cards listed under another printed name (e.g. *Wild Rose
  Rebellion* for Counterspell) resolve to the real card.
- A deck's page has tabs: **Overview** (checks, failing first; combos; land target; curve and colors), **Cards** (by role,
  decklist editing), **Tune**, **Simulate**, **Progress**, **Versions**, **Share & print**. Links can open a tab directly, e.g. `/decks/3#tuning`.

**Light or dark.** The switch in the header (top right) picks *Match my computer*, *Light* or *Dark*. The choice is
remembered in this browser and applied before the page draws.

## AI providers

The AI features (tuning suggestions, primer, deck summary, builds, win-condition ideas, Ask why, game review) are
optional; the Coach, simulations, play tester, audit and rankings need no AI. They work with Claude (the default) or any
provider that offers an OpenAI-compatible API. Set it in `apps/web/.env.local`:

| Provider | Settings |
|---|---|
| Claude (Anthropic) | `ANTHROPIC_API_KEY=…` (models chosen in the app) |
| OpenAI, Gemini, OpenRouter, Groq, Mistral, DeepSeek, xAI, Together | `AI_PROVIDER=openai` (or `gemini`, …), `AI_API_KEY=…`, `AI_MODELS=<model name>` |
| Ollama or LM Studio (local, free) | `AI_PROVIDER=ollama` (or `lmstudio`), `AI_MODELS=<model you pulled>`; no key |
| Anything else OpenAI-compatible | `AI_PROVIDER=custom`, `AI_BASE_URL=https://…/v1`, `AI_API_KEY=…`, `AI_MODELS=…` |

`AI_MODELS` takes several names, comma separated (`a,b=Friendly name`); the first is the default and all of them show in
the model pickers. Restart the app after changing these.

How it works: every AI feature asks for an answer in a fixed JSON shape. Claude uses Anthropic's structured outputs. Other
providers are asked with a JSON schema first; if one refuses that, the app falls back to JSON mode and then to plain
instructions, and remembers what worked. Every answer is checked against the same schema, with one retry that tells the
model what was wrong. Prices and costs are shown for Claude only.

Local models: tested with Qwen 2.5 through llama.cpp's OpenAI-compatible server (the same path Ollama and LM Studio use).
A 1.5B model couldn't fill in the answer's shape; a 3B model wrote a usable deck summary in under a minute on a laptop
CPU, but got card details wrong. For advice you can trust, use a 7B-or-larger model, or a hosted model. Local models
also have a smaller context window: if the longer tasks (tuning, builds) fail, raise it (Ollama: `num_ctx`). Settings and models in use: `GET /api/ai` (never shows the key).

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

## Tuning suggestions with Claude (Milestone 4)

1. **Candidates (code):** from the failing checks the app computes which roles are short and runs Scryfall
   searches per role (`otag:ramp -t:land id<=w legal:commander …`), widened by custom rules (e.g.
   `or t:angel` for Rulebreaker), excluding Game Changers once at the cap and restricted to MV ≤ 3 when the
   curve is high. Results are filtered again in code: legality, color identity, already in the deck, Game
   Changer cap, land denial and extra turns per bracket.
2. **Claude (model chosen in the UI: Haiku 5.5, Sonnet 5.5 (default) or Opus 5.5; structured output):** gets the commander's text, the code-computed gaps
   and surpluses, the deck by role, and the candidates with their Scryfall text. It returns
   `{summary, swaps: [{cut, add, role, reason, quote}]}` validated against a strict JSON schema. It is told
   not to state numbers. Server-side refusal fallback (`fallbacks: "default"`) is enabled for Sonnet and
   Opus. Each run's cost is computed from its token usage and the price table in `apps/web/lib/models.ts`.
3. **Checks (code):** a swap is rejected automatically if the add is not in the candidate list (with the
   specific reason when known: banned, off-color, …), the cut is not in the 99 or is the commander, or it
   repeats. "Why this card" shows the model's quote only if it appears verbatim in the card's Scryfall text.
4. **You decide:** accept (applies one-for-one to the list and re-audits), reject, or undo each swap, with a
   before/after table. A list is shown as final only when it passes size, legality, color identity and the
   Game Changer cap.

### How this deck wins (deck page → Overview)

- The app reads every card's rules text and suggests, first, **the deck's strategy**: what it's built to do every
  game. It looks for the theme the payoffs and the commander share (extra card draw, spellslinger, aristocrats,
  tokens, +1/+1 counters, lifegain, artifacts, enchantress, landfall, graveyard, blink, theft, tribal, "any number
  of" engines), and says which cards make it happen, what the payoffs give you (Treasure, tokens, cards, removal…)
  and how that closes the game, naming the combos that fit. E.g. "Extra card draw, led by Bard, King of Dale …
  closes by flooding the board, then Moonshaker Cavalry; or Faerie Mastermind + Smothering Tithe + Bard".
- Then **ways to close the game**, each with the cards it relies on:
  "any number of" engines (e.g. 19 Sphinx's Approach and the Sphinxes it fetches), emptying your own library into
  Thassa's Oracle / Jace / Laboratory Maniac, Commander Spellbook combos, other "you win the game" cards, poison,
  draining the table, milling opponents, commander damage, going wide with tokens, and combat.
- Combos come from **Commander Spellbook** (the same call as the bracket estimate): only the ones it marks as
  relevant, each with a link to its Spellbook page (steps, prerequisites, mana needed).
- **One card away** lists Spellbook combos the deck is one card short of, ranked by how much of the deck (and the
  primary plan) they use, with whether the missing card fits the deck's colors, bracket and Arena setting. When
  you tune, the missing cards that fit are added to the candidates and Claude is told which combo each completes,
  to add only if it fits the primary plan. New two-card combos are offered only when the bracket allows them.
- **Ask Claude for more ideas** has Claude read the whole list too; card names it gives are checked against the deck.
- Choose one **primary** plan, plus any number of **backups**, or **write your own**: cards from the deck named in
  your text are found and protected. **Make primary** swaps a backup to the front. Once a primary is chosen, the ways to close the game stay listed
  underneath so you can add any as a backup.
- Tuning builds toward the primary, and its key cards are never cut. Backups stay possible: only their finishers
  (the cards that actually win) are protected, their other cards may be trimmed to make room for the primary, and
  tuning adds no new cards for them. A rejected cut says why, e.g. "protected (primary win condition: …)".
- The plan steers tuning, the deck summary and the primer. In simulation evidence the protected cards are never
  counted as "stuck in hand" or "never cast", and tuning is told how often Forge's AI actually played them, since
  the AI often plays engines and alternate wins poorly.

### Sandbox (deck page → "Sandbox")

A tabletop for the deck where you move the cards yourself; no rules are enforced (use the Play tester for that).

- Your 99 shuffled with seven in hand and the commander in the command zone. **Mulligan** (London: the first one is
  free, then a **Bottom** button on each card in hand until you've put enough back), then **Keep, on the play** or
  **on the draw** (the play skips the first draw).
- Click a card in hand (or the command zone) to put it onto the battlefield; click a permanent to tap or untap it. Drag
  any card to another zone or pile. **⋯** (or right-click) on a card: tap, move to any zone (top or bottom of the
  library too), +/− counters (+1/+1, −1/−1, loyalty, charge, shield, or any name), a token copy, turn it over.
- **Next turn** (N) untaps everything and draws a card. **Draw**, **Look at top**, **Scry**, **Surveil** and **Mill**
  take 1–10 cards; **Search library** lists it by name with buttons to move a card anywhere; **Shuffle**, **Token**
  (name, P/T or a note, how many, tapped), life +/−.
- **Undo** (Ctrl+Z) steps back through everything; a log lists each action by turn. The game is saved in this browser
  and comes back after a reload (until you change the deck or press **New game**). Tokens disappear when they leave the
  battlefield; anything leaving it loses its counters and untaps.

### Play suggestions (Sandbox and Play tester)

All advice comes from the **Coach**: a sky-blue box with a "Coach" label, the same everywhere (right under the prompt
bar in the Play tester, beside the board in the Sandbox, inside question dialogs). Sky blue is used for nothing else,
so it never looks like Forge's marks (green = playable, purple = pick, yellow = chosen). Turn it off with the **Coach
on** checkbox (remembered in this browser).

- **Game plan.** At the start of each game (Play tester and Sandbox) the Coach shows how to play the deck:
  - how it wins: the main plan and backups (yours if you chose them on the deck page, otherwise the app's reading)
    with their finishers;
  - your commander's abilities, each tagged Static (always on), Trigger (happens on its own: watch for it),
    Ability (you choose when) or Condition (only while it holds);
  - early, mid and late game: land drops and the cheap ramp to cast first, the turn your commander comes down, what
    to build toward, card draw, when to spend removal and wipes, which finishers close, what to tutor for, the
    combos, and the protection to hold up when you go for it;
  - what a keepable hand looks like for this deck;
  - how it really wins in simulations (and a warning when the main plan is a combo the robots rarely assemble).

  After your first turn it folds to one line ("Game plan: …"); **Show the plan** opens it again.
- **What to touch is highlighted.** Each suggested card glows sky blue and carries its step number (1, 2, 3…) matching
  the numbered list in the Coach box. When the coach answers a Yes/No question (keep or mulligan, mill or not), the
  button it recommends glows the same way. Nothing glows on a close call.

- **Keep or mulligan** (Sandbox before you keep; Play tester when Forge asks "keep your hand?"): Keep or Mulligan,
  marked "close call" when it's borderline, with the rationale as points for (+) and against (−) the hand:
  - lands, and the cheap ramp that makes up for a missing one;
  - the odds of a 3rd land by turn 3 and a 4th by turn 4, from the lands left in your library (on the play unless you
    chose the draw);
  - colors: which spells wait on a color the hand can't make (ramp counts only if you can cast it);
  - what you can cast by turn 3, card draw to dig, and whether the commander comes down on curve;
  - what a mulligan costs: the first is free in casual Commander (you draw seven again), later ones cost a card each.
    A free mulligan tips close calls toward shuffling; once it's spent, they tip toward keeping.

  Then what you'd play on turns 1–3 if you kept and drew nothing useful.
- **Each turn**: which land to play, then which spells to cast in order, from the mana you actually have: untapped
  lands, rocks and mana creatures that aren't summoning sick (plus floating mana in the Play tester). It pays each
  colored pip from a source that makes that color, casts rocks first so their mana counts, and adds the commander
  tax. Among the plays that fit, it prefers ramp early, the commander on curve, then card draw, threats and finishers;
  a land that enters tapped is played on a turn you don't need the mana.
- **Extra land drops and landfall**: it uses every land play you have this turn. In the Play tester the count comes
  from Forge; in the Sandbox from permanents like Azusa, Exploration or Oracle of Mul Daya. If you cast one this turn
  it says to play the extra lands after it ("…cast Azusa, Lost but Seeking, then play Forest and Island (extra lands
  from Azusa)"), including lands Forge won't let you play until Azusa resolves. Each land's reason names the landfall
  triggers it sets off (e.g. Muad'Dib's mill).
- **Hold**: removal, wipes, counterspells, protection and other instants or flash cards are kept for the right moment
  instead of being cast into an empty board. Permanents that remove or protect (Flickerwisp, a Honden) count as
  plays.
- **Mill or not**: when Forge offers an optional mill (Muad'Dib's landfall: "Do you want to mill one card?"), the Coach
  says Mill or Don't mill, with reasons, and the Yes or No button glows:
  - if you can see the top card (Muad'Dib), whether it's a card you want to draw next: a key card (win condition,
    tutor, wipe) or a good draw (card draw, removal, early ramp) stays; a land stays when you have none in hand and
    few out, and goes when you have plenty; an expensive spell you won't cast soon goes;
  - delirium: a card that adds a new type to your graveyard counts for milling, and one that reaches four types
    (turning on delirium) counts a lot;
  - graveyard value: flashback, escape, unearth and the like are still usable from the graveyard, and a deck with
    several cards that use the graveyard leans toward milling;
  - library size: with under 5 cards left it won't mill, so you don't lose by drawing from an empty library.

  A blind mill (you can't see the card) doesn't change what you draw on average, so without delirium or graveyard
  synergy it says either answer is fine.
- **Surveil and scry**: in the dialog the Coach says which cards to keep on top (best first) and which to send to the
  graveyard or bottom, with the same reasons per card. **Set it up** arranges the list that way; you still press Done.
- **Where it sits**: on wide screens the Coach has the right-hand column, with the game log one tab away (**Coach |
  Game log**); clicking a life change's cause switches to the log. On smaller screens it sits under the prompt.
- **Turn checklist**: the top of the Coach box lists your turn: land drop (with the land to play, and "2 of 3" with
  extra land plays), each spell the Coach suggests (including ones a land drop opens up), attack, and mana left open.
  Each line ticks itself off from the board as you play; after combat, a missed land drop, an uncast suggestion or
  unused mana turns amber. Mana kept open is fine when you're holding up an instant, and it says so. On an
  opponent's turn it lists what you can respond with and tells you when they attack you.
- **Mana bar**: next to the prompt buttons, one pip per mana maker you control (lands, rocks, dorks) in its colors,
  with "Mana 3/5" untapped of total; tapped and summoning-sick ones are faded, and hovering a pip names the card.
  If you press End my turn (or Next from your second main phase) with mana unused and a spell still castable, the
  Coach asks first ("You still have 3 mana unused and can cast …") with Keep playing / Pass anyway. Instants the
  Coach says to hold up don't count. The warning follows the Coach on/off switch.
- **Hand at a glance**: when you have priority, cards you can't play right now are faded with the reason on the card:
  "Needs 2 more", "Needs {G}", "Land drop used", "Main phase only" or "Your turn only". A card is only faded when
  the reason is clear, so one Forge hasn't caught up on yet isn't marked. Tags in the corner mark Landfall cards (and
  every land in hand while you control a landfall permanent, with what it triggers on hover) and Delirium cards
  ("Delirium 2/4", green when on).
- **Keyboard shortcuts** (press `?` or the Keys button for the list): Space/Enter the main button, E end my turn,
  L play a land (the Coach's pick), C play the Coach's next numbered card, Z undo, Y/N answer yes/no questions,
  K/M keep or mulligan, G/X your graveyard/exile, T Coach or Game log, H Coach on/off, F full screen. Keys are ignored
  while you type or a question dialog is open, and End my turn by key still gets the unspent-mana check.
- **Phase bar and stops**: the steps along the top show where Forge stops for you to act, underlined, for whoever's
  turn it is (yours: both main phases; theirs: declare attackers and end of turn). Click a step to add or remove a
  stop; the rest pass on their own. Your choice is remembered in this browser. **Smart pass** (on by default) also
  passes a standard stop when you can't do anything there, the way Arena does, and says so briefly ("Passed Main 2:
  nothing to do"). Your first main phase, your own spells on the stack and stops you added yourself always hold, except
  a trigger that can't do anything: an Equipment's or Aura's "equipped/enchanted creature" ability while it's attached
  to nothing (Sting, the Glinting Dagger triggers every combat) resolves on its own.
- **Focus mode** (the Focus box in the top bar, on by default): with two or more opponents, each opponent's board folds to
  one line (creatures, total power, the biggest threats, lands) and opens on its own on their turn, when they attack
  you, or when you're picking one of their cards; click "Show board" to open one yourself. The turn checklist shows only
  what's left to do, and the hand and Coach drop their help text.
- **Seeing what died**: a permanent that leaves the battlefield stays in its spot for 5 seconds as a faded "ghost"
  outlined in red, labelled Died, Destroyed, Exiled, Bounced or To library (a folded board says "☠ 3 just left: …").
  When 3 or more creatures go at once (a board wipe), a strip sums it up until the turn ends: what caused it and
  whose creatures went. With "Pause on wipes" (on by default) the robots wait until you press Continue, and the ghosts
  stay while paused.
- **Add and remove cards** (deck page, Cards tab): type a name (it looks cards up as you type) and press Add; ✕ on a
  card removes one copy. Going over 100 is fine: a notice above the tabs says how many to cut. A card outside your
  colors or already in the deck is flagged.
- **Export** (Share & print tab): Copy for Moxfield, Arena, MTGO or Plain text copies the list in that app's format in
  one click and shows it; Download saves the shown format. Arena gets "Commander" and "Deck" sections and front-face
  names; MTGO gets the commander in the sideboard and split cards as "Fire/Ice".
- **Card views** (Cards tab): group by Role, Mana value or Type, and show them as Stacks (name bars overlapped; hover a
  card to open it in place), full Images, or Text. Both choices are remembered. ✕ on any card (on hover in the image
  views) removes it.
- **Games page** (`/games`, **Games** in the menu): the games in progress (play tester, your games, robot games), with the turn, how long ago it
  started and whether a tab has it open, plus Open, Stop and Stop all. The header shows "N games running" (it links
  there), and the Play page lists them at the top. Games keep running when you close their page.
- **Game logs** (Games page → Game logs): every game on the table writes a log, one JSON line per event: your clicks
  and buttons, what Forge asked for, how long Forge took to answer (`reply`, when 0.5 s or more), clicks Forge never
  answered and what it was waiting for instead (`no-reply`), each turn and phase with hand, battlefield and library
  sizes and the state's size, every line of Forge's own game log for all players (`game`: "Rocco cast Rocco, Street
  Chef", "Rocco played Plateau", attacks, triggers, losses), questions, warnings, Java errors, and moments the page itself froze (`page-freeze`).
  Saved in `data/game-logs` (never in git; the newest 100 kept, 25 MB each at most). Download one with
  **Download log** to send in a game that hung or misbehaved.
- **Rituals** (Dark Ritual, Cabal Ritual): the Coach suggests one only when its mana lets you cast something you
  couldn't otherwise this turn, and says what. It never counts a ritual as a reason to spend mana or hold it open.
- **Ask Claude why** (Coach box, play mode): sends Claude the board, your hand, the card texts, the recent log and what
  the Coach says now. Claude says whether it agrees, why, and what it would play instead. You can type your own question.
  It runs only when you press the button, on the model picked on the deck page, at low effort so the answer is quick.
- **Claude's review** (after a game): a written review from your recorded decisions, the Coach's review and the game
  log: how it went, what you did well, the turning points, and what to try next game. Only on request.
- **Tokens**: identical tokens show as one card with a count (×5). They have to match in everything you can see
  (tapped, attacking or blocking, summoning sickness, counters, damage, power and toughness), so when two of five
  Soldiers attack you see ×3 at home and ×2 attacking. A click uses one token: the one Forge wants picked, else the next.
- **Equipment and auras**: shown as small cards under the creature they're on, and clickable like any other card. Equip moves equipment to another creature you control; the rules have no "unequip", so with no other creature it stays where it is.
- **Taxes you're asked to pay** (Rhystic Study, Mystic Remora, Smothering Tithe, upkeep costs): the bar reads "Pay {4}
  for Mystic Remora?" with **Pay automatically** and **Don't pay**. Don't pay declines the tax and lets the card's effect
  happen; it never cancels your spell. Only paying for a spell you're casting offers **Cancel the spell**.
- **Tokens and lands on the table**: tokens without a picture show as small cards with an icon by kind (💰 Treasure, 🔍 Clue, 🌊 Serpent, 🐾 Beast…). Lands sit at the bottom of each board, one chip per land name with ✓ untapped and ✗ tapped counts.
- **Send to Claude** (Games page and the table header): puts a game's log in a private GitHub repository of yours so a Claude Code session can read it and look into what happened. Set `CLAUDE_LOG_REPO` in `apps/web/.env.local` to that repository's git URL (it must be private and separate: the app's own repository is refused). Pushing uses this computer's git sign-in (`gh auth login` then `gh auth setup-git` if you haven't). Each send adds a readable summary (`logs/<game>.txt`: game lines, robot plans, warnings and errors, plus your note) and the full log.
- **Smarter robots** (play games, needs an AI provider; on by default, switch it off on the Play page): before the game, the AI reads each robot's deck (once per deck version) and writes a game plan: key cards to cast first, cards to hold until they're worth it (board wipes until opponents have more creatures, finishers until lethal is near), and what a keepable opening hand needs. It also writes a playbook for each planeswalker card: ordered rules over simple board checks (ultimate when it can, a minus to kill a big attacker while the walker survives, tick up when threatened). Your deck gets a plan too, so the robots know its threat cards. The bridge (`Robots.java`) follows the plans: loyalty abilities, cast order, holding cards and mulligans. It also reads the table: it scores each player by board, threat cards on the battlefield and hand, and when one opponent is clearly closest to winning (you included), robots send attacks at them where the attacker survives a block and aim single-target removal at their biggest threat. The game log says when a robot focuses someone; Forge's own AI decides everything else and whenever no rule fits. Guardrails: each walker ability is handed over at most once per turn, targeted abilities still need Forge's AI to find a target, only spells are swapped (lands and other abilities stay Forge's call), mulligans down to five follow Forge, writing plans waits at most 45 seconds, and if the code doesn't compile against your Forge version the bridge is built without it. The start banner says when robots follow plans. Batch simulations use Forge's own simulator and don't use plans yet.
- **Build follows your plan**: cards or kinds of cards your plan names ("superfriends with all the Chandras", "Elves", "proliferate") are searched for on Scryfall first and marked for the AI, which builds around them even when EDHREC's page for the commander has none. Planeswalker plans get walkers spread across the curve, with cards that protect them and add loyalty. The bracket to build is a row of five buttons with what each allows.
- **Random opponents** (Play page): instead of ticking opponent decks, choose 🎲 1, 2 or 3 random. The robots are drawn from your gauntlet decks (or all your other decks, if you have too few gauntlet decks) when the game starts, so you find out who you face at the table. The choice is remembered.
- **Moxfield opponents** (Play page): paste public Moxfield deck links (one per line) to play against them without importing. They're loaded for the game only and stay out of My decks, Rankings and the gauntlet; the same link reuses its copy and is fetched again after a day. They count toward the 3 opponents and mix with picked or random ones. Moxfield blocks cloud servers and VPNs, so this works from your own connection.
- **Why cards left the battlefield** (game log): Forge only says "X was put into Graveyard from Battlefield". The log now says what happened (☠ died, ⊘ exiled, ↩ returned to hand) and why: the spell or ability that targeted it, the damage it took and from whom, its own ability (fetch lands), its controller losing, or the untargeted spell just cast (a board wipe). When the log holds no clue, it says so and names the usual causes. The summary sent with Send to Claude carries the same lines.
- **Loading bar at game start** (Test this deck, Play, Watch): the step the server is on (checking Forge, compiling the game bridge, loading the decks, robot plans, starting Forge), how long it has taken, and a bar that keeps moving. A slow step says why; a stuck one (deck loading over 2 min, the bridge compile over 4 min) stops with a message instead of hanging. Each step is also in the app log with its time (`[table] …`).
- **Faster game starts:** the robots' AI plans are written while you pick the decks on the Play page (random opponents are drawn then, still secret until the table), so Start rarely waits on them. A game waits at most 15 s for plans it still lacks; the rest are saved for next time.
- **Comment bubbles:** game notices that name one card on the table, and Table read notes, appear as rounded bubbles next to that card with a tail pointing at it; they follow the card as the board moves. Notices about several cards or cards off the table (a look at your library) stay in the bottom-right corner.
- **Why a card is dimmed:** when Forge refuses a card you can pay for, the card names the permanent stopping it (⛔ Void Winnower, Rule of Law, Drannith Magistrate, Teferi, Grand Abolisher, Gaddock Teeg…); hover for the rule.
- **Hide the side panel** for more table room: the » next to the Coach and Game log tabs (or P) folds them into a slim rail on the right; click it (or P again) to bring them back. The Coach's numbered cards still glow on the table while it's hidden, and the rail shows a pulsing dot while the Coach has advice for a decision you face. Links that open the log (a wipe's cause, a Why) open the panel again. The choice is remembered.
- **Secret Lair art** (a box in the table's top bar, off by default): every card that has a Secret Lair printing shows that art instead, on the table, in hover previews and on the deck pages. Cards without one keep their usual art. Lookups come from Scryfall and are remembered in the app's database for two weeks.
- **How do I win from here?** (bottom of the Coach, any time in a game you play): the AI reads the board, your hand, the cards still in your library (your decklist minus every card seen) and your deck's plan, and answers with where you stand, the most realistic route to a win, the steps in order, who stands in your way and how to handle them, a backup plan and the mistake to avoid. Runs only when you press it (a few cents with Sonnet); the answer stays until you ask again and says when it's from an earlier turn.
- **Table read** (play games, needs an AI provider): each time an opponent puts a new nonland card onto the battlefield, a bubble appears over it with the one thing to remember in large bold text ("Remove it at 0 life and they lose"), what you can do about it, and a folded "What it does" with the full explanation. One bubble shows at a time ("Next card" moves on); close it with ×, reopen it from the panel's "Cards read" list. A threat whose card leaves the battlefield drops out of the list, and the list is asked for again. The panel under the Coach keeps urgent alerts and "Use now" large and the threat list small. A card that keeps a player in the game at 0 or less life (Georgiou, Platinum Angel) raises a live alert once they're at 0: remove it and they lose. Turn it off with the panel's checkbox; notes go to the game log too. To keep costs down it asks once per turn at most (all of that turn's new cards together), reuses the note for a card name it already explained this game, and on Anthropic runs on Claude Haiku whatever model you picked (set `TABLE_READ_MODEL` in `.env.local` to change it).
- **Attack taxes and losses**: when someone pays to attack past Ghostly Prison, Propaganda or similar, the game log says what they paid and which card asked for it, and the bar at the top shows it for the whole combat ("🪙 Teval DeckTek paid {6} to attack you with 3 creatures (Ghostly Prison)"), so you see the payment while you choose blocks. When a player is knocked out, it says why (life, 21 commander damage, poison, an empty library, a card, or conceding). Commander damage shows under each player as "Ygra: 15/21 commander damage", in red from 14.
  To move equipment, click it and use Equip again on another creature (there's no "unattach" in the rules; it also
  falls off if the creature leaves).
- **Card pictures in questions**: each row of a choice box (the order of simultaneous triggers, pick a card…) shows a
  small picture of the card it's about (for an ability, its source); hover it for the full card.
- **Counters in the log**: Forge doesn't log counters, so the bridge writes them in: "Essence Channeler gets a +1/+1
  counter (now 2)", "You get a rad counter (now 3)". The board is also sent the moment a counter changes.
- **Counters**: when a permanent gets or loses counters it glows (green for added, red for removed) and what changed
  floats up off it ("+1/+1 ×2", "−1 loyalty"). Its badge reads "+3" for +1/+1 counters, "−2" for −1/−1, "4 loy"…
- **Grow turn** (header checkbox, 3+ players): every board keeps its spot (opponents along the top in turn order after
  you, you along the bottom), and the board of the player whose turn it is grows to about 60% of the screen, with bigger
  cards. On your turn, your board takes the larger share of the height.
- **Looping robots**: Forge's robots can repeat a combo forever (Kinnan and Basalt Monolith for endless mana, then
  bouncing and recasting creatures) without ever winning. When the log shows one robot repeating a few actions 8+
  times in a row, a banner names the loop and offers "Call it" (the game ends with that robot as the winner) or
  "Keep watching" (asks again in 3 minutes). Simulations already end such games at their time limit.
- **Targets**: any spell or trigger that asks for a target (an enters or cast trigger like Ugin, Eye of the Storms'
  exile, removal, burn) gets a plain title ("Choose a target for Ugin… (optional)"), its ability text, and a "Targets"
  panel with every card you may pick, by owner, even on folded boards. The Coach numbers its pick (an opponent's most
  valuable permanent for removal, your own best creature for a boost, an opponent's face when nothing else is worth
  it). Space and Enter never skip an optional target; "No target" does.
- **Blocking**: when creatures attack you, "Block which attacker?" under the prompt lists each attacker (whose it is,
  and who blocks it so far) and your untapped creatures. Click an attacker, then your blocker; the board updates as you
  go, and the Coach's pairs share a number.
- **Choosing a player**: when you attack with several opponents, or a spell or ability targets a player, buttons under
  the prompt list each player with their life; the one you're attacking is marked, and the Coach's pick glows.
- **Rad, energy and other player counters**: each player's counters show next to their life (☢ rad, ⚡ energy, ★
  experience, 🎟 tickets), with what they do in the tooltip. With rad counters on you, the Coach says what the next rad
  trigger will do (mill N, lose about N × your deck's nonland share), then reports what it did. When an effect gives a
  target player rad counters it glows the opponent lowest on life; for +1/+1 counters on "up to X target creatures"
  (The Wise Mothman) it numbers your own creatures, fliers and ready attackers first.
- **Retrace (and Six)**: graveyard cards you can cast with retrace show in a "Castable from graveyard" row, and the Coach
  plans them with your hand: it keeps your land drop first, then spends spare land cards as retrace fuel ("cast Grizzly
  Bears from your graveyard (discard Forest)"). It explains Forge's "optional costs" question (pick Retrace), numbers the
  land to discard (a spare basic, never your only source of a color), and counts retrace casts in the unspent-mana
  check. In a retrace deck, extra lands are no longer treated as bad draws when scrying, surveilling or milling.
- **Sylvan Library**: the Coach walks you through Forge's four questions, with a step bar: draw two more (Yes,
  almost always), which two of the three cards to choose (numbered on your hand: the one you don't choose is yours
  free), whether to pay 4 life (asked once per chosen card; Yes only for a card you need soon, while your life stays
  above a safe cushion based on what your opponents have on board), and which card to put back (if two go back, the
  better one goes last so it's your next draw). The prompt bar also says each question in plain words.
- **Shocklands** ("Do you want to pay 2 life?"): pay only if the untapped land lets you cast something this turn that
  you couldn't with it tapped (turn 1 with nothing to cast: don't pay). At 5 life or less it's a close call, and with
  an instant to hold up it says so. The Yes or No button glows; the game review counts life paid for nothing.
- **Landfall first**: when a landfall card you're casting this turn (Sabotender, a landfall creature) can be paid
  with mana you already have, the Coach casts it first and plays the land after it, so the land triggers it.
- **Mill, ahead of time**: when your "you may mill" landfall trigger is waiting on the stack, the Coach already says
  whether you'll want to mill, before Forge asks.
- **Attacking**: when Forge asks for attackers, the Coach picks whom to attack (that player's name glows) and numbers
  the creatures to send. It sorts each creature by what the defenders could do to it: nothing can block it, it
  survives any block, it trades at worst, or it would die for nothing. Cheap creatures that would lose a block still go when they outnumber the blockers that could stop them (a swarm). It checks first whether you have lethal (life
  or 21 commander damage), and keeps creatures home when the crack-back could kill you.
- **Blocking**: when you're attacked, the Coach pairs each blocker with an attacker under one number: good blocks (kill
  it and live) first, then fair trades, then walls that stop damage, then chump blocks only if you'd die otherwise or
  to stop lethal commander damage. If the attack is lethal whatever you do, it says so and blocks to save the most life.
  Repeats are grouped ("12 × Goblin Token"). It knows flying, reach, first and double strike, deathtouch, trample,
  menace, lifelink, indestructible, defender and haste. It can't see combat tricks in anyone's hand, and it doesn't
  double-block a menace creature.
- **Game review**: when a game you play ends, the Coach box becomes a review. It recorded each decision as you went
  (keep or mulligan, your plays each turn, attacks, blocks, mills) with what the Coach said and what you did, even
  with the Coach turned off. It shows how often you matched it, a table of the differences with what happened next
  (creatures you lost attacking, damage you took against what it expected), your land drops, and how the game plan
  went: when your commander came down and which key cards you cast, held or never drew. On top, up to five lessons
  for the next game, a missed lethal first. The record stays in the tab (session storage), so a reload mid-game keeps it.
- **Why not the other cards** gives each one's reason: the color you have no source of yet, the cost against the mana
  you have, or a better use of this turn.
- In the Sandbox, the suggested cards are outlined and **Play this** plays the land, casts the spells and taps the
  mana they use (the least flexible sources first). In the Play tester the hint appears under Forge's prompt during
  your main phase and only names cards Forge says you can play.
- These are rules of thumb, not a game engine: it can't see opponents' boards and doesn't read what each card does
  beyond its type, cost, mana and role.

### Open game tabs

A browser opens at most 6 connections to the app at a time, and a game table keeps one open for its live updates. So
a table lets go of its connection while its tab is in the background (it reconnects, with the current board, when you
come back) and once its game is over. Six game tables showing at once (e.g. side by side in separate windows) would
still use them all, and every other page of the app would wait.

### Undo (Play tester and play mode)

**↶ Undo** (or Ctrl+Z) next to Forge's buttons takes back your last action, using Forge's own undo: a land you
played, a spell you cast, mana you tapped. Press it again to go further back. Forge won't rewind past anything that
can't be taken back fairly: a card drawn or milled, a shuffle or other random result, the start of a new phase, an
opponent's action, or hidden cards being revealed. When undo isn't possible, the button is greyed out, and hovering it
says why. **End my turn** always ends the turn (Forge's own Cancel button means "undo if possible, else end the
turn"; the table now keeps the two apart).

### Top of library and delirium (Play tester and play mode)

Forge plays each card's rules; the table shows what they let you see and do:

- **Top of library**: when an effect lets you look at your library's top card any time (Muad'Dib, Prophet Foretold;
  Future Sight; Courser of Kruphix…), it appears face up on your side under **Top of library**. When you may also
  play it (Muad'Dib with delirium), it gets the green ring and the zone reads **Top of library: playable**: click it
  like a card in hand.
- **Playable from exile**: cards an effect lets you play from exile for a while (Rocco, Street Chef; Light Up the
  Stage; Prosper; Jeska's Will) get their own row next to your hand, **Playable from exile**, with the green ring:
  click one like a card in hand. Only the cards Forge says you can play right now are shown (the rest stay in the
  Exile pile). The Coach counts them as cards you hold, plays them **first** because they expire (an exiled land
  before the same land in hand, an exiled spell before early ramp from hand), and says so ("Play Forest from exile").
  The turn checklist, the "mana unused" check and smart pass count them too.
- **Delirium**: if your deck has delirium cards, your seat shows **Delirium 2/4** with four dots and the card types
  already in your graveyard (hover for the ones still missing), turning green as **Delirium ON** at four types. Your
  graveyard stays open as one line of card names (hover one for the card, **Show cards** for the pictures). When a
  card lets you play off the top with delirium (Muad'Dib), the Coach says how many more types you need, or that it's on.
- **Graveyard** and **Exile** are buttons on every seat: click to see the cards, with the graveyard's card types.
- **Hints** count a playable top card as one more card in hand ("Play Forest from the top of your library") and,
  when you can see it but not play it, show it above the suggestion.
- Optional triggers such as Muad'Dib's landfall "you may mill a card" come up as a yes/no question.

### Mulligans

Casual Commander rules everywhere: the first mulligan is free (you keep seven), the second puts one card on the bottom,
the third two, and so on (London mulligan). Forge only gives the free one with three or more players, so in the Play
tester (you and the goldfish) and other two-player games you put back one card fewer than Forge would ask. Forge's AI
opponents in a two-player game still follow Forge's rule.

### Sound

The Forge bridge (Play tester, watch and play tables) runs with Forge's music and sound effects off, whatever your
Forge settings say. Forge's own window, opened from the Play page, still follows your Forge preferences.

### Opening hands (deck page → Overview)

Computed in the browser from the deck as it stands: 10,000 shuffles of the 99 (seeded, so the numbers don't jump
around between visits), each dealt seven and judged by a keep rule (3–5 lands; 2 lands with cheap ramp or two spells
costing 2 or less; 6 lands with ramp or draw), with London mulligans (the first one free, as in multiplayer Commander;
cards to the bottom are the excess lands or the most expensive spells). Then the first turns' draws, on the play unless
noted. It shows:

- the share of first sevens you keep, mulligans per game, and the odds of casting your commander on curve with lands plus
  cheap ramp (on the play and the draw);
- lands in the opening seven (0–7), and the odds of hitting every land drop through turns 1–6, on the play and the draw;
- the odds of holding at least one ramp, card draw, removal, tutor, protection or board wipe card in your opening hand and
  by turns 2, 4 and 6 (using the deck's role tags), and of having a source of each of your colors by turns 1–4;
- the odds of drawing any one card by turns 1–10 (natural draws only), and sample hands with the keep verdict and why
  (**Deal new hands** for more).

## Export, primer and versions (Milestone 5)

- **Export:** the current list in Moxfield-importable text (commander first, then A–Z, Scryfall names)
  with Copy / Download, and a change log of every accepted swap with its reason.
- **Moxfield primer** (markdown with `[[Card Name]]` links): card groups (themes such as Shrines, then
  roles), combos and all numbers are written by code. Optionally Claude writes the idea, how it wins, the
  game plan and a mulligan guide from your deck plan; every `[[link]]` is checked against the list and
  links to cards not in the deck are removed and reported. "Basic primer (no AI)" costs nothing.
- **Deck summary** (top of the deck page): a few lines on what the deck does, plus sections you open one
  at a time. *How it wins* (Claude names 1–3 routes and their key cards, checked against the list),
  *Game Changers* (from the official list, with your bracket's limit), *Infinite combos* (from Commander
  Spellbook, with whether every piece is in the deck) and *In simulations* (from the latest run: how each
  win happened, such as combat damage, a combo or finishing off a worn-down table, each win's label, the patterns
  across games, and who knocked you out).
  The **combo tracker** reads the game logs: for each combo, how many games it was assembled in, the
  average round, and how many of those games were won. Numbers are counted by code; Claude writes only the
  prose, once per deck version and latest run (it is saved, so page loads cost nothing). The stamp shows
  when and with which model it was written; Rewrite asks again.
- **Print proxies** (Share & print tab): a PDF of the deck at real card size (63 × 88 mm) with a 1.5 mm black
  bleed, gray cut guides in the margins and white cut marks between the cards (still there after the first cuts), laid out like MTG Print (8 per page, landscape) or 9 per page portrait; US Letter or A4;
  commanders first. **Choose printings** shows every card with the art it will print; click one to see all its
  paper printings (newest first, both faces of double-faced cards, crossover art can be hidden) and pick one. Picks
  are saved per deck and don't count as a deck edit. Cards you haven't picked use *Default art*: classic printings
  (no crossover art when a regular printing exists) or the app's. **Double-faced cards** print front and back side by
  side in the same row (never split across rows or pages), or the front only. Split, adventure and flip cards are one
  image. Images are Scryfall's large scans, cached in `apps/web/data/card-images`. Print at 100% / actual size.
- **Versions:** v1 is saved on import; save more with a label; compare any two (cards in/out and every
  check side by side); restore one (the current state is saved first).

## Build a deck from a commander (/build)

1. **Candidates:** EDHREC's page for the commander (the chosen theme, else the bracket page, else all
   decks) plus Scryfall role searches. EDHREC is optional and isolated (`packages/core/src/edhrec`):
   public JSON, cached 7 days, 1 request/second; set `EDHREC_DISABLED=true` to build from Scryfall only.
2. **Verification (code):** every card is resolved on Scryfall and must be legal, inside the color identity
   (plus custom rules), allowed by the bracket, and under the optional max price per card.
3. **Slots (code):** the middle of each bracket range (Bracket 3: 37 lands, 11 ramp, 9 draw, 6 removal,
   3 wipes, 3 protection, 30 theme).
4. **Picks:** Claude chooses from the verified pool with a reason per card, or "Basic build (no AI)" picks
   by EDHREC inclusion and synergy. Code fills open slots, keeps the Game Changer cap, avoids pushing
   roles over their maximum, adds nonbasics, splits basics by color pips, then re-audits and repairs role
   counts. The result is always exactly 100 cards, saved as a new deck with notes on why each card is in.
5. **Deck-building rules:** for commanders like Seluma (Rulebreaker: Angels of any color, any basics) the
   builder splashes up to N colors (chosen in the form, default 2) for the off-color cards the rule allows,
   picks the colors the best candidates need, and pays for them with basic lands only.
6. **Repair (code):** after picking, roles below their minimum are filled, roles over their maximum are
   trimmed, and the curve is brought inside the bracket's average, without pushing any count out of range.
   Tests build Seluma and Hei Bai in every bracket (and with greedy picks) and require no failing checks.
7. **MTG Arena cards only (optional):** every card, commander included, must be on MTG Arena. The list
   comes from Scryfall (`game:arena game:paper`, about 80 pages, cached for a week). Arena-only digital
   cards (Alchemy) are left out because Forge can't simulate them. The price cap isn't used. The deck is
   marked "MTG Arena", and tuning it later (by you or the auto-tuner) only suggests Arena cards.

## Simulated games (Forge)

**Which Forge is used:** the app looks for Forge in Applications, your home folder, Downloads and Desktop (and one folder
deeper) and uses the newest version it finds, including `FORGE_DIR` if set. To use a specific one, click **change** next to
"Forge:" on the Play page or a deck's Simulate tab; choose "Go back to automatic" to undo.


Each deck's report page can run four-player Commander games between your saved decks using
[Forge](https://github.com/Card-Forge/forge), a free, open-source Magic engine with computer players.
The app writes each deck as a Forge `.dck` file, runs `forge sim -f Commander`, and reads the results:
wins per deck with a 95% range, draws and timeouts, game length, and how this deck lost. Runs are saved
per deck so you can compare versions. Forge's AI plays simply, so use results to compare decks, not as
absolute win rates.

Setup on a Mac (once):
1. Install Java 17 or newer (e.g. Temurin from adoptium.net). Check with `java -version`.
2. Download the latest Forge desktop release from https://github.com/Card-Forge/forge/releases and
   unpack it, e.g. to `~/forge` (the folder that contains `forge.sh`, `res` and a `forge-gui-desktop…jar`).
3. Add `FORGE_DIR=/Users/<you>/forge` to `apps/web/.env.local`. Optional: `FORGE_JAVA` (path to java),
   `FORGE_MEMORY` (default `3g`).

**Random table ("like walking into a game store").** On the Simulate tab, choose *Random table* instead of
picking opponents: the app seats three random Gauntlet decks whose **measured** power is near yours (same bracket
first, then one bracket away; never two with the same commander). *Shuffle* deals another table. *Fill the pool*
imports 12 popular commanders' EDHREC average decks at the bracket your deck measures as (skipping commanders
already there), plus a few recent top-4 tournament decks for Bracket 4+ decks when `TOPDECK_API_KEY` is set.
Reports of these runs say "random table".

**Store night (a new table every few games).** On the Simulate tab, *Store night* plays your deck against a new random
table every 2, 4 or 8 games, drawn from the opponent pool near its measured power: it goes through every opponent
before repeating one, never seats two decks with the same commander at a table, and plays several tables at once.
The night's page (Simulations → Store night) shows the overall result with its likely range, **Who beat you** (each
opponent's wins at tables with you), why you won and lost across all tables, and each table's report. Tuning uses all
the night's games (runs of the same deck version pool). A bigger pool means more variety: *Random table → Fill the
pool* adds 12 decks at your bracket.

**Automatic testing (Simulations → Automatic testing).** Switch on **Test this deck** (deck page, top right) and each
new version of that deck is tested without you: 60 games against varied decks (a store night, new table every 8 games)
plus 32 games on its benchmark table, so the Progress tab can judge every change. It runs during the overnight hours
(default 1–7 AM, adjustable), only when the Mac is on power (macOS `pmset`; can be turned off) and nothing else is
playing; one job at a time, least-tested deck first. **Run now** works through the queue immediately at any hour and
then stops; **Stop** finishes the tables in play and pauses until the next night. At the end of the hours it starts
nothing new. A log shows what it did. It starts with the app (`instrumentation.ts`); keep the Mac awake overnight.

**Auto-tuning (deck page → Tune → Let the app tune this deck).** Pick a target win rate and switch it on. Each round
the app plays a fixed **test suite** (10 tables × 4 games against varied decks near the deck's power, same shuffles
every round), lets Claude pick 2–3 swaps from what the games show, applies them (a saved version), plays the same
suite again, and **keeps** the swaps only if win rate didn't drop and either it rose or what the swaps targeted
improved; otherwise it **undoes** them. When the suite win rate reaches the target, it's confirmed on a fresh suite
(new tables and shuffles) before it stops; three rounds in a row without improvement stop it as a plateau (*Keep
tuning* resumes). It runs in automatic testing's hours or with *Run now*; a suite in play finishes even past the hours,
and one cut off by a restart is replayed. If you edit the deck yourself, tuning starts over from your version.
If the starting list is already at the target, it's confirmed on a fresh suite first and nothing is changed if it holds.

**Swap history.** Every swap you accept, reject or undo, and every swap the auto-tuner keeps or undoes (with what it
measured), is recorded per deck. Tuning, manual or automatic, gets the history and is blocked from bringing back a card
that was cut and stayed out, cutting one that was added and kept, repeating a swap that failed, or cutting a card whose cut
was part of two auto-tune rounds that played worse. The history is on the
Tune tab.

**Updates never interrupt a simulation.** The auto-update script (`scripts/dev-sync.sh`) restarts the app after an
update, which would kill running games, so while a run or a store night is playing it holds updates (the footer says
so) and its watchdog doesn't restart a slow app. Updates install as soon as the games finish.

**Games at once.** A run can play several games side by side, each in its own copy of Forge ("At once" next
to Games; Auto picks what the computer can handle: a free processor core and about 4 GB of memory per
game, up to 4). Two at once is about 1.8× faster. Each copy gets its own seed (the run's seed + 1, + 2…)
and a fixed share of the games, so repeating a run replays exactly the same games. Override Auto with
`FORGE_PARALLEL` in `apps/web/.env.local`, and the memory per copy with `FORGE_MEMORY` (default 3g).

### Simulation reports (/sims)

Every run now records each game's full log. The **Simulations** page lists all runs and starts new ones; open a run to see:

- **Each deck's results** with a 95% range for its win rate, so small samples aren't over-read.
- **What the games show**, per deck, counted from the logs: missed land drops, how fast it starts, how often the commander
  is cast and recast, cards discarded at hand size, how it loses and to whom, which of its cards did the damage, which
  opponent cards hurt it most, and card-by-card numbers (games cast, wins when cast). Forge doesn't log draws, so "never
  cast" can mean "never drawn".
- **Every game**, with a life-total chart and a round-by-round replay (lands, spells, attacks, damage, cards lost,
  eliminations); tick "every event" for the full log.
- **Improve this deck from these games** opens the deck's tuning with that run selected. The findings add candidate
  searches for the roles they point to (e.g. removal and wipes when it dies to attacks), and Claude gets the evidence:
  problems to fix, cards that did the work (never cut), cards rarely cast or often discarded (cut first), and threats.
  Every swap still goes through the usual checks.

Runs made before this update keep their totals but have no game logs.

**Why it won / why it lost** (top of each deck's report): how its wins happened and the cards that did it;
why it lost, when, how much of the life it lost came from attacks, and which opponent and cards did most of it.

- *Every win gets a label*: how it was won, plus the card that did most of it, e.g. "Life drain · Northern
  Air Temple", "Burn · Purphoros, God of the Forge", "Poison · Vishgraz, the Doomhive" or "Alternate win ·
  Laboratory Maniac". The methods are combat, burn (damage that isn't combat), **life drain**, combat and
  spells, commander damage, poison, decking, combo, alternate win, and three for wins where it did less than
  30% of the damage: *finished off the table* (it dealt the final blow after the others wore the table down),
  *opponents knocked each other out* (another deck took out the last opponent) and *last one standing* (the
  log doesn't say who). Life drain is life lost without damage ("each opponent loses 1 life"); Forge
  logs it as a bare life change, so the app credits it to the card that was on top of the stack when it
  happened. Life paid to your own cards doesn't count. This applies to old runs too.
- *Knockouts, in order*, under each game: who went out in which round, how (life, poison, ran out of cards,
  commander damage) and to which card and deck. Forge doesn't log whose poison counters they were: when only one
  other player was still in, they get the credit, marked *(inferred)*. Running out of cards is never credited,
  since the log can't tell milling yourself from being milled.
- *Patterns across games* (4+ games, 2+ wins): the usual way it wins; whether it often wins only because
  the others knocked each other out; the card that most often deals the final blow; cards it wins much
  more often with when cast, and cards cast mostly in games it loses; whether an early commander (by
  round 4) matters; and whether it wins the long game or wins early or not at all.
- One line per game, with its label and a Watch link.

*About Forge:* its AI is best at attacking. It casts a Lab Man or Oracle when it has one, but it doesn't
plan ahead (deliberately milling itself, chaining spells, holding combo pieces), so decks with those plans
win less in simulation than they would in a real game. Findings below are grouped into *Worth fixing* and *Too early to tell*, each with how
sure the app is; runs under 16 games are flagged as a small sample.

**How tuning uses the games (safeguards).**
- *16 games before acting.* Under 16 games, patterns can be luck: tuning then follows the deck checks only, and the
  Tune tab and the Overview's Diagnose step say how many more games are needed.
- *Runs add up.* Runs of the same deck version (same table size, deck in the same seat) are pooled, so 8 games
  tonight and 8 tomorrow count as 16. A repeat of an unchanged table replays the same games, so it counts once.
- *"Never cast" is weak evidence.* Forge doesn't log draws, and held cards look unused. It only counts with 16+
  games, only as a tiebreaker between otherwise equal cuts, and never for removal, wipes, protection (counterspells
  included), combo pieces, protected or Keep-list cards. Cards *discarded unused* from hand twice or more are
  stronger evidence and are listed as good cuts.
- *Every swap names what it fixes* (a problem from the games or a deck check). A swap that names nothing, or only
  that a card wasn't cast, is marked **weak evidence**.

### Progress: is the deck getting better? (deck page → Progress)

- **Benchmark table.** Each deck gets a fixed table of three opponents near its power (picked once; *Change table*
  to re-pick). *Benchmark this version* plays it (32 games by default) and saves a snapshot of the list. More games
  of the same version add up (each batch gets new shuffles).
- **Judged on what the swaps targeted.** Win rate needs hundreds of games to show a small change, so each problem
  gets a per-game measurement that moves with much less luck: commander casts (commander keeps getting removed),
  lands by round 3 and missed land drops, first spell, commander first cast, cards discarded, damage taken and the
  share from attacks, rounds survived, permanents lost. The targets are the previous version's problems plus what
  each accepted swap said it fixes.
- **Verdicts** (icon + word): Better / Probably better / No clear change / Possibly worse / Worse / Too few games.
  Win rate uses Fisher's exact test; the measurements a z-test on per-game values (p < 0.05 better or worse,
  < 0.2 probably). *Latest change* compares with the previous version, *Since you started* with v1.
- **Charts.** Win rate by version (dot = rate, bar = 95% likely range, line = fair share), and one small chart per
  targeted measurement. Hover for numbers; *Show table* for the values.
- **Versions list** with the cards out and in, what the swaps aimed to fix, and *Go back to vN* (the current list is
  saved first). Without a benchmark yet, earlier runs are grouped by version as a rough guide (different tables).
- **Your games.** Every game you play yourself counts toward the version of the list you played: at the table
  against the computer (wins, average finish, how you went out: commander damage, life, conceding…) and in the
  play tester (the turn the goldfish died, average and fastest). They're shown apart from the simulations, since you
  play differently from Forge's computer players, and in each version's entry. Games stopped before they're decided
  (you're still in and no one has won) aren't counted.

### Which version is better? (deck page → Versions)

Pick two versions (saved versions or the current list) and play both on the **same test suite**: the same
tables of varied opponents at your power and the same shuffles, 40 or 80 games each. Version A plays
first, then B. Saved versions are played from their snapshots, so your current deck isn't changed and
these games are kept apart from the current version's results. The verdict compares win rate (Fisher's
exact test), then rounds survived, damage dealt and taken, lands by round 3, commander casts and discards,
and lists the card differences. Accepting suggested swaps now saves the list from before the swaps as a
version first, so you can test "before vs after" and restore the old list if the swaps made it worse.

### Testing a change (seeds, repeats, comparisons)

- Every run records Forge's random **seed**. The same seed, decks and seats give the same shuffles and the same games.
- **Repeat this run** (on a run's page, or "Test the accepted swaps" in Tune) plays again with the same opponents, seats and
  seed, using your deck as it is now. Game N of both runs starts from the same shuffles, so they're compared pair by pair.
- **Compare** shows the verdict (Better / Probably better / Can't tell yet / Possibly worse / Worse), the cards that changed,
  key numbers before and after, which problems went away, and every paired game. The verdict uses a sign test on paired games
  (or Fisher's exact test on wins when runs can't be paired), so luck is accounted for. Expect "Can't tell yet" with few games:
  once a changed card is drawn the games diverge, so 16–32 games are usually needed.
- **Findings carry their evidence**: "seen in 5 of 8 games · moderate". Strong = most of 8+ games; moderate = at least half of
  4+ games; hint = too few games or too rare. Tuning acts only on moderate and strong findings.
- **Brackets**: every deck shows the bracket it's labeled with and the bracket its cards measure as (Game Changers, mass land
  denial, extra-turn loops, two-card combos). Uneven tables are flagged.

## Play against the robots (/play)

You play your deck yourself against Forge's computer players, in Forge's own game window.

1. Choose your deck and up to three opponents (with a power check), then **Send decks to Forge**. They're written to
   Forge's Commander deck folder (macOS: `~/Library/Application Support/Forge/decks/commander`) as `CT - <deck name>.dck`;
   sending again replaces them, and a renamed deck replaces its old file. Override the folder with `FORGE_DECKS_DIR`.
2. **Open Forge (modern look)** starts Forge's newer interface (`forge-adventure.command`; choose Classic Mode), or use the classic window (`forge.command`). Reopen Forge if it was already open.
3. In Forge: Sanctioned → Constructed → Variants → Commander; you are the Human player, the others are AI; pick decks
   from **Commander Decks** (the app's start with "CT - ") and press Start.

Games you play yourself aren't recorded in the app.

## Our own game table (/table)

Play in the app instead of Forge's window. Forge's engine and AI still run every rule; a small Java bridge
(`apps/web/forge-bridge`) runs the game and streams the table to the browser as JSON.

- **Play a seat (Play page → "Play in the app").** You take seat 1 with your deck; Forge's AI plays the opponents you
  picked. Your seat is the bottom row, opponents are above (their hands show as counts only).
  - The bar at the bottom says what Forge wants ("Your move: play a card, or press OK to pass", "Select creatures to
    attack", "Pay Mana Cost", and so on), with **OK** (Space or Enter) and **Cancel**.
  - Green rings mark cards you can play or activate now; a pulsing ring marks cards you can choose. Click a card to play
    it, attack with it, block with it or target it; click an opponent's name to target that player.
  - Mana: OK pays automatically ("Auto"); click a land or a mana chip to pay yourself.
  - Cards you have to choose from that aren't on the table (a library search, a graveyard) appear in a row in the bar.
  - Other decisions (choose cards, order triggers, yes/no, a number) open a dialog.
  - Every player rolls a d20 for who goes first (highest roll starts; a tie for highest rolls again), so each seat has
    the same 1-in-N chance. The rolls are in the game log ("Rolling for first (d20): You 14, Muldrotha 7, … Rocco goes
    first."), and the start-of-game banner shows them ("🎲 d20: You 14 · Rocco 18"). The banner also shows the turn order
    (clockwise: you, then the opponents left to right), and each seat has its number. A short banner marks each new turn.
  - Cards move: they glide from your hand to the stack to the battlefield, tap and untap smoothly, fade out when they
    leave, and attackers slide toward their target with "⚔ who" under them; blockers show "🛡 what they block".
  - The game opens full screen (press F or the button in the header to switch). Opponents' speed can be changed in
    the header; Concede and Leave are there too. Combat damage among several blockers
    is assigned automatically (lethal to each in order, the rest to the last, or to the player with trample).
- **Play tester (Play page → "Test this deck", or "Play tester" on a deck page).** Goldfish your deck: you play it alone
  against a "Goldfish" opponent that has 99 Wastes and no commander, so it plays a land a turn and nothing else (its turns
  pass without stopping). Forge still runs every step for you: untap, upkeep, draw, triggers, counters (prowess and the
  like), the London mulligan and the cleanup discard. A **Play tester** bar adds library tools, each for 1–10 cards:
  - **Draw N** draws through Forge, so draw triggers happen.
  - **Look at top N** shows the top cards in order without moving them.
  - **Scry N** and **Surveil N** open a dialog: keep any cards on top in the order you choose, send the rest to the bottom
    (scry) or your graveyard (surveil). The same dialog is used when a card in your deck scries or surveils.
  - **Search library** lists your library by name (filterable); pick a card to put it into your hand, then it shuffles.
  - **Shuffle**, and **New game**, which ends this game and starts a new one with a fresh shuffle.
  The tools only work on play tester tables, not in games against the AI.
- **Goldfish turn log (deck page → Simulate → Goldfish turn log).** Forge's AI plays the deck alone against the same
  land-only goldfish, 10–40 games at a time (in the background, like other runs). Turn numbers are *your* turns, however
  the coin flip went. The report shows:
  - the median kill turn, the share of games with the goldfish dead by your turn 4–10, the median turn your commander came
    down, missed land drops in turns 1–5 and mulligans, and the cards that dealt the most damage;
  - an average game, turn by turn: lands played, mana value of the spells cast, spells, damage so far, and the most common
    plays on turns 1–4 (late rows average only the games still going, and say how many);
  - every game's own turn log (lands, spells with their mana value, abilities, attackers, damage, the goldfish's life).
  Results are kept per deck version. After you change the deck, goldfish the new version and the panel compares it with the
  last version tested: the cards that changed, and kill turn, kill by turn 8 and 10, commander turn, mana spent on turns 3
  and 5 and missed land drops, each marked better, worse or about the same (with “?” while either side has under 20 games).
  Goldfish runs are kept out of win rates, findings, progress and the Simulations list. Mana abilities aren't in Forge's
  log, and a land fetched by a fetch land doesn't count as played, so "lands played" can trail the lands you actually have.
- **Watch (Play page → "Watch the robots play").** All seats are Forge AI. The table shows life, poison, commander damage
  and tax, command zone, creatures, other permanents, lands (grouped), hands, graveyard/exile, the stack, the phase and a
  game log, with pause, speed and stop. Hover a card for its image.
- The bridge is compiled automatically with your Java's `javac` against the Forge you use (the first game takes a few
  seconds longer, and again after an update). At most two games run at once.

### Splash colors (Rulebreaker and similar rules)

- Sources count what each card really gives: Command Tower, Arcane Signet and other "commander's color identity" cards
  make only the commander's colors; Exotic Orchard-style cards count only for those too; basic-land fetchers count for
  every basic you run. The colors table shows **Dedicated** sources (not shared with another splash color) and **Needs**.
- Checks: **Splash colors: mana sources** (about 8 sources for one pip, 12 for two, 15 for three), **basics for your
  fetch lands** (3+ basics where fetchers rely on them) and **worth their mana** (a splash color supporting only one or
  two cards).
- Tuning: when a splash is short, the tuner searches for fixing that works outside your colors, tells Claude which
  splash colors are short or narrow, and adds **basic land swaps computed by the app** (e.g. Plains → Swamp) marked
  "computed by the app". Swaps that would make a splash check fail are rejected.

## How it wins (Progress tab)

A spider chart on each deck's Progress tab shows the share of its wins that came from each route:

- Combat
- Commander damage
- Spells & abilities (non-combat damage)
- Drain
- Combo & alt win
- Poison & mill
- Survived: the other decks knocked each other out

A lopsided shape means one plan does all the work; a rounder one means the deck has backups.

- **Mixed wins are split.** A win from a mix of attacks and spells counts partly toward each route, by how much damage each did.
- **Comparing versions.** Pick a version (or All versions) and another to compare against. The second is drawn as a dashed orange outline.
- **Table.** The table beside the chart lists the exact shares and win counts.

## Rankings (/rankings)

Every deck ranked by its record across all its simulations: games, wins, losses and win %. Goldfish runs aren't counted. Click any column to sort by it.

- **Ranked only at 10+ games.** Decks with fewer games are listed below the table as "Not ranked yet".
- **Likely range.** The small range under each win % (and the whisker on the chart) is the 95% interval. When two decks' ranges overlap, their order isn't settled yet; more games will tell.
- **vs. chance.** The win rate compared with what luck alone would give at the deck's pod sizes (25% in 4-player games). It turns green or red only once the whole range sits above or below chance.
- **Only my decks** hides gauntlet opponents.
- **How it wins.** Each deck's row has a small spider shape of its win routes, plus its main route. Hover a shape for the full split. The "How they win" chart overlays two decks; pick them from the lists above it, or click a shape in the table.
- Win % counts every version of a deck. The Progress tab tracks a single deck version by version.

## Gauntlet: opponents you didn't build (/gauntlet)

Simulations are only meaningful against decks that are known to work. The Gauntlet page imports them:

- **Popular commanders' typical decks (EDHREC).** EDHREC's "average deck" for a commander, at the bracket you choose
  where EDHREC has one. Pick from the most popular commanders of the past year or type any commander.
- **Tournament winners (TopDeck.gg).** Top-4 decklists from recent Commander events with 16+ players. Most are cEDH
  (Bracket 5). Needs a free API key: sign in at topdeck.gg, open the developer portal, create a key, and add
  `TOPDECK_API_KEY=<your key>` to `apps/web/.env.local`. The API allows 5 requests a minute; results are cached for 12 hours.
  Data provided by [TopDeck.gg](https://topdeck.gg).

Every imported card is verified on Scryfall. Gauntlet decks are listed first when you pick opponents in a deck's
"Simulated games" panel, and they aren't listed under My decks.

## Milestones

1. ✅ Project setup, Scryfall client with caching, parser and validator, tests
2. ✅ Audit engine + Bracket presets, report page
3. ✅ Commander Spellbook combos, extra-turn and land-denial flags
4. ✅ Candidate search + Claude suggestion flow with automatic rejection
5. ✅ Export, primer generator, deck versions

Next after the milestones: deck intent detection (how it wins, why it struggles, what to change,
other win routes). See [docs/BACKLOG.md](docs/BACKLOG.md).
