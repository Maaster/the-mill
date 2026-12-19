# Repository guidance

These instructions apply across the repository. The roadmap source of truth is [`docs/card-rules-development-direction.md`](docs/card-rules-development-direction.md); test coverage and scaling guidance is in [`docs/testing-strategy.md`](docs/testing-strategy.md).

Rules-engine architecture work follows [`docs/effect-engine-design.md`](docs/effect-engine-design.md): its phases, exit gates, migration strategy, freeze, and operating rules. It supersedes the earlier rules-engine stabilization refactor; do not resume that refactor's packages, verification gates, or per-card verification records.

Phases 0–4 of the effect engine, Phase 5 (card expansion to 30,014 `full` names, 3-tier wider review complete), and Phase 6 (complete feasible card coverage: 31,980 / 31,980 feasible `full`, 26/26 sweeps = 0, `KNOWN_CLIENT_CAST_GAPS = 0`, 50-card convergence audit 0.0% post-fix defect rate) are complete and merged into `main` (their historical logs and plans remain in the legacy archive repository). Card definitions are 100% native via `server/card-scripts/base/`, deterministic `server/card-scripts/oracle-compiler/`, and `server/card-scripts/authored/`. New set, Secret Lair, promo, pre-release spoiler, and Comprehensive Rules updates follow [`docs/new-set-workflow.md`](docs/new-set-workflow.md). Cloud and local parallel packages follow [`docs/agent-packages/RULES.md`](docs/agent-packages/RULES.md) and their round's README.

Domain terms are defined in [`GLOSSARY.md`](GLOSSARY.md); use its words in docs, batch records and commit messages, and look a term up there when unsure.

## Versioning (Semantic Versioning)

- This project tracks Semantic Versioning (`MAJOR.MINOR.PATCH`) in `package.json` (`"version"`), surfaced in the UI's `Table` side drawer for both **Frontend** (injected at Vite build time via `vite.config.ts` / `src/version.ts`) and **Backend** (served live by `server.mjs` via `server-version` / `GET /api/version`).
- **Bump the version in `package.json` with every change** before committing:
  - `PATCH` (`x.y.Z`) for bug fixes, minor UI tweaks, and refactors
  - `MINOR` (`x.Y.0`) for new features, UI additions, or significant rules additions
  - `MAJOR` (`X.0.0`) for breaking protocol, save-format, or major architectural changes
- Keep `src/version.ts`'s fallback string in sync with `package.json` when bumping.

## Branch workflow

- Do ongoing card-expansion / rules batches (new sets #342 or follow-up card/feature fixes) on `engine/card-expansion` or a dedicated topic branch off `main`, pushing after each green batch and merging into `main` once ready.
- `feature/card-rules`, `feature/combat-rules`, `engine/effect-language`, `refactor/rules-engine`, and `refactor/rules-contracts-314` are retired. Their work is contained in `main`. Do not commit to or recreate them.

## Card rules and architecture

- New rules behavior goes into the effect engine under `server/engine/`: primitives, control steps, filters, quantities, decisions, watchers, and durations. Card-specific data goes into card definitions (`server/card-scripts/`). Avoid adding card-specific behavior to server handlers.
- Observe the freeze in `docs/effect-engine-design.md`. From Phase 2 on, do not add legacy instruction types (`server/rules-instructions.mjs`), legacy pending-choice kinds (`shared/pending-choice-kinds.ts`), card-specific `turnState` fields, or `name ===` behavior branches.
- Legacy modules (`card-rules.mjs`, `rules-instructions.mjs`, `rules-casting.mjs`, `rules-stack.mjs`, `rules-resolution.mjs`) stay in place until migrated. Change them only to fix bugs, to add dual dispatch to the effect engine, or to delete migrated branches. Preserve `server/rules-engine.mjs` as the stable public import surface.
- Treat Scryfall as an optional import/update source, not a runtime dependency. Use the local catalog for card and mechanic data; do not use Scryfall URLs as rules identities. If local data is missing, report it rather than adding a live lookup.
- Look up Magic Comprehensive Rules locally instead of relying on memory: [`docs/reference/MagicCompRules.txt`](docs/reference/MagicCompRules.txt) is checked in and updated via `npm run cr:update` (`.github/workflows/update-cr.yml`). Query exact rules, phrases, or glossary entries offline with `node scripts/cr-lookup.mjs <rule-id>` (e.g. `603.3c`, `103.6`), `--search "<phrase>"`, or `--glossary "<term>"`.
- **Native card definitions:** Card definitions are 100% native, built from `server/card-scripts/base/`, `server/card-scripts/oracle-compiler/`, and `server/card-scripts/authored/`.
- An imported or compiled definition never marks a card `full` by itself. Our own tests decide; see `docs/card-coverage-goal.md`.
- When asked to implement a batch, card-coverage group, or cohort, complete every item in it. Do not silently narrow or split the scope. If the boundary is unclear or a real blocker prevents completion, clarify or report the blocker.
- Record unsupported or ambiguous behavior visibly in the appropriate coverage inventory or import report; do not silently skip it or mark it supported without tests.
- Stickers, Tickets, Attractions, Contraptions, Host/Augment, Subgames, opt-in Planechase (161 official Planes & Phenomena), pregame actions (Chancellors, `Clara Oswald`, etc.), sideboard-backed "outside the game" (Wish/Learn) cards, and digitally feasible Silver-bordered/Acorn cards are supported. Draft-specific cards, Conspiracy, Archenemy/Schemes, Vanguard, Ante, Dexterity, Alchemy-only mechanics, Playtest/`UNK`/`OUNK` cards, and physically/print-metadata non-feasible Un-cards remain excluded (documented in [`docs/unimplemented-cards.md`](docs/unimplemented-cards.md) and [`docs/silver-bordered-acorn-exclusions.md`](docs/silver-bordered-acorn-exclusions.md)).
- For live table or UI tasks, update the table or reload/restart the app only when needed for the requested work.
- When a change reaches the player through the client and could not be tried in a running game, add it to [`docs/manual-game-tests.md`](docs/manual-game-tests.md) (for a batch, through its batch record) for the owner's live-browser walkthrough.

## Tests and coverage records

- Add or update focused tests for rules changes. Preserve existing behavior assertions. Delete a test only together with the legacy code it exclusively covers, and only after an equivalent check covers the behavior on the new path.
- Behavior assertions (life totals, zones, counters, stack and choice outcomes) must keep passing in every batch: every card marked `full` keeps working throughout the migration. Assertions on the internal shape of instructions or definitions are not behavior: during the effect-engine migration they may be rewritten to accept the compiled form (`legacy()` / `compiled()` in `tests/support/compiled.ts`) or replaced by a behavior check.
- Migrated legacy behavior needs a differential test (legacy path versus effect-engine path) as described in `docs/effect-engine-design.md`.
- Follow [`docs/testing-strategy.md`](docs/testing-strategy.md): keep fast per-card conformance checks distinct from representative full gameplay scenarios, avoid repeated full-database setup, and use jsdom only for tests that require it.
- Every card's definition is stored in `server/card-scripts/generated/data/`: compiled from the clean native `server/card-scripts/base/` snapshot, the deterministic clean-room `server/card-scripts/oracle-compiler/`, and hand-authored definitions in `server/card-scripts/authored/` (via `server/card-scripts/compile.mjs` + `generated/merge.mjs`, precedence `authored > active base > oracle-compiler`). Fix a card or add new cards in `server/card-scripts/authored/cards/` (consolidated into alphabetical shard modules `a-01.mjs`–`z-01.mjs`, `other.mjs`, or a per-set module indexed automatically by `npm run integrate`; the older grouped files in `authored/` take no new definitions). After changing an authored script, `oracle-compiler/`, or `merge.mjs`, run `npm run cards:generate` (or `npm run integrate`) and commit the data with the change; `tests/stored-card-definitions.test.ts` fails until it matches.
- During iteration, run a focused file with `npm test -- tests/<file>.test.ts`, or `npm run validate:fast` (~20s: migration differential, full-catalog integrity, and production build) for quick checkpoints. Run `npm run integrate` (~20s) to regenerate `authored/cards/index.mjs`, `server/card-scripts/generated/data/`, and batch doc regions. Run `npm run cards:sweeps` after authoring/merging cards to catch static definition regressions (`cost`, `ward`, `protection`, `loyalty`, `keywordCost`, `tokens`, `divideMinTargets`, `emblemDamageSource`, `sacrificeFilter`, `anyTypeMana`, `extraCombatMain`, `firstTimeDiscard`, `lkiSourceSaddled`, `afterThisMainPhase`, `requireAllTargets`, `attackEventTargetSeat`, `interveningIfProgram`, `modifyDuration`, `recipientBatchDamage`, `stackAbilityWhere`, `damageTriggerThatPlayerControls`, `exileIfWouldDieDealtThisWay`, `asYouActivatePlayerWhere`, `triggerBattlefieldLookup`, `whileInterveningIf`, `eachPlayerDiscardsSimultaneous`). Before considering an implementation task complete, run `npm run validate` (full test suite and production build), unless the user requests a narrower check.
- Commit code and its tests together. Do not make commits that only record verification evidence. Record each batch in its own file in [`docs/batches/`](docs/batches/) (log entry, supported-rules section, manual game tests); `npm run integrate` collects them into the progress log in `docs/effect-engine-design.md`, `docs/supported-rules.md` and `docs/manual-game-tests.md`. Don't edit those generated regions by hand.
- For rules changes that alter supported behavior, update `docs/supported-rules.md` (through the batch record, for a batch) and the applicable keyword or Oracle-pattern inventory. When a card becomes fully implemented, update `docs/card-coverage-ledger.csv` and applicable cohort records.
- Resolve conflicts in generated files (`server/card-scripts/generated/data/`, `authored/cards/index.mjs`, `docs/supported-rules.md`, etc.) by running `npm run integrate`, never by hand.

## Temporary Antigravity SSD-write mitigation (#1641)

> Temporary workaround for `google-antigravity/antigravity-cli#1641` (background `task-*.log` files are truncated and rewritten in full on every ~1 s flush, causing quadratic disk writes). Remove this section once an Antigravity update fixes it.

- **Keep background `task-*.log` output tiny:** When running commands expected to exceed `WaitMsBeforeAsync` (10 s) and emit substantial output (e.g. `npm run validate`, `npm run integrate`, bulk scripts, or verbose test runs), redirect stdout/stderr to a file in the conversation's `scratch/` directory (e.g. `> "<scratch>/validate.log" 2>&1`) and only print a concise summary / exit status (or tail on failure) to stdout.
- **Avoid noisy daemons/watchers as agent background tasks:** Do not leave dev servers, file watchers, or continuous-output processes running via `run_command`. When briefly probing a local server in a single command, redirect server logs to a file and stop it promptly; for interactive use, ask the user to run it in their own terminal.
- **Avoid unnecessary backgrounding:** Use `WaitMsBeforeAsync: 10000` for commands expected to finish within 10 s so they complete synchronously without creating a background task log loop.
- **Bound search and dump output:** Cap output size on recursive searches and large inspections (e.g. `rg --max-columns 300`, `Select-Object -First`, targeted filters) and never dump large JSON/card-data files to stdout.
- **Stop runaway tasks immediately:** If a background task starts emitting large volumes of output, kill it promptly with `manage_task`.
