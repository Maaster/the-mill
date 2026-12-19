# Package rules (current)

The rules for a parallel card-expansion package (reused for new-set rounds under `docs/new-set-workflow.md`), supporting both **Antigravity cloud routines** (Neon / Opus) and **local parallel subagents**. A round's
`README.md` names the packages and what is new in that round; your package file names your list. Read, in this order: your round's
`README.md`, this file, your package file, your cards file. Nothing else is required reading: historical Phase 5/6 summaries and reports
are history. Where a round's README or your package file differs from this file, it holds.

## 1. Setup (once)

**Cloud routine (fresh clone):**

1. `git fetch origin`, `git checkout -b agent/<package> origin/engine/card-expansion`, `npm install` (`postinstall` unpacks `data/cards.sqlite` automatically from plain-Git `data/cards.sqlite.gz` — no Git LFS required; run `npm run catalog:unpack` if `data/cards.sqlite` is ever missing). On Linux also `git config core.autocrlf input`.
2. Card-definition pipeline: definitions are 100% native (`base/`, `oracle-compiler/`, `authored/`). Run `npm run integrate` (~20s) to regenerate `authored/cards/index.mjs`, `server/card-scripts/generated/data/`, and batch doc regions.
3. Read `AGENTS.md`. Write your start time (`date -u`) into your first batch record. Push your branch once (`git push -u origin agent/<package>`); if refused, stop and report.

**Local worktree subagent:** if `node_modules` is missing in your worktree on Windows, run `npm ci --prefer-offline --no-audit --no-fund` (~14s) — **never** create a Windows directory junction (`mklink /J node_modules`), because worktree cleanup recursively deletes through junctions and wipes the parent `node_modules`. Copy `data/cards.sqlite` if missing. Read `AGENTS.md`, record your start time, and use `npm run integrate` (~20s to regenerate `authored/cards/index.mjs`, engine registry files under `server/engine/*-fields/`, `server/card-scripts/generated/data/`, and batch doc regions).

## 2. Hard rules

- Push only your own `agent/<package>` branch. Never push to, merge into or rebase `engine/card-expansion` or
  `main`. No pull requests, no force-push.
- Every card already `full` keeps passing. Never delete, weaken or loosen an existing test assertion.
- Follow the card's Oracle text (the local catalog, never a live lookup) and the Comprehensive Rules (`node scripts/cr-lookup.mjs <rule>` / `--search` / `--glossary` against local `docs/reference/MagicCompRules.txt` — never guess CR rulings from memory). Never
  guess, never approximate: a card that can't be written exactly is left, with its reason.
- Never write a card from another package (`list.txt` of your round has every name with its package).
- All card definitions are 100% native: author new definitions cleanly from the local Scryfall Oracle text and Comprehensive Rules.
- Commit messages: a one-line summary (`F1A: two-faced transform, 9 names; 9 full`); for cloud routines, include a blank line and
  `Co-Authored-By: <model>` for the model that did the work.
- **Keep command output short** (`npm run test:quiet -- <files>`; pipe long output through `tail`). Run long commands (`npm run validate`,
  ~3 minutes; `npm run integrate`, ~20 seconds) in the foreground with a long timeout and wait. During iteration or mid-package checkpoints, `npm run validate:fast` (~20 seconds) runs the differential migration snapshot, full-catalog integrity check, and production build. Never end your turn while a command runs.
- Cloud agents run Node 24 (`server/sqlite-compat.mjs` uses built-in `node:sqlite`): don't `require()` an `.mjs` file in a test. Test files share their modules
  (`isolate: false`): leave no module state or mocks behind. **Coin-flip tests:** the engine flips coins using `node:crypto` `randomInt(2)` (not `Math.random()`); mock `node:crypto` with `vi.mock('node:crypto', ...)` (which auto-isolates the test file) so coin-flip tests are deterministic and never flake.

## 3. Going through the list

- **Go down your cards file in its order. No screening pass, no picking by piece.** For each name take at most two minutes to decide:
  write it now ("no piece"), note it with its additive piece in three words, or leave it with its piece (below). Write the "no
  piece" names as you meet them. After about half the list or 50 minutes, build the additive pieces you noted, by the number of your
  names each serves, most first (a piece that serves five or more of your names comes before the rest of the list); then go on down
  the list.
- **Decide each name by looking, not from its old reason.** A `last report` line gives the reason an earlier package left the name.
  Search `server/engine/` and the tests for that piece now, at most a minute: later rounds built many. If it exists, write the card;
  if it is additive, note it; else leave the name with the old reason. Don't rebuild a reason someone already found. If the old
  reason names no piece, name one now (next point).
- **Every left name gets a piece, not a free-text reason.** Reuse an existing piece id when one fits, or propose a new piece: an id in the same style, its kind (additive or
  structural) and a one-line sketch of what the engine would need. "Unclear", "complex" or a quoted Oracle line is not a piece.
- **The cards file:** for each card the full Oracle text, the weakest line ("missing"), and for every line the nearest line of a `full`
  card with its score. Lines at 0.9 or more usually exist as an ability of that card: find its authored file or stored definition
  (`server/card-scripts/generated/data/`), copy the ability, fix the words that differ. A copied ability is a draft, a score is a hint:
  your tests decide.
- **Stop at 120 minutes of card work,** even if names are left; validation, the merge and the report come on top. **Trust the work rather than a fast-looking container clock** (B6 lesson): use the full 120 minutes of card work and build your noted additive pieces before stopping — only stop early if you have finished every name in your list and every remaining name is genuinely structural or out-of-scope. **Reaching the end of the cards file under 90 minutes is not a stop condition if noted additive pieces remain unbuilt** (A11 lesson): keep building your noted additive pieces (a piece for one name included) until either none remain or you reach 120 minutes. If you stop earlier, say why.
- **Say where you stopped:** the report names the last name of the file you decided. Every name after it counts as unread and is dealt
  again; don't list unread names as "leave".

## 4. Writing a card

1. Print its Oracle text in full from the local catalog (`data/cards.sqlite`, through `scripts/load-catalog-cards.mjs`). Three cards
   were once wrong because a text was read cut off.
2. Find a `full` card with the same kind of ability (`server/card-scripts/authored/cards/`, or the schema in `server/engine/card-script-validator.mjs`) and copy its shape. Write **every** ability: a card counts only if every line of it is written.
3. One file per card, `server/card-scripts/authored/cards/<card-slug>.mjs`, `oracleText` exactly the catalog's. A family whose wordings
   differ little is one file with helpers (`authored/family-helpers.mjs`, a default export that is an array) and one table-driven test
   (`tests/support/family-table.ts`); every card still has a behavior check of its own. Three forms:
   - `face: { abilities, permanentSpell? }` (`conquer.mjs`, `fractured-sanity.mjs`, `tome-anima.mjs`): the whole card as a native
     face definition. Abilities of kind `spell`, `activated`, `triggered`, `static`, `replacement`,
     `chapter`, `equip` and the others the validator (`server/engine/card-script-validator.mjs`) lists. No other authored field beside it.
   - `spellAbility` (`vraskas-contempt.mjs`): an instant or sorcery.
   - `permanentSpell`, `triggeredAbilities`, `activatedAbilities`, `continuousEffects`, `entryCounters`: the older form for permanents.
4. **`npm run cards:generate`** (part of `npm run integrate`) prints refused cards and the reason at the end of its output: read it. An
   authored `oracleText` that differs from the catalog's (a reminder text the catalog doesn't have) is skipped **without a message**, and
   your tests then run on the stored definition. Fix the form, never the validator; make sure each new test fails without your file.
5. **Tests** (`tests/<code>-<slug>.test.ts`, one file per batch): play the card (cast, trigger, activate; check life, zones, counters,
   tokens, P/T), with one case where the rule says no (an illegal target, an unpaid cost, a condition not met). A static ability is
   checked by its effect, not by the stored shape. **Cap every custom stack-drain / `resolveAll` loop** (e.g. `maxSteps = 50`, throwing on overflow) so a bug fails fast instead of hanging the routine. In addition:
   - **Every triggered or activated ability of the card is used in a test** of the card or of a card sharing its definition helper.
   - **Every cost the card prints is in the definition and paid in a test**: keyword costs too (flashback, kicker, madness, evoke,
     morph, ninjutsu, and so on). Don't trust the catalog to carry a cost; `loadCommanderCardMap` leaves out `keywordValues` and
     `keywordCosts`, add them in the test.
   - **A count ("for each", "that many") is tested with two or more.** A condition is tested with a case where it fails.
   - **A trigger test uses the event the game sends:** drive the turn steps instead of injecting an event (for each player's upkeep the
     event is `turn-upkeep-begins`).
   - **Client-cast wiring (`server/rules-casting/client-cast.mjs`):** any card introducing a new casting choice, alternative/additional cost, or castable zone must include a test through `server/rules-casting/client-cast.mjs` (not only direct rules calls), so casting options and zones are verified end-to-end through the table server.
6. Mark the card `full` in `docs/card-coverage-ledger.csv` only after its test passes. The ledger uses 6 columns (`card_name,printings,oracle_profiles,coverage_status,exclusion_reason,test_evidence`): set `coverage_status` to `full`, leave `exclusion_reason` empty, and record the focused test file(s) in `test_evidence`. Edit the row in place; never rewrite the file with a CSV writer. A name with a comma is quoted in the ledger.

## 5. Check before you call a card `full`

Read the Oracle text once more, clause by clause, against the definition; write one line per ability in your notes (clause → the step
that does it). Reviews find 4–9% defective names a round; nearly all are of these kinds:

- **Trigger conditions.** A condition of the "whenever" clause belongs on the trigger, not in the program. An intervening "if" is
  checked as the ability triggers *and* as it resolves; a condition without an intervening "if" is not checked again.
- **603.3c.** A triggered ability's mode and targets are chosen as it goes on the stack; "you may", "if you do" and "choose" without
  a target on resolution. "You may" must ask; "up to" may choose none; **a choice the text doesn't make optional is mandatory**
  (at least one). A step tied to "if you do" doesn't run when the first wasn't done. A "when you do"
  with a new target is a reflexive trigger, not a step.
- **Players.** "Your", "their", "its controller", "an opponent" (each one separately, not all together), "whenever a player";
  "each upkeep" against "your upkeep"; "another"; **who deals the damage** (the creature the text names, not the Aura) and **who is
  the defending player** (a planeswalker's or battle's controller too). "Target opponent or planeswalker" may target your own
  planeswalker.
- **Targets and filters.** The filter has every kind the text names ("any target" includes planeswalkers and battles, "creature or
  planeswalker", "permanent"). With several targets the spell still does what it can when one has become illegal (608.2b). "Target"
  and "choose" differ.
- **Counts.** Exactly the things named, tokens included, read when the text says (as it resolves, as it is cast, before the effect,
  the last-known value of something that left); one per source where the text counts.
- **How long it lasts (611.2).** "Until end of turn" ends then; an effect with no stated end lasts ("becomes", "gains control",
  indestructible without a duration); "for as long as you control this" ends when the source changes controller and does nothing if
  you no longer control it on resolution; "while it has that counter" outlives the source. A rule for the turn ("each creature blocks
  this turn if able") covers creatures that enter later; a locked-in set ("creatures you control get") doesn't.
- **Costs with X** (flashback, an activation) ask for X once and charge it once. An extra combat phase brings the main phase the
  card names after it (`extraCombatAndMain` when the text grants an additional main phase; `extraCombat` when it does not).
- **Recurring RV37 / SW38 / RV38 checks & automated static sweeps:**
  - `divideAmount` targets require `minTargets: 1` (CR 601.2d / 115.6).
  - `dealDamage` inside an emblem `delayedTrigger` must pass a colorless `Emblem` `sourceCardSnapshot` (`colors: []`).
  - `chooseObjects` over battlefield permanents feeding `op: 'sacrifice'` (non-`all`, non-`random`) must include `canBeSacrificed: true` (CR 701.17a).
  - `"mana of any type"` uses `anyTypeMana: true` (not `anyColorMana: true`).
  - `"Whenever you discard ... for the first time each turn"` uses `firstThisTurn: true` (compiled to `firstMatchingThisTurn: true`), not `oncePerTurn: true`.
  - LKI on attack/damage triggers: check `saddled` on `lastKnownObject` (not live `source`), and check counters for token copies with `battlefieldOrSnapshot` (not `battlefield`).
  - `"After this main phase"` (without `"your"`) checks `fact: 'mainPhase'` (not `yourMainPhase`).
  - Multi-target spells with independent effects use `dropIllegalTargets: true` (CR 608.2b), not `requireAllTargets: true` (which is only for coupled actions like fight/bite/donate/attach/copy/redirect).
  - `creature-attacks` triggers bind the defending player with `eventDefenderSeat` (not `eventTargetSeat`, which is undefined when attacking a planeswalker or battle).
  - Triggered abilities with `eventCondition` (intervening "if", CR 603.4) must also guard resolution with a matching `if` step in the program.
  - Permanent `modify` steps (without "until end of turn" or "this turn") must set `duration: 'permanent'` explicitly (direct `modify` defaults to until end of turn).
  - Simultaneous damage triggers naming a recipient/self without a source filter must set `oncePerBatch: true` (including with `amount` thresholds like Innocent Bystander); triggers firing once per player whose sources dealt damage ("whenever one or more creatures an opponent controls deal combat damage...") use `oncePerBatch: 'sourceController'`.
  - Multi-target or optional-first-target abilities (e.g. "up to one target creature and target artifact", or two distinct target groups) use `targetGroups` rather than flattening into one target slot.
  - Stack-ability targets (`requireStackKinds` with activated/triggered abilities) must filter the source permanent type with `requireAbilitySourceType` (not `where`, which checks stack spells).
  - `damage-dealt` triggers targeting a permanent "that player/opponent controls" must use `requireControllerSeatId` bound to the damaged player (not `requireOpponentControlled`, which allows any opponent's permanents).
  - `"If a creature dealt damage this way would die this turn, exile it instead"` must bind the actually damaged objects via `dealDamage` `bind` so prevented/zero damage does not exile.
  - `"as you activate this ability"` player-target predicates (`playerWhere`) must set `playerWhereAtActivationOnly: true` (CR 608.2b: checked at activation, not re-checked on resolution).
  - Batch draw replacements must check `!drawIsProhibited` first so draw-prohibition statics (CR 101.2 / 614.17c, e.g. Spirit of the Labyrinth) take precedence over batch draw replacements.
  - Static exile-play permissions (`exilePlayStatic`) with `forLand: true` must bypass spell-only `grant.cards` filters so land creatures (e.g. Dryad Arbor) can still be played as lands.
  - **RV42 checks (round 42: about a third of the names had one of these defects; test the ones your card can meet):**
    - A card that left and came back is another object (400.7): a target, an event binding, a delayed "sacrifice it" or "exile it", "cards exiled with this". Flicker it in response and before the delayed step.
    - The permanent enters without being cast (reanimated, put onto the battlefield, a token copy): "as this enters" choices and an Aura's host are still asked.
    - The permanent has already left when its trigger resolves: read what it was attached to, its types, power and controller from the last known information.
    - A "this turn" fact is still known after a step change (test across one).
    - Two instances of the same keyword each trigger.
    - "If able" never demands something impossible.
    - A face-down spell or permanent has no name; a two-faced card has the name and types of the face cast.
    - A choice among the whole library is a search: use `{ librarySize: … }`, not a large number, and check "can't search".
    - A target of a one-shot replacement ("the next time …, this deals 2 damage to any target instead") is chosen on activation.
  - **RV44 / RV45 client-cast & browser-request check:** any card introducing a new casting choice, target/target-group shape, alternative/additional cost, or castable zone must simulate the actual browser request for every target and cost using `askTargetGroups` (as in `tests/full-catalog-client-cast.test.ts`), not only pass options through `server/rules-casting/client-cast.mjs`.
  - **P6.2 lead-merge checks (mandatory before committing):**
    - Never attach per-cast tracking fields unconditionally onto `cardSnapshot` in `server/rules-casting.mjs` (put them on `stackObject` + `STACK_CONTINUATION_FIELDS` in `server/rules-stack.mjs`, so graveyard/exile `toEqual` tests stay clean).
    - Never add a duplicate key to `EVENT_BINDINGS` in `server/rules-triggers/queue.mjs` (grep first, and preserve `...eventExits(event, cardId)` for CR 400.7).
    - In `server/engine/delayed.mjs`, only emit `targetCardIds: 'targetCards'` when the trigger's program references `targetCardIds`; keep `targetCardId: 'targetCard'` for fanned-out multi-target reflexive triggers.
    - For any multi-target spell or new cycling/keyword variant you author, check `getCardSpellSummary` / `targetGroups` so `tests/full-catalog-client-cast.test.ts` remains at 0 gaps after promotion.
    - **P6.3 lead-merge checks:** never add O(N²) `cardHasRuleFn` scans inside `deriveCardCharacteristics` (guard per-battlefield loops with an O(1) property check first); never copy `granted: true` `copiedTriggeredAbilities` onto leave-event synthetic sources in `server/card-rules.mjs` (CR 400.7 `lastKnownGrantedLeaveTriggers` owns them).
    - **P6.4 lead-merge checks:** when adding `turnState`-taking helper calls in `server/rules-state.mjs`, verify `turnState` is in the function's parameter list and passed by callers; never duplicate `definition.event.destination` checks in `server/rules-triggers/queue.mjs` (the existing check already handles CR 111.7 token-ceases-to-exist); register any new multi-zone union target (`stackOrBattlefieldOrGraveyard`, etc.) in `SERVER_OFFERED_TARGET_ZONES` / `NON_STANDARD_TARGET_ZONES` (`server/rules-stack/declared-targets.mjs`); pass `, 30_000` on `beforeAll` hooks that call `loadCatalogMap`; verify `divideAmount` ("among up to" → `minTargets: 0, divideAmongUpTo: true`) and all 26 sweep rules directly over your newly authored cards before committing.
  - Before finishing your package, run `npm run cards:sweeps` (all 26 rules sweeps) and fix any hits on your cards.

## 6. Engine pieces

- **Additive pieces are allowed**: a fact of the turn, a condition, a filter field, a quantity, a fact of an event, a binding, a trigger
  name for an existing event. For two or more of your names, or for one name when the piece stays within one engine file and its test
  (pieces packages, A: any additive piece for one name).
- **Not yours:** anything that changes timing, zones, layers, casting or the stack; a piece touching more than 25 engine files;
  client changes (`src/`). Leave the name with the piece (`Name — piece`).
- **Shared infrastructure has one owner, the lead:** authored two-faced cards (`faces`), face-down forms, loyalty abilities and the
  rules of loyalty activation, authored tokens with rules text, authored land faces. Report the name (`Name — piece`) and go on, unless
  your package file gives you one of these.
- **Rules for every piece** (`AGENTS.md`, `docs/effect-engine-design.md`): general primitives under `server/engine/`, no card names, no
  `name ===`, no new legacy instruction type, pending-choice kind or card-specific `turnState` field. **Never mutate input cost or definition objects in place** (clone before modifying fields), and **never push directly to `.graveyardCards`** outside `server/rules-state/graveyard-moves.mjs` (use `putCardIntoGraveyard` / `putCardsIntoGraveyard`; enforced by `tests/graveyard-moves.test.ts`). New code in files of its own where
  the layout allows; in shared files small additive edits, no reformatting or moving (seven other agents edit the same files). Legacy
  modules (`card-rules.mjs`, `rules-casting.mjs`, `rules-stack.mjs`, `rules-resolution.mjs`, `rules-instructions.mjs`) only for dual
  dispatch or a bug fix. Registry folders (`server/engine/card-script-fields/` and the like) regenerate their `index.mjs` with
  `npm run integrate`: never edit `index.mjs` or `order.json`.
- **Engine layout notes (updated pre-round-37):**
  - Pure ability builders (`activatedAbility`, `triggeredAbility`, `TRIGGER_EVENTS`) live in `server/engine/ability-builders.mjs`. Card-script compilation lives in `server/card-scripts/compile.mjs`.
  - Mark handlers live by domain under `server/engine/ops/marks/` (`permanent-marks.mjs`, `player-marks.mjs`, `controller-grants.mjs`, `procedure-marks.mjs`, `zone-copy-marks.mjs`, `graveyard-exile-marks.mjs`, `shared.mjs`), composed by `server/engine/ops/marks.mjs`.
  - Commander pieces: `castSpell` supports `sourceZone: 'commander'` with automatic `+{2}` commander tax (CR 903.8), and `isSeatCommanderCard` / `getSeatCommanders` (`server/rules-characteristics.mjs`) track commanders after they leave the command zone.
  - Authored lands can specify `land: [...]` in `authored/cards/` (merged by `server/card-scripts/generated/merge.mjs`).
  - **Snapshot-safe turn state:** keep internal per-turn tracking under an **enumerable** `Symbol` key of `turnState` (like `server/engine/damage-history.mjs`): JSON snapshots don't show it, and `{ ...turnState }`, which every step change makes, keeps it. A non-enumerable key is lost at the next step (RV42). Test a "this turn" fact across a step change. If you DO add a visible field to `turnState`, also update `tests/combat-rules.test.ts` and `tests/table-store.test.ts` and verify `tests/effect-migration-snapshot.test.ts`.
- **Search before you build, and push at once.** `git fetch`, then search `server/engine/`, `origin/engine/card-expansion` and the
  other branches of your round (`git grep <word> origin/agent/<branch>`) for the piece. If it exists, use the same field name. When a
  piece and its test are green, commit and push before you write the cards that use it. Pieces were built twice in four rounds.
- Every piece gets a test on real cards, with the cases where the rule says no, that fails without the piece. Run the full suite after
  the batch that brings an engine change.

## 7. Batches, the last batch, the report

- **Batches** of 10–40 names, numbered with your package's code. Check the code is free
  (`grep "batch V12A:" docs/effect-engine-design.md` must find nothing). Each batch: the cards and tests; the batch record
  `docs/batches/YYYY-MM-DD-<code>-<slug>.md` (one per package is enough: Log, then `## Supported rules:` and, when the player sees
  something new, `## Manual game tests:`; copy the structure of `docs/batches/2026-12-17-planechase-and-feasible-cards-401.md`); `npm run integrate`;
  the batch check `npm run test:quiet -- tests/stored-card-conformance.test.ts tests/authored-card-definitions.test.ts tests/stored-card-definitions.test.ts tests/full-catalog-integrity.test.ts tests/batch-docs.test.ts <your tests>`;
  `git add -A`, commit, push.
- **The last batch** first brings in the base: `git fetch origin`, `git merge origin/engine/card-expansion`. A conflict in a generated
  file (`server/card-scripts/generated/data/`, the ledger, the generated regions of
  `docs/supported-rules.md`, `docs/manual-game-tests.md` and `docs/effect-engine-design.md`, an `index.mjs` of a registry folder): take
  either side, then `npm run integrate`. In a hand-written file keep both changes; if you can't tell how, stop and report. Then
  run your own test files (`npm run test:quiet -- <your tests> tests/graveyard-moves.test.ts tests/full-catalog-client-cast.test.ts`), the static lint sweeps (`npm run cards:sweeps`) and `npm run validate:fast` (~20 seconds: migration differential, full-catalog integrity, production build) before the commit; full `npm run validate` (~3 minutes) runs once at lead close and before pushing `PRE<N>`. Never push a red last batch. Afterwards check that every card you
  marked `full` is still `full` in the ledger (or, in parallel cloud waves where the lead owns `docs/card-coverage-ledger.csv`, verify every ready-for-`full` card is listed by exact catalog name in your batch record).
- **The report** (the final summary and the batch record's Log):
  - start and end times; names dealt; **written / noted additive / left / unread**; the last name decided; names `full`;
  - how many `full` names needed no new piece; for names with a `last report` line that you left, whether the old reason still held;
  - every piece you added, one line: `piece — files changed — names made full by it`;
  - noted additive pieces not built: `piece — names`, grouped by piece;
  - left: `Name — piece`, the piece named the same way each time (an id from the piece table, or `new: id — kind — sketch`). The lead plans the next round from these two lists;
  - anything the lead should check first (an interpretation, a test you couldn't make fail).
