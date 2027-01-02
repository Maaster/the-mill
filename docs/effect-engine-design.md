# Effect Engine Design and Migration Plan

## Status

- **Adopted 2026-11-05.** This document is the source of truth for rules-engine
  architecture work. It **supersedes** the earlier rules-engine stabilization
  refactor and its verification plan, report, and handoffs (kept in the legacy
  archive repository).
- The roadmap and coverage rules remain in
  [`card-rules-development-direction.md`](card-rules-development-direction.md)
  and [`card-coverage-goal.md`](card-coverage-goal.md). Test layering remains in
  [`testing-strategy.md`](testing-strategy.md).
- Phases 0–6 are complete and merged into `main`, and the historical
  `engine/effect-language` and `feature/card-rules` branches are retired. Ongoing
  card-expansion and rules batches use `engine/card-expansion` or a dedicated
  topic branch off `main`; see [`AGENTS.md`](../AGENTS.md) for branch rules.
- Progress is recorded in the [progress log](#progress-log) at the end of this
  document, once per batch, not once per card or commit.

## Goal

Reach 30,000 fully supported Commander-legal display names (see
[`card-coverage-goal.md`](card-coverage-goal.md)) with a rules engine in which
**adding a typical card is writing data, not engine code**.

The engine stays our own code. XMage is used as a conceptual design reference
for typed abilities, continuous effects, and watchers; it is not a runtime
dependency.

### Success measures

Track these in the progress log after every batch. They replace file sizes and
per-card verification records as indicators of progress.

| Measure | Baseline (2026-11-05) | Target |
| --- | ---: | --- |
| Legacy instruction types (`INSTRUCTION_TYPES` in `rules-instructions.mjs`) | 768 | Trending to 0; no additions |
| Pending-choice kinds (`PENDING_KEYWORD_CHOICE_KINDS`) | 243 | Replaced by ~10-15 generic decision kinds |
| Card-specific `turnState` fields (distinct `turnState.*` names in `server/`) | ~139 | Replaced by watchers, durations, delayed triggers |
| `name ===` checks in `card-rules.mjs` | ~540 | Trending to 0 outside authored overrides |
| New engine primitives needed per 100 newly full cards | n/a | Approaching 0 after Phase 3 |
| Cards marked `full` in the ledger | 5,422 | 30,000 |
| Full cards that regress during migration | n/a | 0 (unless a documented, tested bug fix) |

## Why the previous refactor is superseded

The previous refactor correctly identified that validation, execution,
targeting, persistence, and UI lists drift apart. It addressed that by adding
contract tests and migrating code paths card by card, while preserving every
instruction identifier.

The root problem is that the engine's vocabulary is shaped like individual
cards rather than reusable effects:

- Instruction types such as `runeswordCombatEffect`,
  `colfenorsUrnMayExileDyingCreature`, `moonringMirrorUpkeepChoice`, and
  `exileCreatureAndAurasWithTawnosCoffin`.
- Pending-choice kinds such as `aetherflux-conduit-cast` and
  `colfenor-exile-choice`.
- Runtime fields such as `turnState.runeswordLeaveTriggers` and
  `turnState.cyclopeanTombMireCleanupEffects`.
- Dispatch concentrated in a few very large functions:
  `executeRuleInstructionInternal` (~13,600 lines),
  `resolvePendingKeywordChoiceInternal` (~7,200),
  `activateAbilityWithRequest` (~5,400), and
  `queueTriggeredAbilities` (~2,100).
- The Oracle compiler is a flat list of whole-sentence regular expressions;
  additional ad hoc parsers live inside `card-rules.mjs`.

At ~5,400 full cards, mostly lands, artifacts, and vanilla or keyword-only
creatures, this already needs 768 instruction types. Continuing the same model
for 24,600 more cards would require thousands more. Making that model safer
does not make it scale.

### What is kept from the refactor

All code from `refactor/rules-engine` is kept; only its process and documents
are retired.

- Bug fixes: stack-field persistence, malformed-choice validation, activation
  cost prevalidation and overlap checks, the Negative Zone Portal trigger
  registration, and Thought Prison and counter-choice continuation.
- Canonical movement through `card-movement.mjs` and `rules-state.mjs`. The new
  primitives use these helpers.
- The named activation request (`activateAbilityWithRequest`).
- Shared catalog fixtures in `tests/support/game-fixtures.ts`.
- The comparison scripts `scripts/compare-rules-engine-profiles.mjs` and
  `scripts/compare-rules-engine-scenarios.mjs`, which become the basis of the
  differential harness.
- Contract tests in `tests/rules-contracts.test.ts`. Keep them passing while
  legacy registries exist; delete each check together with the registry it
  guards.

## Design references

Borrow ideas, not code.

- **XMage** (MIT): typed abilities, effects, conditions, and costs; continuous
  effects applied by layer; replacement effects; *watchers* that record game
  history ("cards drawn this turn"); and a small fixed set of player prompt
  types.

## Architecture overview

```mermaid
flowchart LR
  subgraph Sources["Definition sources (build/dev time)"]
    A[Authored overrides]
    B[Base snapshot]
    C[Oracle compiler]
  end
  Sources --> D[Card definition<br/>abilities + effect programs]
  D --> V{Schema validation}
  V --> R[Runtime: cast / activate / trigger / static]
  R --> I[Effect interpreter<br/>program + continuation]
  I --> P[Primitive operations]
  P --> M[Canonical mutations<br/>card-movement, rules-state]
  M --> E[Events]
  E --> W[Watchers]
  E --> T[Trigger matching]
  T --> R
  I --> Q[Generic decisions]
  Q --> UI[Browser renderers]
```

New code lives under `server/engine/`:

| Path | Responsibility |
| --- | --- |
| `server/engine/schema.mjs` | Small in-house schema helper: validates shapes and exposes field metadata (targets, references, choices). No new runtime dependency. |
| `server/engine/ops/<op>.mjs` | One primitive operation per file: schema, validate, execute, target metadata, describe. |
| `server/engine/ops/index.mjs` | Static registry of all primitives. Contract tests derive from it. |
| `server/engine/filters.mjs` | Object/player filter evaluation. |
| `server/engine/quantities.mjs` | Quantity expressions (fixed, X, counts, characteristics). |
| `server/engine/interpreter.mjs` | Runs effect programs; suspends and resumes on decisions. |
| `server/engine/decisions/` | Generic decision kinds: server validation and option generation. |
| `server/engine/watchers.mjs` | Game-history records derived from events. |
| `server/engine/durations.mjs` | Duration and delayed-trigger bookkeeping. |
| `server/engine/definition-compile.mjs` | Compiles legacy description shapes in card definitions into effect programs where definitions are produced. |
| `server/engine/oracle-programs.mjs` | Static lowerings and emitters for the Oracle compiler's clauses and the retired clause types. |
| `server/engine/legacy-shapes.mjs` | The legacy count, condition and counter-amount shapes as quantities and conditions (read by the definition compilers), and the steps of a compiled instruction nested in a program. The game never translates a legacy instruction as it runs (#326). (The per-type `legacy-lowering/` modules were deleted once every type was retired, I.323.) |
| `server/card-scripts/authored/` | Hand-written card definitions (`.mjs`). |
| `server/card-scripts/base/` | Clean native base card-definition snapshot (JSON shards). |
| `server/card-scripts/oracle-compiler/` | Deterministic Oracle-text compiler producing native card definitions. |
| `src/features/decision-renderers/` | One browser renderer per generic decision kind. |

`server/rules-engine.mjs` remains the stable public import surface.
`server.mjs` handlers do not gain card-specific behavior.

The server stays plain `.mjs` with JSDoc and paired `.d.mts` declarations,
following the existing pattern (`pending-choice-kinds.d.mts`).

## Core model

All examples below are illustrative. The Phase 1 trial fixes the exact field
names and records any deviation in the progress log.

### Card definitions

A card definition is plain, JSON-serializable data. It never contains functions
or executable Oracle text.

```js
{
  name: 'Lightning Bolt',
  profile: 'b6f1...',        // hash of normalized Oracle text and faces (see Identity)
  source: 'authored',        // 'authored' | 'base' | 'compiled'
  faces: [{
    abilities: [{
      kind: 'spell',
      targets: [{ id: 't1', filter: { any: true } }],
      effect: [{ op: 'dealDamage', amount: 3, to: { ref: 't1' } }],
    }],
  }],
}
```

Ability kinds:

| Kind | Contents |
| --- | --- |
| `spell` | Targets, modes, additional/alternative costs, effect program. |
| `activated` | Cost, timing and zone restrictions, activation limits, targets, effect program, `isManaAbility`. |
| `triggered` | Event pattern, optional intervening-if condition, `optional` (may), targets, effect program. |
| `static` | Continuous effect: layer, affected filter, modification, condition. Also cost modifiers and rule-modifying statics ("can't be countered", "players can't gain life"). |
| `replacement` | Event pattern, condition, modification (replace, prevent, modify amount, redirect, enter tapped or with counters), self-replacement flag. |
| `keyword` | Reference to a keyword definition plus its values (`{ keyword: 'Ward', cost: {...} }`). |

Keywords that the engine already implements keep their existing implementation
behind the `keyword` kind. New keywords are written as keyword definitions that
expand into the ability kinds above wherever the rules allow.

### Effect programs

An effect program is an ordered list of steps. A step is either a primitive
operation or a control step.

```js
[
  { op: 'chooseObjects', bind: 'discarded', from: { zone: 'hand', owner: 'you' },
    min: 1, max: 1, chooser: 'you' },
  { op: 'move', objects: { ref: 'discarded' }, to: 'graveyard', cause: 'discard' },
  { op: 'draw', player: 'you', amount: 2 },
]
```

Control steps:

| Step | Meaning |
| --- | --- |
| `may` | Ask the chooser; run the body only on "yes". Can bind the answer. |
| `if` | Evaluate a condition; run `then` or `else`. |
| `chooseMode` | Choose N of M modes; run the selected bodies in printed order. |
| `forEach` | Run the body once per object or player in a set, binding each in turn. |
| `repeat` | Run the body a quantity of times. |
| `payOptional` | Offer an optional cost ("you may pay {2}. If you do, ..."); run the body only if paid. |

References connect steps:

- Ability targets by id (`{ ref: 't1' }`).
- Bound results (`bind: 'discarded'`, then `{ ref: 'discarded' }`).
- Implicit references: `self`, `you` (controller), `owner`, `eventObject`,
  `eventPlayer`, `enchantedOrEquipped`, `linked` (cards exiled "with" this
  source).

Primitive results can be bound too, such as "the cards milled" or "the damage
dealt", so later steps can say "for each card milled this way".

### Filters

Filters are structured objects, never strings at runtime.

```js
{ types: ['creature'], controller: 'opponent', power: { lte: 2 }, not: { colors: ['black'] } }
```

Supported dimensions, extended as needed:

- Zone, card types, subtypes, supertypes, colors, and name.
- Controller and owner (`you`, `opponent`, a reference).
- Mana value, power, toughness, and counters (with comparisons).
- Tapped, attacking, blocking, and token.
- Entered this turn, and other watcher-backed facts.
- `another` (not this source), and `anyOf`, `allOf`, `not` combinators.
- `any` (any target: creature, player, planeswalker, battle).

Filters are evaluated against derived characteristics
(`deriveCardCharacteristics`), never against raw catalog fields.

### Quantities

Quantities are structured expressions:

- `3` or `{ fixed: 3 }`.
- `{ x: true }`.
- `{ count: <filter> }`.
- `{ power: <ref> }`, `{ toughness: <ref> }`, `{ manaValue: <ref> }`.
- `{ lifeTotal: <player> }`.
- `{ watcher: 'cardsDrawnThisTurn', player: 'you' }`.
- `{ bound: 'milled', count: true }`.
- `{ sum: [...] }`, `{ times: [...] }`, `{ half: q, round: 'up' | 'down' }`.

### Targets

- Targets are declared on the ability, chosen when the spell is cast or the
  ability is activated or put on the stack, and validated again on resolution.
- Illegal targets are dropped. If every target is illegal, the ability does not
  resolve. Otherwise steps that reference dropped targets do nothing.
- Target metadata is derived from schemas and ability declarations. The
  hand-maintained `targetKind`/`require*` field lists are not extended.

### Primitive operations

Each primitive is one module with a single schema. Validation, target
inference, persistence checks, and the description text all derive from that
schema, so there is nothing to keep synchronized by hand.

```js
// server/engine/ops/deal-damage.mjs
export default defineOp({
  op: 'dealDamage',
  fields: {
    amount: quantity(),
    to: objectOrPlayerRef({ targetable: true }),
    source: objectRef({ default: 'self' }),
    divided: optional(boolean()),
  },
  execute(ctx, step) { /* calls applyRulesDamageToTarget; emits damage events */ },
  describe(step) { /* "deals 3 damage to any target" */ },
})
```

Initial primitive set, covering the most common Magic effect types:

| Group | Primitives |
| --- | --- |
| Zones | `move` (any zone to any zone, with `cause`: discard, mill, exile, bounce, sacrifice, destroy, put onto battlefield), `search`, `reveal`, `lookAt`, `shuffle`, `drawCards` |
| Damage and life | `dealDamage`, `gainLife`, `loseLife`, `setLife`, `preventDamage` |
| Permanents | `destroy`, `sacrifice`, `tap`, `untap`, `regenerate`, `attach`, `fight`, `phaseOut`, `transform` |
| Counters | `addCounters`, `removeCounters`, `moveCounters`, `proliferate` |
| Tokens and copies | `createToken`, `copyPermanent`, `copySpell` |
| Characteristics | `modify` (power/toughness, keywords, types, colors, abilities; with a duration), `setBase` |
| Control | `gainControl`, `exchangeControl` |
| Stack | `counter`, `changeTargets` |
| Mana | `addMana` (with spend restrictions and riders) |
| Game | `extraTurn`, `skipStep`, `createEmblem`, `createDelayedTrigger`, `createEffect` (rule-modifying effect with a duration) |
| Decisions | `chooseObjects`, `choosePlayer`, `chooseOption` (color, type, name, number), `orderObjects`, `distribute` |

Primitives call the existing canonical helpers (`moveCardTo*`,
`changeLifeTotalForRules`, `applyRulesDamageToTarget`,
`adjustPermanentCounterForRules`, ...). The helpers stay the single place where
replacement effects, restrictions, and events apply. Do not build a parallel
mutation layer.

Add a new primitive only when an effect cannot be expressed by composing
existing ones. Record each addition, and the cards that needed it, in the
progress log.

### Decisions

There are about 10-15 generic decision kinds. Each has one server module
(option generation and validation of the submitted answer) and one browser
renderer.

| Decision | Covers |
| --- | --- |
| `yesNo` | "You may", optional triggers, optional costs |
| `chooseObjects` | Choose cards or permanents from a zone or set, with min/max and visibility |
| `choosePlayer` | Choose a player or opponent |
| `chooseMode` | Modal spells and abilities, including escalate, entwine, and spree |
| `chooseOption` | Color, creature type, card name, number, pile, or any enumerated domain |
| `orderObjects` | Order cards (library top/bottom) or triggers |
| `distribute` | Divide damage or counters |
| `chooseTargets` | Target selection for abilities put on the stack |
| `payCost` | Pay mana or other costs, such as ward, "unless", and optional payments |
| `replacementOrder` | Choose the order of applicable replacement effects |

Every decision records the chooser and who can see it. Views keep hidden
information hidden; the existing chooser-only visibility rules carry over. The
submitted answer is validated again on the server against freshly generated
options.

### Continuations and persistence

A stack object or other resolving effect carries an explicit continuation
instead of splicing `noOp` instructions into its instruction list:

```js
{
  program: [...],            // the effect program (immutable during resolution)
  frames: [{ pc: 2, loop: null }],
  bindings: { t1: { cardId: '...' }, discarded: [{ cardId: '...' }] },
  pendingDecision: { kind: 'chooseObjects', chooser: 2, options: [...], min: 1, max: 1 },
}
```

- The whole object is JSON-serializable and validated by schema on load.
- Restoring a saved game and continuing must give the same result as
  continuing without the save. This is tested generically per decision kind and
  control step, not per card.
- Legacy stack objects and pending choices keep their existing persistence
  path until the last legacy type is removed.

### Events and watchers

- Events keep the existing shapes (`creature-died`, `permanent-exiled`,
  `counters-removed`, ...) where they exist. New primitives emit events from
  one documented list. Treat the event list as a contract with a schema, like
  operations.
- Trigger conditions are *event patterns*: event type plus filters on the
  event's objects and players (`{ event: 'zone-change', from: 'battlefield',
  to: 'graveyard', object: { types: ['creature'], controller: 'you' } }`).
- **Watchers** record game history from events: cards drawn, spells cast,
  creatures that died, damage dealt, permanents that entered, life gained or
  lost, attacks — this turn or this game, per player or object. Quantities and
  conditions read watchers. New card-specific `turnState` fields are not added;
  each existing field moves into a watcher, duration, or delayed trigger during
  migration.

### Durations and delayed triggers

- Durations: `untilEndOfTurn`, `untilYourNextTurn`, `whileSourceOnBattlefield`,
  `untilSourceLeaves`, `forAsLongAs` (with a condition), `endOfCombat`, and
  `permanent`. One expiry mechanism handles all of them.
- Delayed triggers: `createDelayedTrigger` registers `{ when: <event pattern or
  step>, once: true, effect: <program>, bindings }`. This replaces fields like
  `runeswordLeaveTriggers` and `removalDelayedDestroyTriggers`.
- Linked abilities ("exiled with this", "until this leaves the battlefield")
  use a generic link record keyed by source object and link id.

### Continuous effects and layers

- Keep `CHARACTERISTIC_LAYERS`, `deriveCardCharacteristics`, and
  timestamp ordering.
- Static abilities produce continuous effects whose `affected` is a filter, not
  one of the fixed `targetSelector` values. The fixed selectors become filters
  during migration.
- Effects apply layer by layer. Whether an effect applies to an object is
  decided when the effect is applied, from the characteristics the object
  has at that point (after earlier layers and earlier effects in the same
  layer).
- Within a layer, timestamp order, except for dependencies (rule 613.8,
  done in H.1): an effect waits for the same-layer effects that would change
  what it applies to; effects in a dependency loop use timestamp order; the
  order is re-determined after each effect. Since H.2 this includes
  existence: an effect that removes all abilities from a static ability's
  source comes first, and the static ability then does not exist. Pieces of
  one ability share an `ability` key; once one piece has applied, the
  others keep applying in later layers (613.6). Not covered yet:
  dependencies on what an effect does to its objects (a counted amount).

### Replacement and prevention effects

- One pipeline in the canonical mutation helpers: each zone change, damage
  event, life change, counter placement, draw, and token creation checks the
  applicable replacement effects.
- A replacement effect is an event pattern plus a modification. Self-replacement
  effects apply first. When several apply, the affected player or controller
  chooses the order through the `replacementOrder` decision (rule 616).
- Each replacement applies at most once per event.

#### Moves into a graveyard (GE1, 2026-11-29)

Until GE1 a card reached a graveyard from about 55 places (`graveyardCards.push` in `rules-state.mjs`,
`rules-stack.mjs`, `rules-casting.mjs`, `library-actions.mjs`, `engine/ops/*.mjs` and others), each updating the
count itself; only the battlefield path (`movePermanentFromBattlefield`) could send a card elsewhere instead, through
a chain of card-specific checks (Legacy Weapon, Nine-Ringed Bo, Nexus of Fate, RM1's "would die"). "If a card would
be put into a graveyard from anywhere, <exile it / shuffle it into its owner's library> instead" (Rest in Peace,
Leyline of the Void, Darksteel Colossus) had nowhere to apply.

- **One entry point:** `server/rules-state/graveyard-moves.mjs`. `putCardIntoGraveyard(seats, turnState, card, { from, seat })`
  is the only rules code that adds a card to a graveyard: it finds the owner's graveyard (a card goes to its owner's,
  404.2), places the card, updates the count, and returns `{ destination, seat }`, where `destination` is
  `'graveyard'`, `'exile'` or `'library'`. A guard test (`tests/graveyard-moves.test.ts`) fails on a
  `graveyardCards.push`/`unshift` anywhere else under `server/`, except the table's manual moves and game setup
  (`card-movement.mjs`, `seat-session.mjs`): a player dragging a card is not a rules event.
- **Replacements before the move (614.1):** `graveyardDestination(seats, turnState, card, from)` decides where the
  card goes. Step 1 (GE1) moves no behaviour: it returns `'graveyard'`, and the battlefield path keeps its chain.
  Step 2 (MV1) reads replacement effects of the event type `zone-change` with `to: 'graveyard'`: the card's own
  ("if this would be put into a graveyard from anywhere", a self-replacement applied first, 614.15) and those of
  permanents (Rest in Peace), with a filter on the card and its origin. The battlefield path asks the same
  resolver, so a creature exiled instead never dies (700.4): no "dies" event, no death triggers.
- **Callers use the result:** a caller that reports the move (a discard, a mill, a spell resolving, a death) reports
  the destination it got back, so "put into a graveyard" triggers and history see only real graveyard entries.
- **Order:** last known information, counters and attachments stay where they are today (the battlefield path);
  the entry point only places the card. Moves to exile, hand and library can get entry points of the same shape
  later.

### Costs

- Costs are a list of cost components: mana (including X and hybrid), tap,
  untap, sacrifice, discard, exile, life, counters, return, and energy.
- Activation and casting follow two steps: **plan** (all choices made, every
  component checked against the same rules the commit will use) and then
  **commit** (pay everything). Commit must not fail after planning succeeds. If
  a component cannot guarantee that, it must provide rollback and a test.
- This generalizes the prevalidation added by the previous refactor. Keep its
  regressions (High Market, Miren, Bloodletter Quill, overlapping counter
  costs).

## Card identity and precedence

- Definitions are keyed by **display name plus Oracle profile**. The profile is
  a stable hash of normalized Oracle text and face texts, matching the ledger's
  `oracle_profiles` notion. A printing-ID override (local `cards.id`) is allowed
  only where printing metadata changes behavior. Never key by Scryfall URL.
- Precedence when several sources define the same name and profile:
  1. Authored override (`server/card-scripts/authored/`).
  2. Base snapshot (`server/card-scripts/base/`).
  3. Oracle-compiler output (`server/card-scripts/oracle-compiler/`).

  During migration, a legacy definition stays in force until its replacement
  has passed differential and conformance tests. Then the legacy entry is
  deleted. This keeps every currently `full` card's behavior intact.
- **Known exception: the Oracle compiler's permanent triggers.** For spells
  the Oracle compiler ranks last (4). For permanents, its "enters" triggers
  are produced inside the legacy derivation (`getCompiledPermanentEnterTrigger`
  in `card-rules.mjs`), so they rank with legacy (2), above the import.
  Measured 2026-11-15, this changes no card:
  - The compiler claims a permanent only when the trigger plus keywords is
    its whole rules text, so it never hides a fuller import with a partial
    result.
  - All 44 permanents it claims are `full`, and imports are inactive for
    `full` cards (`active.json`).
  - 0 of the 491 active imports with triggered abilities are shadowed.

  Revisit if imports may ever replace `full` cards, or if the compiler starts
  claiming part of a permanent's text.

## Target state: one definition per card

Not part of Phase 4. Tracked in #330, after `engine/effect-language` is
merged into `feature/card-rules`.

The ranked sources above are a migration device, not the goal. Today one card's
behavior can come from several sources, merged per ability kind (an imported
triggered ability applies only when legacy defines none). That is harder to
reason about and test than a single definition.

**Target:**

- Every card has exactly one stored definition, keyed by name and Oracle
  profile and written as effect programs (`server/card-scripts/generated/data/`),
  merged deterministically from:
  - **authored card scripts** (`server/card-scripts/authored/`), for
    hand-written or hand-corrected cards;
  - the **base snapshot** (`server/card-scripts/base/`); and
  - **Oracle-compiler output** (`server/card-scripts/oracle-compiler/`),
    regenerated deterministically from the local catalog.
- No legacy definition code, no runtime Oracle-text compilers, and no
  per-kind merging. A card with no definition has none, and the coverage
  ledger says so.
- Precedence collapses to authored, then generated, decided once per card.
- Rules plumbing stays: casting, activation, trigger queuing, the stack,
  and the engine. It just no longer fills legacy-shaped instructions.

**Steps (sub-issues of #330):**

1. **#326:** producers write effect programs instead of legacy-shaped
   literals; the definition compilers and `legacy-shapes.mjs` go.
2. **#327:** the `name ===` definition branches in `card-rules.mjs` move into
   authored card scripts.
3. **#329:** the pattern-based derivation still in `card-rules.mjs` (Oracle-text
   regular expressions such as the land mana-line parser) and the Oracle
   pattern compiler run once over the catalog. Their output is stored as
   generated definitions, and the runtime derivation is deleted.

Throughout, every card marked `full` keeps passing; `npm run validate` and the
migration differential stay green.
- Two definitions from the same source for one name and profile are an error.

**Stored format (owner decision, 2026-11-17):** step B stores each card's
*loaded surfaces*, the definitions the game reads today: the rule
definition, the spell (both room doors), the adventure faces, the printed
activated abilities and the land rules, in today's shapes, keyed by name
and Oracle profile. Rules code that reads them doesn't change. Instance
state stays a runtime overlay over the stored definition: tokens, copies
(Sculpting Steel, Machine God's Effigy, copied or temporary activated
abilities), face-down and transformed cards, counters, Equipment modifiers,
tapped-source suppression, bestow, unlocked Room doors, the final Saga
chapter, and a few card-specific fields (B.1 lists them).

### Later: a unified definition schema

Scheduled in Phase 5 after step C and the stage 1 promotions, before stage
3 (owner decision D5, 2026-11-17; `phase-5-plan.md`).

**Why.** After step B every card has one stored definition, and every effect
body is an effect program. What is not unified is everything around the
bodies. Measured over the loaded definitions (2026-11-17):

| Surface | Distinct fields | Used by 3 cards or fewer |
| --- | ---: | ---: |
| Rule definition | 134 | 114 |
| Spell | 93 | 57 |
| Activated ability | 175 | 111 |
| Triggered ability | 227 | 166 |
| Land rules | 102 | 43 |

About two-thirds are card-specific flags that some rules module reads by
name. Each new kind of card adds fields here instead of reusing an engine
concept, and the five surfaces overlap (a land's mana abilities live in the
land rules, other mana abilities among the activated abilities).

**Target.** One schema for every card, as in [Card definitions](#card-definitions):
a definition has faces, and each face has abilities by kind (`spell`,
`activated`, `triggered`, `static`, `replacement`, `keyword`).

**Mapping by family:**

- **Triggers:** `eventType` and the `filter*` fields become event patterns
  (an event plus filters on its objects and players, see
  [Events and watchers](#events-and-watchers)); `triggerFromGraveyard` and
  similar become the ability's zone; intervening-if fields become its
  condition.
- **Activated abilities:** `manaCost`, `tapCost`, `sacrificeSource`,
  `removeCounterCost`, `additionalPermanentCost` and the other cost fields
  become cost components ([Costs](#costs)); timing and limit fields become
  activation restrictions; `manaAbility` marks a mana ability.
- **Land rules:** mana productions become mana abilities (activated, with
  `addMana` programs and their costs); entry rules become replacement
  effects ("enters tapped unless ...").
- **Rule-definition flags:** each becomes a static ability: a continuous
  effect with an affected filter, or a rule-modifying static (library
  permissions, hand-size rules, "players can't ..."). Flags shared by
  several cards get one static kind each; flags used by one card become that
  card's static ability written with existing filters and conditions.
- **Spells:** targets, modes and additional or alternative costs become the
  spell ability's declarations; split, adventure, room and other faces become
  faces.
- **Keyword abilities:** the `keyword` kind with its values.
- **Instance overlays** stay characteristics and layer effects applied over
  the definition at run time.

**Approach.** One family at a time, on the stored data:
1. Define the schema element and the engine support, with focused tests.
2. Convert the stored definitions with a script (a data migration; the
   stored data is the only source after step C).
3. Move that family's readers to the new element and delete the old fields'
   readers.
4. Validate and run the migration differential for each family.

**How it runs (2026-11-18).** `server/engine/card-definition.mjs` defines the
stored form. `toUnifiedDefinition` is the conversion: the generator applies it
to the merged base snapshot, compiled definitions, and authored scripts.
`surfacesFromDefinition` gives the old surfaces back to readers of families that
haven't moved. Each family batch moves one family's fields into schema elements,
moves its readers, and removes that family from the conversion back. Order:
rule-definition flags, triggers, activated abilities and costs, land rules,
spells, keywords.

## Definition pipeline and coverage status

All card definitions are 100% native, built deterministically from:
1. `server/card-scripts/authored/` (hand-authored card definitions, highest precedence),
2. `server/card-scripts/base/` (clean native base snapshot), and
3. `server/card-scripts/oracle-compiler/` (deterministic Oracle-text compiler).

A compiled or generated definition **never** promotes a card to `full` by
itself. A card becomes `full` only when:

- every Commander-legal profile and face has a definition,
- the generated conformance tests pass (see [Testing](#testing)), and
- the card's mechanics have behavioral tests.

This keeps the rules in [`card-coverage-goal.md`](card-coverage-goal.md)
unchanged: our own tests decide.

## Migration strategy

The migration is gradual: new and old paths coexist until each legacy piece is
proven replaceable.

1. **Dual dispatch.** A stack object carries either a legacy `instructions`
   list or a `program`. Resolution dispatches on which is present. Legacy
   resolution is not modified except to delete migrated branches.
2. **Lowering.** For each legacy instruction type, write a lowering in
   `server/engine/legacy-lowering/` that turns the legacy instruction into an
   effect program. Lowering is applied where definitions are produced, so stored
   legacy definitions keep working and saved games stay loadable.
3. **Differential test.** For each lowered type:
   - Find the catalog cards whose profiles use it (from the profile comparison
     scan).
   - Build scenarios with the shared fixtures, and run each through both the
     legacy path and the lowered path with identical decisions and seeded
     randomness.
   - Compare complete seats, turn state, stack, events (type, order, payload),
     pending decisions, and the entitled player views.

   Differences are either fixed or recorded as an intentional, tested bug fix.
4. **Delete.** Once a type passes, switch its producers to emit programs, then
   delete the legacy validator, executor, resolver, targeting, and UI branches
   for that type. Each deletion also removes that type from the legacy
   registries and contract tests.
5. **Order.** Migrate by reach, starting with the types used by the most `full`
   cards. Group card-specific types with the generic type they reduce to. Count
   progress with the measures in [Success measures](#success-measures).
6. **Choices.** Each legacy choice kind maps to a generic decision. The legacy
   kind is deleted when its last producer is migrated. Saved games with an old
   pending choice are converted on load by a tested mapping, or rejected with a
   clear message if they can't be. There is no silent drop.

### Freeze

From the start of Phase 2, **do not add** new legacy instruction types, legacy
pending-choice kinds, card-specific `turnState` fields, or `name ===` behavior
branches. New behavior goes into primitives, filters, quantities, or authored
definitions. A temporary exception requires a progress-log entry explaining why.

## Phases

Each phase has an exit gate. Report actual effort against the estimate in the
progress log, and reforecast if a phase misses by more than 50%.

### Phase 0 — Setup (done 2026-11-05)

- Validate the refactor tip, fast-forward `feature/card-rules`, and create
  `engine/effect-language`.
- Archive the refactor documents. Adopt this design. Update `AGENTS.md` and the
  roadmap.

### Phase 1 — Core and trial (#320; estimate ~1-1.5 weeks; implementation complete 2026-11-05, awaiting user review)

- `schema.mjs`, the op registry, `interpreter.mjs` with continuation and
  persistence, `filters.mjs`, `quantities.mjs`.
- About 12 primitives: `dealDamage`, `drawCards`, `gainLife`, `loseLife`,
  `move`, `destroy`, `sacrifice`, `addCounters`, `createToken`, `modify`,
  `tap`/`untap`, `chooseObjects`.
- Control steps `may`, `if`, `forEach`, `chooseMode`.
- Decisions `yesNo`, `chooseObjects`, `chooseMode`, each with one browser
  renderer.
- The differential harness, extending `compare-rules-engine-scenarios.mjs`
  into a reusable test helper.
- **Trial migration of about 20 legacy types**, mixing generic and
  card-specific ones. Suggested candidates (confirm that each still exists, and
  swap in others if reach data suggests better ones):
  - `dealDamageToEachOpponent`, `dealDamageToEachCreature`
  - `loseLifeEachOpponentAndGainLifeLost`, `gainLifePerSubtypeOnBattlefield`
  - `addCounterToEachTargetCreature`, `returnPermanent`
  - `destroyPermanent`, `exilePermanent`
  - `putTopCardOnBottom`, `sacrificeSourceAndCreateTokens`
  - `discardThenUntapSource`, `urzasTomeDrawThenDiscardChoice`
  - `millAndCreateNecronWarriors`
  - `destroyNonlandPermanentsWithManaValueAtMostSourceCounters`
  - `scheduleDestroyAtNextEndStep`, `exileTargetCreatureUntilSourceLeaves`
  - `gainControlUntilEndOfTurn`, `colfenorsUrnMayExileDyingCreature`
  - `runeswordCombatEffect`, `moonringMirrorUpkeepChoice`
- **Exit gate:**
  - All trial types are lowered, differentially tested, and deleted from the
    legacy path.
  - `npm run validate` passes.
  - The progress log records the measured effort per type and any changes to
    this design.
  - The user reviews the trial before Phase 2 starts.

### Phase 2 — Core breadth (#321; estimate ~2 weeks; complete 2026-11-05, open items moved to Phase 3)

- The full primitive set from the table above.
- All decision kinds and their renderers.
- Watchers, durations, delayed triggers, and links.
- Triggered, static, and replacement abilities on the new model, including
  event patterns and the replacement pipeline.
- Cost plan/commit on the new model for activated abilities and spells.
- Keyword definitions as ability expansions where feasible.
- **Exit gate:**
  - Every ability kind and decision kind has generic tests: behavior and
    persistence round-trip.
  - The freeze is in effect.

### Phase 3 — Legacy migration (#322; estimate ~3-5 weeks; complete 2026-11-08, open items moved to Phase 4)

- Lower, test, and delete legacy instruction types and choice kinds in batches
  of about 20-50, by reach.
- Move `turnState` special fields into watchers, durations, and delayed
  triggers.
- Port the Oracle compiler's clause functions to emit effect programs. The
  compiler stays constrained and complete-or-unsupported.
- **Exit gate:**
  - No legacy instruction types or choice kinds remain, or a short list of
    named, justified holdouts with an end date.
  - Every previously `full` card still passes its tests and differential
    checks.
- **Named holdout (decided 2026-11-08):** `artifactZoneAction` (101
  sub-actions, about 200 card uses, including Knowledge Pool and its
  `knowledge-pool-cast` choice) stays on the legacy path past the Phase 3
  exit gate.
  - Plan: split it into its sub-actions during Phase 4. A card currently `full`
    keeps its legacy path until its replacement passes our tests.
  - End date: the end of Phase 4 (#323).

### Phase 4 — Definition pipeline & keyword expansions (#323; complete)

- **Moved from Phase 3 (decided 2026-11-08):**
  - Replacement ordering (rule 616) and the native replacement-ability form.
    The replacement pipeline's callers (combat damage, noncombat damage,
    life changes, draws, mana) become resumable so the affected player can
    choose the order. Until then replacements apply in timestamp order.
    The engine replacement form also unblocks the Oracle token clauses
    (Mirrormind Crown).
  - Layer dependency ordering (rule 613.8). Cards that need it are recorded
    as `partial` until then.
  - Keyword definitions as native ability expansions.
- Build the definition validator, compiler, and conformance-test suite.
- **Exit gate:**
  - Generated definitions pass schema validation.
  - The conformance tests run in `npm run validate` within the agreed time
    budget.

### Phase 5 — Card expansion (#324; ongoing)

- Promote imported and compiled cards to `full` cohort by cohort, as their
  tests pass.
- Add the remaining rules subsystems when a measured set of cards needs them:
  multi-face cards, planeswalkers and loyalty, battles, copy effects, control
  changes, layer dependencies, and split second.
- Write authored definitions for cards that neither import nor compile.
- Follow the cohort and ledger rules in
  [`card-coverage-goal.md`](card-coverage-goal.md).

## Testing

Follow [`testing-strategy.md`](testing-strategy.md). In addition:

- **Primitives and control steps:** focused behavioral tests per primitive and
  step, including edge cases (illegal targets, zero amounts, replacements).
- **Decisions:** generic persistence round-trip per decision kind: suspend,
  save through the table-store boundary, restore, continue, and compare with
  the uninterrupted path.
- **Conformance (every card):** generated, cheap checks per definition. The
  definition loads and validates, every ability and face is represented, targets
  and costs are well-formed, and a smoke resolution of each ability on a minimal
  board succeeds without errors.
- **Differential (migration):** legacy versus lowered, as described above.
  Scenarios live in `tests/support/effect-migration-scenarios.mjs` and their
  verified results are stored in `tests/fixtures/effect-migration-snapshot.json`.
  `tests/effect-migration-snapshot.test.ts` checks every scenario against
  that snapshot in `npm run validate` and `npm run validate:fast`, so later
  changes cannot silently alter migrated behavior. (The historical one-off
  pre-migration baseline comparison script was retired after Phases 0–4
  completed.)
- **Scenarios:** representative full-game scenarios per mechanic family, kept
  separate from per-card checks.
- Keep every existing test. Delete a test only together with the legacy code it
  exclusively covers, and only after an equivalent check covers the behavior on
  the new path. Record such deletions in the progress log.
- Run focused files during iteration and `npm run validate` before considering
  a batch complete.

## Operating rules for agents

- Work in bounded batches. A batch is "the next N legacy types", "primitive X
  plus the cards that need it", or "cohort Y", with a stated size up front.
  Complete the batch you start.
- Commit code and its tests together. Do not make separate commits that only
  record verification evidence. Update the progress log once per batch.
- Do not write new plan, review, or verification documents for routine batches.
  If the design needs to change, edit this document and log the change.
- Keep unsupported behavior visible: unmapped import items, `partial` and
  `unsupported` ledger statuses, and explicit rejection of malformed state.
  Never silently drop, default, or catch away errors.
- Preserve hidden-information boundaries, manual/rules-disabled behavior, and
  saved-game loading.
- Excluded mechanics (Planechase, Stickers, Tickets, pregame actions including
  Drafts, and Attractions) stay excluded.
- If a real blocker prevents completing a batch, record it in the progress log
  and report it. Do not narrow the batch silently.

## Risks and open questions

- **Hidden legacy quirks.** The giant dispatch functions contain card-specific
  behavior that lowering may miss. The differential harness is the mitigation;
  migrate by reach so problems show up early on well-tested cards.
- **Definition fidelity.** Unmapped Oracle text is reported, never guessed;
  conformance and behavior tests decide correctness.
- **Test runtime.** 30,000 cards of conformance checks must stay within a
  practical budget. Conformance checks avoid full game setup; measure each
  phase.
- **Rules depth.** Layer dependencies, complex copy effects, and unusual
  timing are deferred until measured need, and keep those cards `partial` in
  the meantime.
- **Open:** exact storage format and sharding of imported definitions (JSON
  shards by first letter versus one file per card). Decide in Phase 4 based on
  diff size and load time.

## Progress log

One entry per batch, newest last. Historical progress logs for Phases 0–4 (through 2026-11-17), Phase 5 (30,014 `full`, through 2026-12-13), and Phase 6 (31,980 `full`, through 2026-12-14) are kept in the legacy archive repository.

Post-Phase-6 batch entries are kept one file per batch in `docs/batches/` and collected below.

<!-- batches:start (generated from docs/batches/ by `npm run docs:batches`; edit those files, not this region) -->

### 2026-12-14 — MBC: Mystery Booster Commander (59 cards, #342 Staged Multi-Batch Track)

- **Staged Multi-Batch Track (`#342`):** Implemented, integrated, and verified all **59 / 59** Mystery Booster Commander (`mbc`) cards across Stage A (shared engine hooks & named tokens) and four parallel Stage B authoring batches, bringing total tracked `full` coverage to **32,072** (`0` open cards remaining in `mbc`):
  - **MBC-1 (`server/card-scripts/authored/cards/mbc-1-rulebreaker-and-walkers.mjs`, 17 cards):** All 8 `Rulebreaker` commanders (`Grizzlegom, Hurloon Hero`, `Maular, the Next Evolution`, `Seluma, Light of Aysen`, `The Everforger`, `The Unluckiest Planeswalker`, `Tolabow, Loch Rascal`, `Valko Indorian`, `Whtz, the Bibliophile`), all 8 remaining Planeswalkers (`Arzakon`, `Dyfed, the Guiding Hand`, `Feroz, Ulgrotha's Warden`, `Greensleeves`, `Sifa Grent`, `Thomil, the Destroyer`, `Venser, Visionary Traveler`, `Worzel, the Protector`), and Legendary Sorcery commander `Ashaya's Enduring Bond` (`tests/mbc-1-rulebreaker-and-walkers.test.ts`).
  - **MBC-2 (`server/card-scripts/authored/cards/mbc-2-creatures-a-h.mjs`, 15 cards):** `Autumn Willow, Harmony`, `Balefang the Unslayable`, `Boss Uramon, Shadow's Reach`, `Chief Magistrate of Mercadia`, `Chira, All In`, `Davvol, Evincar of Rath`, `Dragon's Smile`, `Ekthi, Contaminator Priest`, `Elda, Conjurer of Spectacle`, `Flitwing, Lyev Detective`, `Glava, Five-Advents Mage`, `Grakk the Pacifist`, `Grandmother Goby`, `Gustha Ebbasdotter`, and `Homer, the Hermit` (`tests/mbc-2-creatures-a-h.test.ts`).
  - **MBC-3 (`server/card-scripts/authored/cards/mbc-3-creatures-i-o.mjs`, 15 cards):** `Istvan, Butcher of Eln`, `Itazura, Lingering Wick`, `Jabs, Mistress of Mockery`, `Jandor, Fortuned Traveler`, `Joven and Chandler`, `Kuroki, Thief of Talents`, `Lyna, Veil of Vengeance`, `Massimo, the Magician`, `Matoc, Lavamancer`, `Meatsqueak, Hoard Lord`, `Miss Highwater`, `Nephilim Epochal`, `Nivea, Beloved Battlemage`, `Olag and Miau, New Friends`, and `Olinda the Oblivious` (`tests/mbc-3-creatures-i-o.test.ts`).
  - **MBC-4 (`server/card-scripts/authored/cards/mbc-4-creatures-r-z.mjs`, 12 cards):** `Rikala, Homarid King`, `Sahir, Visitor in Darkness`, `Sash and Waistcoat, Unmen`, `Selenia, the Cursed Heart`, `The Madcap Jester`, `The Muckslinger Gang`, `The Weaver King`, `Tresserhorn's Lord, Returned`, `Tsagan, Raider Warlord`, `Uugguu, the Omniplasm`, `Yume, Chronicler of Valor`, and `Zagorka, Mother of Sanctum` (`tests/mbc-4-creatures-r-z.test.ts`).
- **Stage A shared engine additions & fixes:**
  - **Shadow keyword counter (CR 122.1b):** Added `['shadow', 'Shadow']` to `KEYWORD_COUNTER_TYPES` (`server/rules-counters.mjs`) and moved `Minas Morgul, Dark Fortress`'s Wraith-subtype effect onto its own authored card (`server/card-scripts/authored/cards/minas-morgul-dark-fortress.mjs`) via `duration: 'whileTargetHasCounter', counterType: 'shadow'` so bare `shadow` counters (`Lyna, Veil of Vengeance`) grant only `Shadow`.
  - **Static keyword grants & checks:** Added static `'Living weapon'` ETB triggers (`Ekthi`), `firstMatchingCategory: 'nonlegendaryCreature'` for `Demonstrate` (`Elda`), static `grantSaddle` + derived `Mount` type check (`Jandor`), static `'Assist'` grant + `assistSeatIds`/`eventAssistSeat` tracking (`Yume`), and `entersWithCounters.ifCastFrom: 'notHand'` (`Venser`).
  - **Player counters, starting deck size, & game-loss snapshots:** Added `startingDeckSize` tracking (`server.mjs`, `table-store.mjs`, `seat-session.mjs`, `quantities.mjs`, `Whtz`), generic `addPlayerCounters` + `{ playerCounters }` quantity (`Miss Highwater`), non-enumerable `lostPermanents` snapshot on `player-lost` + `createLostPlayerCopies` op, and token Aura support in `playerEnchantKind` + `enchantedPlayerLifeLossDouble` (`Selenia's Curse`).
  - **Triggers & ops:** Added `randomAction` trigger family (`Chira`), `exactSelfDamageOrLifeLoss` trigger family (`Sahir`, distinguishing damage from non-damage spell/ability life loss), `abilityActivated.hasXInCost` + `setEventStackX` op (`Glava`), `cardsPutIntoExile.causedBy: 'you'` (`The Madcap Jester`), command-zone inclusion in `creatureCardsYouOwnOutsideBattlefieldOrStack` (`The Muckslinger Gang`), and noncreature token replacement labels (`Flitwing`).
  - **Authored tokens (`server/card-scripts/authored/tokens.mjs`):** Added `Black Lotus`, `Feroz's Ban`, `Giant Badger`, `Lord of the Pit`, `Selenia's Curse`, `Sanctum`, and Worzel's `Cat` loyalty-tapper token.
- **Verification:** `npm run cards:triage -- --set mbc` reports `0` remaining open cards; `npm run cards:sweeps` passes **26/26 sweeps = 0 of 32,072 full cards**; full `npm run validate` green.

### 2026-12-14 — SLD-Dune: Dune Secret Lair (9 cards, #342 Fast Single-Batch Track)

- **Fast Single-Batch Track (`#342`):** Authored, integrated, and verified all **9** new cards from the Dune Secret Lair (`sld`, 2026-11-30) in `server/card-scripts/authored/cards/sld-dune.mjs` with real-catalog behavior tests in `tests/sld-dune-secret-lair.test.ts`, bringing total tracked `full` coverage to **32,013** (`0` open cards remaining in `sld`):
  - `Paul Atreides, Ducal Heir`, `Muad'Dib, Prophet Foretold`, `Padishah Emperor Shaddam IV`, `Mohiam, Imperial Truthsayer`, `Princess Irulan Corrino`, `Chani, Blade of Sietch Tabr`, `Baron Vladimir Harkonnen`, `Reverend Mother Jessica`, and `Shai-Hulud`.
- **General engine fixes surfaced during authoring:**
  - **Multi-instance Prowess (CR 702.108b):** Updated `server/card-rules.mjs` so a permanent with multiple printed instances of `Prowess` (e.g., `Reverend Mother Jessica`'s `Prowess, prowess`) queues one trigger per instance via `getCardKeywordAbilityCount(card, 'Prowess')`. Updated `server/card-scripts/generated/merge.mjs` so single-faced cards not in `base/` automatically populate `textFacts.keywordCounts` via `faceKeywordCounts(...)`.
  - **Counted-player reflexive triggers:** Updated `server/engine/delayed.mjs` so delayed/reflexive triggers whose `targets` declare a counted player target (`maxTargets > 1 && seatId`) and whose program references `targetSeatIds` automatically bind `targetSeatIds: 'targetSeats'` (needed for `Mohiam, Imperial Truthsayer`'s two-player plot reflexive trigger).
- **Verification:** `npm run cards:triage -- --set sld` reports `0` remaining open cards; `npm run cards:sweeps` passes **26/26 sweeps = 0 hits**; full `npm run validate` green.

### 2026-12-14 — Spoilers NAU/NAC & MDD/MDC (17 cards, #342 Fast Single-Batch Track)

- **Fast Single-Batch Track (`#342`):** Authored, integrated, and verified all **17** pre-release spoiler cards across `nau`/`nac` (9 cards, 2027-02-05) and `mdd`/`mdc` (8 cards, 2027-04-09) in `server/card-scripts/authored/cards/spoilers-nau-mdd.mjs` with real-catalog behavior tests in `tests/spoilers-nau-mdd.test.ts`, bringing total tracked `full` coverage to **32,089** (`0` open cards remaining in `nau,nac,mdd,mdc`):
  - **NAU / NAC (9 cards):** `Abyssal Lotus`, `Calmwater Mentor`, `Goramou the Coral-Taken`, `Ring of Unity`, `Salinae, the Ocean Mother`, `Shimmering Citadel`, `Tecton, Malignant Ruin`, `The Noble Serpent`, and `Xeketh, Revenist Faithful`.
  - **MDD / MDC (8 cards):** `Gargantos, the Endbringer`, `Hela, Mistress of Darkness // Dark Tutor`, `Hela's Arcanum`, `Magik, Illyana Rasputin // Darkchild, Demon Uncaged`, `Penance Stare`, `Rise from the Nether`, `Temple of Khonshu`, and `The Darkhold`.
- **General engine hooks surfaced during authoring:**
  - **Vengeance spell faces (`server/spell-faces.mjs`, `server/card-rules.mjs`, `server/rules-casting.mjs`, `server/prepared.mjs`, `server/engine/castable-faces.mjs`, `src/features/table-controller.ts`, `src/models.ts`):** Added `Vengeance` spell-face support (`Hela, Mistress of Darkness // Dark Tutor`): castable only from your graveyard (exposed as `Cast Vengeance` in the graveyard menu via `vengeanceCost`, never offered as a modal back face from hand) and exiled when leaving the stack without Adventure exile-cast permission.
  - **Transforming MDFCs (CR 712.3, `server/modal-faces.mjs`, `server/rules-casting.mjs`):** Updated `isModalPermanentBack` so modal double-faced cards whose back face has a mana cost and whose front face can also transform (`Magik, Illyana Rasputin // Darkchild, Demon Uncaged` and Marvel transforming MDFCs) can be cast directly on either face and also transform on the battlefield.
  - **Multi-target & repeated-target pawprint modal spells (`server/rules-casting.mjs`):** Extended `modeTargets` / `modeTargetList` routing to pawprint-budget modal spells when multiple targeted modes are chosen or `choices.modeTargets` is supplied (`Hela's Arcanum`).
  - **Spell-copy card-type additions (`server/engine/ops/copies.mjs`):** Added optional `addTypes` to `copyStackObject` so copying a noncreature artifact spell as a 1/1 Fish creature (`Salinae, the Ocean Mother`) adds the `Creature` card type and sets `permanentType: 'creature'`.
  - **Emerged entry-origin filter (`server/engine/entry-origin.mjs`, `server/rules-resolution.mjs`):** Emitted `emerged: true` on `permanent-entered` events for emerged spells and added `cast: 'emerged'` to `ENTRY_CAST` (`Xeketh, Revenist Faithful`).
  - **Any-player life-loss on your turn trigger (`server/engine/ability-builders.mjs`, `server/engine/card-script-validator.mjs`) & `exileSource` on mana abilities (`server/engine/ability-builders.mjs`):** Added `anyPlayerLosesLifeYourTurn` (`Hela, Mistress of Darkness`) and propagated `exileSource: true` to mana abilities (`Abyssal Lotus`).
- **Verification:** `npm run cards:triage -- --set nau,nac,mdd,mdc` reports `0` remaining open cards; `npm run cards:sweeps` passes **26/26 sweeps = 0 hits**; full `npm run validate` green.

### 2026-12-14 — Star Trek (TRK / TRC + Promos, 444 cards, #342 Staged Multi-Batch Track)

- **Complete Star Trek (`trk`/`trc` + promos) rollout (`#342` Staged Multi-Batch Track):** Implemented, tested, and verified all **444** Star Trek cards (`69` compiled/base promotions, `5` Stage A anchor cards, `369` Stage B cards across 13 parallel packages `P01`–`P13`, and `1` `partial` `trc` creature `Ferocious Colonist`), reaching **32,533 / 32,533 (`100.0%`)** feasible card coverage (`0` unassessed, `0` partial, `0` unsupported, `0` uncovered tokens):
  - **Stage A (`server/engine/ops/assimilate.mjs`, `server/engine/trk-mechanics.mjs`, `server/card-scripts/authored/tokens.mjs`, `server/card-scripts/authored/cards/trk-stage-a-mechanics.mjs`, `tests/trk-stage-a-mechanics.test.ts`):**
    - Implemented **Assimilate (CR 701.72)** (`op: 'assimilate'` + `assimilatedWithSource` filter + CR 400.7 zone-change cleanup), **Beam me up [cost] (CR 702.196)** (catalog `keyword_costs` extraction + `beamMeUpCost` + `grantsBeamMeUpFromGraveyard` with CR 702.196b sole-Scotty self-exclusion + browser graveyard menu and creature-return selector in `src/`), and **Face a dilemma (CR 700.17)** (`youFaceDilemma` trigger, `dilemmasFacedThisTurn` quantity, `facedDilemmaThisTurn` condition across modal spells, triggers, and activated abilities).
    - Added all TRK/TRC tokens (`Human`, `Neuroflux Heirloom`, `New Planet`, `Tribble`, `Worm`, plus keyword-only tokens `Copy`, `Faerie`, `Klingon Warrior`, `Murf`, `Spacecraft Illusion`), bringing uncovered tokens to `0`.
    - Promoted `69` reviewed TRK/TRC definitions and authored `5` Stage A anchor cards (`Energize`, `Scotty, Miracle Worker`, `Seven of Nine`, `Borg Queen, Perfection Manifest`, `The Best of Both Worlds`).
  - **Stage B (`server/card-scripts/authored/cards/trk-p01.mjs` – `trk-p13.mjs`, `ferocious-colonist.mjs`, `tests/trk-p01.test.ts` – `tests/trk-p13.test.ts`):**
    - **Wave 1 (`P01`–`P05`, 144 Creatures):** Creatures parts 1–5 (`29` + `29` + `29` + `29` + `28`), all `full`.
    - **Wave 2 (`P06`–`P09`, 108 Creatures & Spells):** Creatures parts 6–7 (`28` + `28`) and Instants & Sorceries parts 1–2 (`26` + `26`), all `full`.
    - **Wave 3 & Stage C (`P10`–`P13` + `Ferocious Colonist`, 118 Artifacts, Enchantments, Lands, Spacecraft & Ability Words):** Artifacts & Enchantments (`27`), Artifacts/Enchantments/Lands (`27`), Spacecraft & Station (`35`), Ability Words *Seek out* / *Battlefront* / *Federation* (`28`), plus `Ferocious Colonist` (`1`, Double strike + Melee), all `full`.
  - **General additive engine primitives added during Stage B:**
    - `putHandPermanent.extraCounters`, `entersAsCopy` `cdaPower`/`cdaToughness` & `copyTargetCounters`, `libraryTopIsCard`, graveyard `putSourceOnLibraryBottom`, `additionalTriggers.cause.event = 'gainsLife'`, `replaceDestroyRemovePlusOneAndHeal` (P02); attached Equipment copy-profile reapplication on `becomeCopyOf` (P03); `grantsArtifactReplicate`, `combatRequirement` `goad` `whileYouControlSource`, `creaturesEnterTappedAndAttackingWhileAttacking`, `counterPutByYouThisTurn`, `abilityActivated` `anyZone` (P04); `modify` `additionalTriggers`, `playerEffect.cantSacrifice`, `grantActivated` `zone: 'exile'`, `p65eAbundanceDraw.randomOrder` (P05); `tapPowerValue.multiplier` + `'station'` support (P06); `grantSpellKeywords` `Undaunted` stacking, `bindPaidCostCards` `sacrifice` with CR 400.7 identity check, `reselectAttackerTargets.objects` (P07); `kickerWidensStackTarget` and `thisSpellIsFirstCastThisGame` (P08); `cantBeBeamedUp` static restriction and `simpleArtifactEnterTrigger` duplicate-trigger guard (P10); `castFromGraveyard` `allowSideboard: true` shared once-per-turn cap (P11); explicit `"artifact creature at N+"` Spacecraft station thresholds, `countersPutFirstTimeThisTurn` `charge`, `begunExtraTurnThisGame`, and `targetGroupsDone` for optional `minTargets: 0` trigger target groups (P12); `p65cCastCardCopies` dynamic `QUANTITY` `copiesPerCard` (P13).
- **Verification:** `npm run cards:triage -- --include-partial` reports `0` open cards (`32,533 / 32,533` feasible `full`), `npm run cards:sweeps` passes **26/26 sweeps = 0**, `tests/full-catalog-client-cast.test.ts` reports `0` gaps, and full `npm run validate` + `tsc && vite build` green.

### 2026-12-17 — Attraction Cards, Lit-Up Numbers, Junkyard & UI Showcase (#385; parent #382)

- **Attraction Engine & Rules (#385, CR 718, 701.51, 701.52, 505.5):**
  - Created canonical 20-card Commander-legal Attraction registry (`server/engine/attractions.mjs`) with authentic lit-up number combinations, automatic 10-card Attraction deck seeding (CR 718.2a), per-turn visit tracking, and CR 718.6 Junkyard replacement (`seat.junkyardCards`).
  - Added effect-engine ops (`server/engine/ops/attractions.mjs`): `openAttraction`, `rollToVisitAttractions`, `claimAttractionPrize`, `ferrisWheelPhaseOut`, and `myraImprintAttraction`.
  - Wired CR 505.5 / 703.4g precombat-main turn-based roll to visit Attractions (`server/combat-rules/phase-transitions.mjs`), CR 718.6 Junkyard SBA enforcement (`server/rules-state/sba.mjs`), `attractionsVisitedThisTurn` quantity, and `attraction-opened` / `attraction-visited` / `attraction-prize-claimed` / die-result triggers (`selfVisited`, `youVisitAttraction`, `youOpenAttraction`, `youClaimAttractionPrize`, `youRollDieResult1/2/4/6`, `youRollAttractionVisitSixFromGraveyard`).
- **Attraction UI Showcase (#385):**
  - Added glowing 1–6 Astrotorium light-bulb strips (`.attraction-lights-bar`) on battlefield Attraction cards with active visited-this-turn glow, plus Myra midway-imprint badges.
  - Added dedicated **Attraction** section in Card Inspector (`src/ui/card-inspect.ts`).
  - Added player HUD **Attractions** button (showing open/deck counts and last d6 roll) opening the `#attractions-dialog` modal showcasing last visit roll, open Attractions with live 1–6 bulbs, remaining Attraction deck count, and face-up Junkyard.
- **Cards & Coverage Ledger:**
  - Authored all **44** Commander-legal Attraction cards (20 Attraction artifact cards + 24 main-deck cards including `Command Performance`, `Costume Shop`, and `"Lifetime" Pass Holder`) in `server/card-scripts/authored/cards/attractions.mjs`.
  - Flipped all **44** Attraction ledger entries from `intentionally-excluded` to `full` in `docs/card-coverage-ledger.csv` and removed Attractions from `classifyPhase6Exclusion`.
- **Version bump:** Bumped `package.json` and `src/version.ts` from `0.24.0` → `0.25.0`.
- **Verification:** `tests/attractions.test.ts`, `npm run integrate`, `npm run cards:sweeps` (26/26 = 0), and `npm run validate`.

### 2026-12-17 — Planechase (Opt-in Toggle), Missed #386 Un-Set Cards, & Feasible Celebration/Promo Cards (#401)

- **Planechase Engine, UI, 11 Commander-Legal Cards, & 161 Official Planes & Phenomena (CR 901 / CR 311 / CR 312 / CR 701.31):**
  - Added `server/engine/planechase.mjs` and `server/engine/ops/planechase.mjs` (`rollPlanarDie`, `planeswalk`, `chaosEnsues`) implementing shared (CR 901.15) and per-player (CR 901.3) planar decks, starting Plane reveal skipping Phenomena (CR 901.5), sorcery-speed escalating-cost planar die special action (CR 901.9), inherent planeswalking triggered ability (CR 901.8), chaos ensues triggers (CR 311.7), Phenomenon SBA planeswalk (CR 312.7), `rollsExtraPlanarDice` (`Ichor Elixir`), and `planeswalkLookTopTwo` (`Susan Foreman`).
  - Added opt-in **Planechase: Off / On** and **Planar Deck: Shared / Per-Player** setup toggles in the `Table` drawer (`#tools-drawer`), an active-plane HUD banner (`#planechase-banner`) with the **Roll Planar Die** button and cost indicator, and a full **Active Plane** inspector dialog (`#planechase-dialog`).
  - Authored all 11 Commander-legal Planechase cards (`server/card-scripts/authored/cards/planechase-legal.mjs`) and promoted them to `full` in `docs/card-coverage-ledger.csv`.
  - Authored all 161 official Planechase Plane & Phenomenon cards (excluding `OUNK`/`PSSC` gag planes).
- **Missed Digitally Feasible `#386` Un-Set Cards (21 cards) & Exclusion Inventory Housekeeping (22 cards):**
  - Authored all 21 missed digitally feasible Un-set cards (`server/card-scripts/authored/cards/un-missed-401.mjs`), including `Buzzing Whack-a-Doodle`, `Gleemax`, `Infinity Elemental`, `Jack-in-the-Mox`, `Krark's Other Thumb`, `Mana Screw`, `Mirror Mirror`, `Mox Lotus`, `Sword of Dungeons & Dragons`, `The Grand Calcutron`, and `Water Gun Balloon Game`.
  - Added all 22 physically/metadata non-feasible bare-shell Un-set cards to `docs/silver-bordered-acorn-exclusions.md` (total 202 documented exclusions).
- **Celebration, Special Promo & Misc Silver-Bordered / Acorn Cards (15 cards):**
  - Authored all 15 digitally feasible promo cards (`server/card-scripts/authored/cards/promo-silver-401.mjs`), including `1996 World Champion`, `All-You-Can-Eat Buffet`, `Discord, Lord of Disharmony`, `Garruk the Slayer`, `Princess Twilight Sparkle`, `Rainbow Dash`, `Robot Chicken`, `Second City` (with Deep Dish Pizza token trigger), `Shichifukujin Dragon`, and `Spaghetti Junction`.
- **Version & Verification:** Bumped `0.28.0` → `0.29.0`; added `tests/planechase.test.ts` and `tests/un-and-promo-401.test.ts`; updated `docs/unimplemented-cards.md`, `docs/card-coverage-ledger.csv`, and `docs/silver-bordered-acorn-exclusions.md`; `npm run integrate`, `npm run cards:sweeps`, and `npm run validate`.

### 2026-12-17 — Subgame Cards & CR 730 Subgame Stack (#387; parent #382)

- **CR 730 Subgame Engine (`server/engine/subgames.mjs`, `server/engine/ops/subgames.mjs`):**
  - Built a LIFO subgame stack (`turnState.subgameStack`) supporting arbitrarily nested subgames, full parent-game suspension/restoration, CR 730.2 library/command-zone/supplementary-deck transfer, CR 730.3 <7-card loss detection, and CR 730.5 subgame-end card return & shuffle.
  - Wired automatic subgame completion into `performStateBasedActions` (`server/rules-state/sba.mjs`) so when a subgame ends (`<= 1` participant remaining), the parent game resumes automatically and applies the subgame card's main-game outcome instead of ending the match.
  - Implemented all 5 unique subgame cards individually (`server/card-scripts/authored/cards/subgames.mjs`):
    - **Shahrazad**: Standard subgame; each non-winner loses half their life, rounded up.
    - **Enter the Dungeon**: 5-life subgame; winner searches their main-game library for 2 cards into hand and shuffles.
    - **The Countdown Is at One**: 1-life subgame; non-winners take double damage for the rest of the main game.
    - **Tug of War**: 5-life subgame with interactive up-to-3 distinct-name permanent selection from each player's main-game library onto the subgame battlefield; winner puts their chosen initial permanent onto the main-game battlefield instead of shuffling it into their library.
    - **Shahrazad and Sindbad**: Combat-damage subgame gated by `onlyIfNoSubgamesThisMatch` (`turnState.subgamesPlayedThisMatch`), plus `{T}` draw-and-reveal-or-discard ability.
- **UI & Logging:**
  - Projected `subgameDepth`, `subgameSourceName`, and `subgameStartingLife` in `getPublicTurnState` (`server/table-view.mjs`) while keeping parent `subgameStack` private on the server.
  - Added a live `#subgame-banner` in the HUD (`src/ui/shell-drawers-template.ts`, `src/ui/hand-and-zones-renderer.ts`, `src/styles/battlefield-and-cards.css`) and `subgame-started` / `subgame-ended` game-log entries.
- **Coverage Ledger & Version Bump:**
  - Added `Shahrazad` to `INCLUDED_COMMANDER_BANNED_CARDS` (`scripts/seed-card-coverage-ledger.mjs`) and marked it `full` in `docs/card-coverage-ledger.csv`.
  - Bumped `package.json` and `src/version.ts` from `0.25.0` → `0.26.0`.
- **Verification:** `tests/subgames.test.ts`, `npm run integrate`, `npm run cards:sweeps` (26/26 = 0), and `npm run validate`.

### 2026-12-17 — Ticket Counters & Sticker Cards (#384, #383; parent #382)

- **Ticket Counters (#384):**
  - Added effect-engine `addTickets` op (`server/engine/ops/stickers.mjs`) with counter-replacement support (`replacedPlayerCounterAmount`), `counter-added` (`counterType: 'ticket'`) events, proliferate support, and live client projection (`seat.ticketCounters` in `server/table-view.mjs` + styled `TK` badge in `src/ui/shell-drawers-template.ts` and `src/ui/hand-and-zones-renderer.ts`).
- **Stickers & Sticker Sheets (#383, CR 123):**
  - Built the canonical 48 Commander-legal Unfinity sticker sheet registry (`server/engine/stickers.mjs`: 480 discrete stickers — 3 name, 2 ability, 2 P&T, 3 art per sheet), CR 123.2a 3-sheet selection, discrete usage & `{TK}` cost tracking, CR 123.6 name-word positioning and vowel/letter counting, and CR 123.5 hidden-zone cleanup.
  - Added interactive `putSticker` op (`server/engine/ops/stickers.mjs`), `sticker-placed` trigger event & filters, sticker object filters (`stickered`, `hasStickerKind`), sticker quantities (`boundStickerUniqueVowels`, `stickerCount`, `totalStickerPower`, `totalStickerToughness`, `artStickeredOwnedCount`), and sticker conditions (`eventStickerKind`, `boundStickerPlaced`).
  - Wired CR 123.6–123.8 into the layer system (`server/engine/sticker-layers.mjs` + `server/rules-characteristics/derive.mjs`: Layer 3 name stickers, Layer 6 ability stickers including `Pin Collection` and `Clandestine Chameleon` sharing and `Eldrazi Guacamole Tightrope` graveyard casting, Layer 7b P&T stickers, Layer 7c Threshold/Hellbent boosts), CR 123.1 copy exclusion (`OBJECT_STATE`), CR 123.5 hidden-zone SBA/move cleanup, and CR 702.33h Sticker Kicker (`Wicker Picker`).
  - Added UI presentation for stickers: color-coded battlefield sticker pills (`.card-stickers-strip`), Card Inspector "Stickers on this card" section, and a live Sticker Sheets modal (`#sticker-sheets-dialog`) showing each player's 3 active sheets with `{TK}` costs and live placement status.
  - Authored all **46** Commander-legal sticker/ticket cards (`server/card-scripts/authored/cards/stickers-tickets.mjs`), flipped **94** ledger entries (`46` cards + `48` sticker sheets) from `intentionally-excluded` to `full` in `docs/card-coverage-ledger.csv`, and updated the 2 Attraction-hybrid cards (`Command Performance`, `Costume Shop`) to `#385` Attractions exclusion.
- **Version bump:** Bumped `package.json` and `src/version.ts` from `0.23.2` → `0.24.0`.
- **Verification:** `tests/tickets-and-stickers.test.ts`, `npm run integrate`, `npm run cards:sweeps` (26/26 = 0), and `npm run validate`.

### 2026-12-17 — Silver-bordered / Acorn Wave 1: Contraptions, Host/Augment, and Acorn Stickers/Attractions (#386; parent #382)

- **Contraptions (`server/engine/contraptions.mjs`, `server/engine/ops/contraptions.mjs`):**
  - Added 15-card Contraption deck seeding (`ensureSeatContraptionDeck`), interactive Sprocket 1/2/3 assembly (`assembleContraption`), manual cranking (`crankContraption`), CRANK! counter movement (`moveCrankCounter`), automatic beginning-of-upkeep CRANK! counter advancement in `server/combat-rules/phase-transitions.mjs`, Scrapyard SBA replacement in `server/rules-state/sba.mjs`, and `selfCranked` / `youAssembleContraption` trigger shorthands.
  - Added battlefield Sprocket badges (`CRANK! Sprocket N`) and `scrapyardCards` / `crankSprocket` projection + game-log entries.
- **Host & Augment (`server/engine/ops/augment.mjs`):**
  - Added `augmentHost` op applying permanent P/T bonuses, granted keywords, and `augmentedByNames` tracking with battlefield Augment badges.
- **Authored Cards (122 cards):**
  - `server/card-scripts/authored/cards/un-contraptions.mjs` (71 cards: all 45 Contraptions + 26 Contraption-assembling cards).
  - `server/card-scripts/authored/cards/un-host-augment.mjs` (39 cards: 19 Hosts, 14 Augments, 6 Augment-referencing cards).
  - `server/card-scripts/authored/cards/un-acorn-stickers-attractions.mjs` (12 digitally feasible Acorn Sticker & Attraction cards).
- **Version & Verification:** Bumped `0.26.1` → `0.27.0`; `tests/un-contraptions-host-augment.test.ts`, `npm run integrate`, `npm run cards:sweeps` (26/26 = 0), and `npm run validate`.

### 2026-12-17 — Silver-bordered / Acorn Wave 2: Full Digitally Feasible Un-Set Coverage (#386; parent #382)

- **Digitally Feasible Silver-bordered & Acorn Cards (217 newly authored cards across 4 set modules):**
  - `server/card-scripts/authored/cards/un-ugl-und.mjs` (55 cards — `Unglued` & `Unsanctioned`)
  - `server/card-scripts/authored/cards/un-unh.mjs` (47 cards — `Unhinged`, including modal `Who // What // When // Where // Why`, `City of Ass`, `R&D's Secret Lair`, `Curse of the Fire Penguin`)
  - `server/card-scripts/authored/cards/un-ust-hho.mjs` (55 cards — `Unstable` & `Happy Holidays`)
  - `server/card-scripts/authored/cards/un-unf-ulst.mjs` (60 cards — `Unfinity` Acorn & `The List (Un-sets)`, including `Omniclown Colossus // Pie-roclasm` and `Nearby Planet`)
- **Non-Feasible Exclusion Inventory (`docs/silver-bordered-acorn-exclusions.md`):**
  - Documented all 180 genuinely non-feasible Silver-bordered / Acorn cards (dexterity, Gotcha! speech/gesture triggers, real-world apparel/person/phone/table-touching gags, art-inspection/print-layout metadata absent from `cards.sqlite`, unopened booster packs, and other-game interactions).
- **Combined `#386` Total:** 339 newly authored Un-set cards (122 Wave 1 + 217 Wave 2) + 59 already-compiled Un-set cards + 141 Commander-legal Un-set cards in ledger = **539 playable Un-set cards supported**.
- **Version & Verification:** Bumped `0.27.0` → `0.28.0`; `tests/un-silver-acorn-wave2.test.ts`, `npm run integrate`, `npm run cards:sweeps` (26/26 = 0), and full `npm run validate`.

### 2026-12-25 — Planechase Command-Zone Trigger Fixes, Token Art Fallback, & Tabletop UX Polish

- **Planechase Command-Zone Triggers, Upkeep Events, Phenomena SBAs, & Persistence (CR 901 / CR 311.5 / CR 704.6f):**
  - Tagged active and departing Planes/Phenomena with `sourceZone: 'plane'` in `server/card-rules/trigger-sources.mjs`, `server/card-rules/triggers.mjs`, and `server/rules-triggers/queue.mjs` so command-zone Plane abilities (`chaos-ensues`, phase triggers, spell/combat/death triggers, and `planeswalked-away` triggers) are no longer dropped by battlefield-only source filtering.
  - Emitted per-plane `upkeep-begins` events for active Planes in `server/combat-rules/step-begin-handlers.mjs` so all 30 `yourUpkeep` Planes (such as `The Wilds`) trigger for the current planar controller (active player).
  - Deferred `checkPhenomenonSba` (`server/engine/planechase.mjs`) while a newly encountered Phenomenon's trigger is pending queue or on the stack (CR 704.6f), and implemented multi-plane `spatialMerging` and interactive 5-plane `interplanarTunnel` modes in `server/engine/ops/planechase.mjs`.
  - Persisted `planarPlayerChoices`, `chaoticAetherActive`, and mid-turn `queuedExtraSteps` (`Temple of Atropos` / `Sphinx of the Second Sun` additional beginning phases) in `server/table/turn-state-persistence.mjs` and `server/engine/turn-step-scheduling.mjs`.
- **Predefined & Planar Token Art Resolution:**
  - Hydrated `tokens` on planar catalog cards in `server/card-catalog.mjs` (`findPlanarCards`) and added cached earliest-printing local-catalog token image lookup (`findDefaultTokenImage` + `table-context.mjs` hydration) so tokens like `Food`, `Treasure`, `Clue`, `Blood`, `Map`, `Powerstone`, and `Gold` always render with standard token artwork rather than `/card-back.webp`.
- **Table Announcements, Horizontal Card Rotation, Top-of-Library Preview, & Creature Ability Badges:**
  - Logged and broadcast (`table-notice` + History log) Scry and Surveil split outcomes, `Two Streams Facility` player choices and Chaos inversions, and turn-order reversals (`server/app/game-log.mjs`, `src/services/table-socket-sync.ts`).
  - Added `isLandscapeCardFace` 90° clockwise rotation in `CTRL` hover preview, Card Inspector, and `#planechase-dialog` for sideways-printed scans (`Plane`, `Phenomenon`, `Room`, non-Aftermath `Split`, and `Battle` front faces), plus `CTRL`-hover preview on `#planechase-banner` and visible top-of-library zones (`[data-library-zone]`).
  - Added per-player ongoing choice chips (`#planechase-choice-chips`) in `#planechase-banner` and a client-side **Ability badges: Added / All** toggle (`#toggle-all-ability-badges`) in the `Table` drawer.
- **Version & Verification:** Bumped `1.1.29` → `1.2.0`; updated effect migration snapshot; expanded `tests/planechase.test.ts` and `tests/card-preview.test.ts`; ran `npm run integrate`, `npm run cards:sweeps`, and `npm run validate`.

### 2026-12-26 — openProblems CR Parity, Face-Down Privacy, Madness Stack Triggers, & Name-a-Card UI (#23)

- **CR 702.35a Madness Exile Replacement & APNAP Stack Triggers:**
  - Added `exileCardForMadness` and `buildMadnessTriggeredAbility` (`server/engine/domains/casting-and-spells.mjs`), `resolveMadnessTrigger` (`server/engine/ops/domains/stack-counter-redirect-ops.mjs`), and `card-discarded` (`madnessExiled: true`) collection in `collectDelayedAndSpecialTriggers` (`server/rules-triggers/delayed.mjs`).
  - Unified all discard paths (`server/rules-state/rules-discard.mjs`, `discardHand` in `server/engine/ops/discard.mjs`, `server/engine/costs.mjs`, `Jump-start`/`Retrace` in `server/rules-casting/spell-push-and-payment.mjs`, activated discard costs in `server/rules-stack/activation-cost-commit.mjs` + `activation-execution.mjs`, `Cycling` in `server/rules-stack/cycling-madness.mjs`, keyword-activation discards in `server/rules-keyword-activations/`, `Circling Vultures` in `server/rules-casting/special-actions.mjs`, and cleanup-step discard in `server/engine/ops/marks/procedure-marks.mjs` + `choice-dispatch.mjs`) so discarding a card with Madness exiles it into public `exileCards` with an object-identity token (`madnessExileToken`) and queues its Madness triggered ability in APNAP order (allowable targets for `Stifle`/`Disallow`, CR 400.7 zone-exit fizzling, and CR 514.3a cleanup-step priority).
- **Face-Down Privacy, Ward {2}, Manifest/Cloak + Morph/Disguise, & Split Second:**
  - Prevented face-down Morph/Disguise casts from recording printed card names in `turnState.spellCastNamesBySeatThisTurn` (`server/rules-casting/spell-push-and-payment.mjs`), derived `name: ''` for face-down permanents (CR 708.2a, `server/rules-characteristics/layers-copy-type-color.mjs`), and masked face-down target labels as `'Face-down creature'` in `Lightning Storm` retargeting (`server/engine/ops/domains/stack-counter-redirect-ops.mjs`).
  - Enabled `Ward {2}` triggers on targeted face-down Disguise/Cloak permanents without leaking printed card names (`server/card-rules/trigger-sources.mjs`, `triggers.mjs`, `spell-keyword-triggers.mjs`), enabled turning Manifested/Cloaked cards with Morph face up via Morph cost (CR 701.34b) and separated `turnFaceUp` from printed `disguise` in `server/card-rules/summaries.mjs` and `server/rules-keyword-activations/` so Manifested/Cloaked creatures with Disguise offer both options, allowed Morph/Disguise/Turn-face-up/Foretell special actions in the UI context menu while Split Second is on the stack (CR 702.61b, `src/features/card-context-menu-visibility.ts`), and highlighted controlled untapped face-down creatures with `can-attack-outline` during `declareAttackers` (`src/ui/battlefield-renderer.ts`).
- **Card & Mechanic CR Fixes (`City in a Bottle`, `Arboria`, `Magar`, `Eureka`, `Hive Mind`, `Raging River`, `Pramikon`, `Shadow of the Second Sun`, `Approach`, `Lightning Storm`, `End Turn`, `Fist of Suns`, `Emerge`, `Mayhem`, `Monarch`, `Ascend`):**
  - Rewrote `City in a Bottle` (`server/card-scripts/authored/cards/c-03.mjs`, `server/card-rules/keywords.mjs`, `server/engine/object-filter-matchers.mjs`) as a CR 603.8 `state-check` ability excluding itself, tokens, face-down permanents, and `Mountain`, while respecting ability removal on its static cast/land-play lock.
  - Recorded nontoken permanent entry for `Arboria` on `putPermanentCardOntoBattlefield` / `putFaceDownCardOntoBattlefield` and persisted `actedDuringLastTurn` across JSON save/load (`server/engine/combat-restrictions.mjs`); refreshed continuous/replacement effects mid-resolution in `putPermanentCardOntoBattlefield` (`Eureka` + `Imposing Sovereign`); stamped `Magar of the Magic Strings` granted triggers with `permanent.battlefieldTimestamp` so `Dress Down` timestamp ordering applies (`server/engine/ops/meld-and-facedown.mjs`, `server/engine/object-characteristics.mjs`).
  - Prompted `Hive Mind` copy controllers for new targets during trigger resolution in APNAP order (CR 707.10c) and preserved `xValue` on spell copies (`server/engine/ops/domains/copies-trigger-and-exile-ops.mjs`, `server/rules-stack/rules-stack-copies.mjs`); stacked multiple `Raging River` triggers in the same turn (`server/engine/domains/combat-and-damage-shields.mjs`); blocked attacking Battles under `Pramikon, Sky Rampart` / `Mystic Barrier` (`server/engine/combat-restrictions.mjs`); preserved `combatOccurredThisTurn` across `Shadow of the Second Sun`'s postcombat extra untap step (`server/combat-rules/step-begin-handlers.mjs`); preserved `Symbol.for('mtg.gameCastHistory')` / `Symbol.for('mtg.gameFirstSpellId')` across turns (`Approach of the Second Sun`, `server/combat-rules/turn-lifecycle.mjs`); filtered `Lightning Storm` retargeting through `isLegalTarget`; cleared `attackers`/`blockers` on `endTurnRequested` (CR 721.1b); enabled `Fist of Suns` from non-hand zones without allowing double alternative costs (CR 118.9a, `server/rules-casting/legality.mjs`, `cost-increases-and-taxes.mjs`, `src/features/spell-cast-costs.ts`); enabled sacrificing face-down creatures for `Emerge` (0 generic reduction) in engine and UI (`server/rules-casting/cost-reductions.mjs`, `src/features/spell-cast-cost-controls.ts`); fixed `Sandman's Quicksand` to check `{ castFrom: 'mayhem' }` (`server/card-scripts/authored/cards/s-01.mjs`); preserved CR 724.4 Monarch deck-out heir, fixed `Ocelot Pride`'s `hasCityBlessing` check, and excluded phased-out permanents from instant/sorcery `Ascend` (CR 702.26b).
- **Name-a-Card Search Picker, Monarch/City's Blessing Badges, `The Stone Brain` CR 608.2d, & Homescreen Build Date:**
  - Added `src/features/decision-card-name-picker.ts` + CSS (`src/styles/dialogs.css`) wiring `chooseName` decisions to live `/api/cards/search?query=` lookup with `cardNameFilter` enforcement (`creature`, `artifact`, `nonBasicLand`, `nonbasicLandCard`, `nonartifactNonland`, `noncreatureNonland`) and card-image suggestion galleries (`server/view/visibility-rules.mjs`, gated by `cardPreviewByName: true` on `Alhammarret` so non-card `chooseOption` prompts never leak hidden zones), fixed missing `suggestions` / `nameKind` fields in `Memory Test`, `Null Chamber`, `Deification`, and `Callous Oppressor`, and deferred `The Stone Brain` card naming from activation to resolution (CR 608.2d).
  - Rendered visible `👑 Monarch` and `🏛 City's Blessing` chips on table seat headers (`src/ui/seat-zones-renderer.ts`, `src/styles/table-layout-and-panels.css`) and surfaced the frontend build date next to the version number on the homescreen (`vite.config.ts`, `src/version.ts`, `src/features/homescreen.ts`).
- **Version & Verification:** Bumped `1.2.0` → `1.2.5`; regenerated card definitions and batch doc regions via `npm run integrate`; added `tests/open-problems-rules.test.ts`, `tests/open-problems-batch2.test.ts`, and `tests/decision-renderers.test.ts` coverage; ran `npm run cards:sweeps` and `npm run validate`.

### 2026-12-28 — Multi-Tier AI Opponent: Easy, Medium & Lookahead Hard Difficulty Levels (#25–#31)

- **Wave 1 — Difficulty Plumbing, UI Selector, Calibrated Easy Policy, Card Semantics, Combat Solver & Zero-Cheat Simulator (`#26`, `#27`, `#28`, `#30`):**
  - **Difficulty Protocol, UI & Easy Policy (`#26`):** Added `AiDifficulty = 'easy' | 'medium' | 'hard'` and `aiDifficulty` seat serialization across `shared/types/`, `server/table-view.mjs`, `server/table/seat-persistence.mjs`, `server/table/undo-stack.mjs`, `server/table/replay-store.mjs`, `server/app/table-manager.mjs`, `#ai-seat-dialog` (`src/ui/shell-dialogs-template.ts`, `src/features/seat-and-ai-dialogs.ts`), and table/homescreen HUD badges (`src/ui/table-hud.ts`, `src/features/homescreen.ts`). Added `server/ai/easy-policy.mjs` (zero self-sabotage, Main 1 curve tap-out, 1v1 combat math, seeded softmax temperature) and `scripts/ai-benchmark.mjs` (`npm run ai:benchmark`) with per-seat policy & decision-latency instrumentation in `server/ai/headless-runner.mjs`.
  - **Compiled Card-Script Semantics & Expanded Candidate Actions (`#27`):** Added `server/ai/card-semantics.mjs` (WeakMap/LRU AST analyzer over compiled native card definitions), `server/ai/spell-candidates.mjs`, and `server/ai/ability-candidates.mjs` unlocking multi-target/modal variants, Kicker/optional costs, `{X}` breakpoints, MDFC/Adventure/Split/Room/Morph/Disguise casts, graveyard/exile casts, and non-mana/choice-mana activated & keyword abilities.
  - **Combinatorial Combat Solver (`#28`):** Added `server/ai/combat-solver.mjs` and `server/ai/combat-exchange-math.mjs` implementing CR 510 multi-blocker exchange simulation (`simulateMultiBlockExchange`), full evasion/protection blocker legality (`canCreatureBlockAttacker`), bounded branch-and-bound multi-blocker assignment (`planBlockAssignments`), multiplayer crack-back estimation (`estimateCrackBackRisk`), and joint attacker package planning (`planAttackPackage`).
  - **Zero-Cheat Determinizer & Synchronous Rules Simulator (`#30`):** Added `server/ai/determinizer.mjs`, `server/ai/simulator.mjs`, and `server/ai/simulator-actions.mjs` reconstructing engine-executable snapshots strictly from a seat's redacted Socket.IO view (replacing unseen opponent hand/library/face-down cards with inert placeholders) and stepping candidate actions, triggers, SBAs, and stack/combat transitions synchronously in-memory without mutating live state.
- **Wave 2 — Medium Tactical Heuristic Policy (`#29`):**
  - Added `server/ai/medium-policy.mjs` and `server/ai/medium-decisions.mjs` integrating card semantics, expanded candidate fan-out, activated mana-rock/dork auto-tap plans (`server/ai/mana-solver.mjs`, `server/ai/socket-bot-driver.mjs`), combinatorial combat, multi-spell turn curve sequencing, Main 1 vs Main 2 phase & board-wipe discipline, reactive mana holding & stack counterspell filtering, 2–4 player Commander archenemy threat scoring, and semantic `EffectDecision` refinement (tutors, modes, `surveil` flashback binning, Ward/Rhystic taxes).
- **Wave 3 — Hard Lookahead Policy & Worker Thread Isolation (`#31`):**
  - Added `server/ai/board-evaluator.mjs` (`evaluateBoardStateV2`), `server/ai/hard-policy.mjs` (bounded zero-cheat Depth-2/3 main-phase beam search + 1-ply stack-drain & combat counterfactual lookahead), and `server/ai/hard-worker.mjs` (pooled `node:worker_threads` worker offloading live Hard searches off the Node event loop via `selectBotActionAsync` in `server/ai/ai-seat-manager.mjs`).
  - Verified monotonic 3-tier round-robin strength via `npm run ai:benchmark -- --tiers hard,medium,easy --games 8 --max-turns 30` (24 balanced mirror-swapped games, `0` stalls/errors, `0%` draws): **Hard `68.8%`** (`p95 = 133 ms`) > **Medium `50.0%`** (`p95 = 3.4 ms`) > **Easy `31.3%`** (`p95 = 0.6 ms`).
- **Version & Verification:** Bumped `1.2.5` → `1.3.0`; added `tests/ai-difficulty-and-easy.test.ts`, `tests/ai-card-semantics-and-candidates.test.ts`, `tests/ai-combat-solver.test.ts`, `tests/ai-determinizer-and-simulator.test.ts`, `tests/ai-medium-policy.test.ts`, `tests/ai-hard-policy.test.ts`, and updated `e2e/ai-opponent.spec.ts`; ran `npm run docs:batches`, `npm run validate`, and Playwright E2E verification.

### 2026-12-28 — openProblems Rules, Unified Decision/Targeting Gallery, & Tabletop UX (v1.4.2)

- **Commander Combat Damage Tracking & CR 704.6c / CR 903.10a 21-Damage Loss SBA:**
  - Updated `resolveCombatDamage` (`server/combat-rules/combat-damage.mjs`) to record unprevented combat damage dealt to a player by any commander permanent (`isSeatCommanderCard`) in both `seat.commanderDamage[commanderOwnerSeatId]` (`commander` / `partner` slot) and `seat.commanderDamageByCardId[sourceCard.id]`, persisted and reset across deck imports, replays, subgames (`CR 730`), game restarts (`CR 727`), manual counter adjustments, boardstate exports, and AI determinization (`server/table/seat-persistence.mjs`, `server/table/seat-session.mjs`, `server/table/replay-store.mjs`, `server/table/boardstate-export.mjs`, `server/engine/subgames.mjs`, `server/engine/ops/domains/zones-exile-recovery-and-restart-ops.mjs`, `server/app/sockets/session-and-deck-handlers.mjs`, `server/app/sockets/manual-library-and-counter-handlers.mjs`, `server/app/table-context.mjs`, `server/ai/determinizer.mjs`, `server/ai/combat-exchange-math.mjs`).
  - Added CR 704.6c / CR 903.10a state-based action game loss (`reason: 'commander-damage'`) in `checkPlayerLossStateBasedActions` (`server/rules-state/sba-designations-and-counters.mjs`) when any player (human or AI) accumulates 21 or more combat damage from a single commander permanent.
- **Saga `pairedTargets` Any-Target Slot, Enters-Attached Equipment Controller Restriction, & Non-Land Animate Labels:**
  - Fixed `applyPairedTriggerTarget` and `dropPairedSlot` (`server/rules-triggers/targets.mjs`) when a two-target triggered ability declares both `secondTargetCardId` and `secondTargetSeatId` (`requireAnyDamageTarget: true`, e.g. `The Brothers' War` chapter III) so choosing either a player or a permanent preserves the instruction instead of replacing it with `noEffectProgram()`.
  - Added `withEntersAttachedTargetController` and `withNonlandAnimateLabel` in `normalizeMergedSurfaces` (`server/card-scripts/generated/surface-normalization.mjs`) and regenerated `server/card-scripts/generated/data/` so all 48 enters-attached Equipment cards (`Iron Man Armor`, `Embercleave`, `Celestial Armor`, etc.) enforce `requireController: true` on their target prompt and all 29 non-land animated artifacts (`Iron Man Armor`, Keyrunes, Dragon Monuments, Totems) no longer carry the misleading `"Animate this land"` label.
- **Client Target/Cost Legality, Crew CR 702.122a Power Validation, & Concise `{Cost}: Effect` Context Menu Abilities:**
  - Extended `matchesCostFilter`, `matchesTargetRequirements`, `describeCostPart`, `chooseLandAbilityTarget`, and `openKeywordAbilityTargetDialog` (`src/features/spell-cast-choices.ts`, `server/engine/cost-labels.mjs`, `src/features/ability-targets.ts`, `src/features/keyword-activation-controller.ts`, `src/features/action-declaration-pipeline.ts`, `server/table-view.mjs`) to enforce `anyTypes`, `allOf`, `typeLineHas`, `nonland`/`noncreature`, `where.controller` forwarding, CR 702.73a Changeling creature-only subtype matching, declared `require*` flags, `cantBeTargeted`, `cantBeEquipped`, `cantCrew`, and `isCommander`, preventing invalid permanents (such as Enchantments/Lands on `Goldfury Strider`) or opponent creatures from appearing in target/cost windows.
  - Updated `openCrewAbilityDialog` (`src/features/keyword-activation-controller.ts`, `src/ui/prompt-dialog.ts`, `server/engine/equip-and-crew-statics.mjs`, `server/table-view.mjs`) for **CR 702.122a / CR 702.171a** so Crew and Saddle use server-derived `derivedCrewPower` / `derivedSaddlePower` and `cantCrew` / `abilitiesRemoved` and allow selecting any number of untapped creatures with total power ≥ N (showing `(P/T)` and running power requirements instead of `"Choose exactly 1."`).
  - Upgraded `describeActivatedAbilityLabel` (`server/card-rules/summaries.mjs`, `server/view/land-ability-view.mjs`) and `getActivatedAbilityContextMenuLabel` (`src/features/ability-labels.ts`, `src/features/card-context-menu-visibility.ts`, `src/features/ability-activation-controller.ts`, `src/features/card-context-menu-actions.ts`) so every card's right-click context menu lists each activated ability directly as `{Cost}: Concise effect` (e.g. `Sensei's Divining Top`: `{1}: Reorder top 3 of library` and `{T}: Draw a card, put on top of library`; `Iron Man Armor`: `{2}: Become a */* Construct Hero creature with flying`) with per-ability tap and sorcery-speed gating.
- **Unified Decision/Targeting Dialog Shell, Card Gallery Everywhere, Hide Button, HUD Fixes, Token Stacking, `Space` Shortcut, & Browser UX:**
  - Added `src/ui/decision-dialog-chrome.ts` + CSS (`src/styles/unified-decision-dialog.css`) unifying `#rules-cast-dialog`, `#keyword-choice-dialog`, `promptDialog`, and `activationDialog` with visual `createTargetGalleryTile` card galleries across Spree / `targetGroupChoice` (`Explosive Derailment`), modal/paired/counted targets, Equip/Crew/Craft, activated ability targets & tap/sacrifice costs (`Ghirapur Aether Grid`, `Goldfury Strider`), and `effect-decision` triggered targets (`The Brothers' War`, `Iron Man Armor`), plus a **Hide** button and floating **Show Prompt** restore pill for mid-choice battlefield inspection.
  - Fixed `.table-hud-top` grid layout (`src/styles/hand-mana-and-hud.css`) so `.opponent-hand-fan` never overlaps `.turn-status-pill`, repositioned `.zone-change-sidebar` (`z-index: 36; top: 96px`, `src/styles/drawers-and-decks.css`) above and below `.player-switcher`, grouped identical tapped tokens into tapped stacks (`Token ×N`, `src/ui/battlefield-renderer.ts`), added `Space` to pass priority once when holding priority while blocking `Space` inside the **Judge** chat drawer or while any prompt dialog is open/hidden (`src/features/priority-and-turn-controls.ts`), and added `src/ui/browser-ux-guards.ts` + `user-select: none` (`src/styles/tokens-and-reset.css`) while preserving text selection and copy/paste in inputs, `#game-log-dialog`, and `#judge-drawer`.

### 2026-12-29 — Unified Targeting, Decision, and Search Dialogs (v1.5.0)

- Unified all gameplay prompts across the client and server view into three consistent dialog chrome groups (`TARGETING`, `DECISION`, and `SEARCH`) with universal **Hide** / **Show Prompt** toggle (`data-testid="dialog-hide-button"` / `data-testid="restore-hidden-dialog-button"`) and full `Ctrl`-hover `CardInspectData` details.
- **Unified Targeting (`TARGETING`)**: Enforced full cast-time and activation-time target legality shields on the client (`server/table-view.mjs` + `src/features/target-legality-client.ts`, covering multi-face Adventure/Omen/Split/MDFC/Bestow face projection, protection from colors/types/mana-value/`spellsAndCastThisTurn`, `Autumn Willow` per-seat shroud bypass, `hexproofFrom`, `cantBeTargetedBy`, player hexproof/shroud/protection, `Tomik` land shield, `Peace Talks`, and Impending non-creatures), separated pre-target spell/ability decisions (`DECISION` -> `TARGETING` with **Continue to targets** / **← Back to choices**), and rendered visual player tiles (Commander artwork with `Ctrl`-hover or seat-color emblem, player name, and `Player · <N> life`) alongside permanent, sanitized face-down, and stack-spell tiles showing artwork, card name, and controlling player.
- **Unified Decision (`DECISION`)**: Raised server label caps (`2000` chars) and updated CSS wrapping so long mode, voting/dilemma, and upkeep texts (e.g. `Black Market Connections`) are never truncated or abbreviated; added visual player/card previews with `Ctrl`-hover across `choosePlayer`, `distribute`, `orderObjects`, `look`, `castOffer`, `chooseName`, Ward payment, Cascade/Discover/Madness, and Land-entry choices.
- **Unified Search (`SEARCH`)**: Classified library/sideboard/top-X single-pick digs (`uiGroup: 'search'`, `#landcycling-dialog`, `Planar Atlas`, `Aladdin's Lamp`, and 2-card `chooseToHand`) into the unified Search window showing only legal targets with artwork + card name, auto-displaying a live search filter when >6 legal targets exist, and upgrading `#inspection-choice` (Scry/Surveil/Reorder) to a modal `<dialog>` with **Hide** / **Show Prompt** and `Ctrl`-hover.
- Added **Hide** / **Show Prompt** and full `Ctrl`-hover card previews to `#combat-choice-dialog`, `#combat-order-dialog`, `#camouflage-piles-dialog`, `#land-mana-choice-dialog`, and `#auto-tap-dialog`.

### 2027-01-02 — External Cross-Check Tier A Package A1: CR 614.12 ETB Layer Suppression & Simultaneous Entry (v1.5.10)

- **CR 614.12 Virtual Entering Characteristics & Land/Permanent ETB Suppression (`Blood Moon`, `Blood Sun`, `Harbinger of the Seas`, `Magus of the Moon`, `Alpine Moon`, `Dress Down`, `Humility`):**
  - Added `server/engine/entering-characteristics.mjs` (`buildEnteringBattlefieldContext`, `deriveEnteringCardCharacteristics`, `enteringPermanentLostEntryAbilities`) to evaluate entering permanents against pre-existing Layer 4/6 continuous effects, their own static abilities, and already-chosen `asEnters` fields while excluding co-entering permanents (`CR 614.4`, `CR 614.12`, `CR 614.12a`).
  - Updated `server/rules-mana/land-entry-rules.mjs`, `server/rules-mana/land-play.mjs`, `server/engine/land-entries.mjs`, and `server/view/land-ability-view.mjs` to suppress nonbasic land ETB tapped, shock life-payment, creature-type/color choice, copy-on-entry, and printed entry counters when pre-existing continuous effects remove the land's rules-text or non-mana abilities, and moved `applyLandCopyCharacteristics` ahead of `placePrintedEntryCounters` in `playBasicLand` (`Echoing Deeps` / `Vesuva` copying `Urza's Saga`).
  - Converted `Dark Depths`'s 0-ice-counter Marit Lage ability into a native **CR 603.8** `state-check` trigger (`server/card-rules/land-and-entry-triggers.mjs`), enforced mandatory land-entry sacrifices whenever enough eligible lands exist while excluding co-entering lands (`Lotus Vale`, `Lake of the Dead`, etc.), and registered `registerLandRulesDefinitionLookup` (`server/rules-characteristics/shared.mjs`, `server/rules-mana/land-mana-validation.mjs`) so stored land surfaces and cost-free `Urborg` options resolve uniformly (`Temple of the Dragon Queen`, `Silent Clearing`).
- **Layer 4/6 Subtype Preservation, Granted Land Abilities, & Self/Static ETB Evaluation (`Urza's Saga`, Theros Gods, `Metallic Mimic`, `Caged Sun`, `Modular`, `Volrath's Shapeshifter`, `Teferi's Time Twist`):**
  - Updated `setBasicLandSubtype` / `applyBasicLandSubtypes` (`server/engine/layer-helpers.mjs`, `server/rules-characteristics/layers-copy-type-color.mjs`) to strip all land subtypes (`ALL_LAND_TYPE_SET`, including `Urza's`, `Mine`, `Tower`, `Power-Plant`) under **CR 305.7**, while updating `replaceCardTypes` (`subtypeFamilyOf`, `server/engine/object-characteristics.mjs`) under **CR 205.1a** to retain existing subtypes of retained card types (`Imprisoned in the Moon` on `Urza's Mine`).
  - Preserved Layer-6 external mana and activated ability grants (`Chromatic Lantern`, `Resonating Lute`, `Riftstone Portal`, and `Urza's Saga` `sagaGrantedLandAbilities`) when `loss === 'rulesText'` (`server/rules-characteristics/land-mana.mjs`, `server/rules-stack/activation-eligibility.mjs`), checked `abilityLoss` on `Dune Chanter`, and suppressed Saga `precombatMain` lore counter placement (**CR 505.4 / 715.3c**) and Saga SBA sacrifice (**CR 704.5s / 715.4**) while chapter abilities are removed (`server/combat-rules/step-begin-handlers.mjs`, `server/rules-state/sba-permanents.mjs`).
  - Projected entering permanents' own static abilities and entry choices in `entersTappedByStatic`, `applyStaticEntryCounters`, `sourceChosenCreatureType`, `returnExiledCardToBattlefield`, and `getTopGraveyardCreatureForShapeshifter`, normalized `requiredSourceChosenColor` with `colorsInclude` (`Caged Sun`), and added `Modular` catalog-keyword fallback + `Dress Down`/`Humility` suppression across cast, non-cast, and token-copy entries.
- **Simultaneous ETB Isolation, Entry Control/Counter Seams, & Shield Creature Destruction (`Ever After`, `Living Death`, `Shilgengar`, `Arsenal Thresher`, Battles, `Riot`, `Gather Specimens`, `Jade Orb`, `Mindclaw Shaman`):**
  - Tagged split multi-target instructions with `simultaneousBatchId` and passed `enteringWithIds` through `counter-replacement-core.mjs`, `entry-counters.mjs`, `counter-helpers.mjs`, and `entry-choices.mjs` so co-entering permanents neither modify nor remove each other's entry counters and `Arsenal Thresher` sees co-entering hand artifacts (`Ghalta, Stampede Tyrant`).
  - Emitted `counter-added` on Planeswalker starting loyalty (`Bioessence Hydra`), seeded `defenseCounters` on entering Battles and Battle token copies (**CR 310.4b**), prevented illegal `Riot` counter choices under `Solemnity` (**CR 702.136a**), stacked multiple `Jade Orb of Dragonkind` mana-spend bonuses including Changeling Dragons (**CR 702.73a**), routed cast-creature entry choices after `Gather Specimens` (**CR 616.1b**), restricted `"cast from your hand"` / Rebound to `castOriginSeatId === controllerSeatId` (**CR 109.5 / 702.88a**), guarded attachment SBAs while `Mirrormade` awaits its copy choice, scoped `leftWithoutOwnAbilities` by `battlefieldExits` on one-shot blinks, and added `shield` counter replacement to effect-based creature destruction (**CR 122.1c**).

### 2027-01-02 — External Cross-Check Tier A Package A2: LKI, CR 400.7 Object Identity & CR 104.4b Mandatory Loops (v1.5.11)

- **CR 104.4b / CR 733.4 Mandatory-Loop Draw Detection & Non-Cast Graveyard-Aura Entry (`Worldgorger Dragon` + `Animate Dead`, `Lich's Mirror`):**
  - Added `server/engine/mandatory-loop-detector.mjs` (`resetMandatoryLoopTracker`, `notePendingChoiceForLoopDetector`, `checkMandatoryLoopAfterResolution`) and wired it into `resolveTopOfStack` (`server/rules-resolution/stack-resolution.mjs`) and voluntary action entry points (`castSpell`, `activateAbilityWithRequest`, `activateKeywordAbility`, `playBasicLand`) so unstoppable mandatory trigger loops (including growing-stack loops and single-outcome choices) end the game in a draw while resetting on voluntary actions or genuine stopping choices.
  - Fixed singular `sacRes?.event` propagation across all 6 `sacrificePermanentForRules` callers in `server/engine/ops/domains/` (`p65eAnimateDeadSacrifice`, etc.), added **CR 303.4f / 303.4g / 704.5m** non-cast graveyard-Aura entry choices and SBA cleanup (`attachments-and-mutations.mjs`, `entry-choices.mjs`, `lki-and-attachments.mjs`, `procedure-marks.mjs`, `sba-attachments-and-roles.mjs`, `rules-linked-exile.mjs`), and added **CR 104.4b** draw detection in `server/rules-state/sba.mjs` when an unowned `Lich's Mirror` repeatedly replaces a persistent game-loss SBA.
- **CR 400.7 Zone-Change Object Identity, Linked-Exile Scoping, & Multi-Pass SBA Ordering:**
  - Added `server/engine/zone-generation.mjs` (non-enumerable global monotonic `__gyGen` / `__exileGen` stamps and `stripZoneChangeCounters`) and wired it across graveyard/exile zone transitions, `condition.cardIn`, `sameGraveyardObject`, `graveyardCardExiledWithSource` (`Currency Converter`), `Academy Rector`, `returnExiledToBattlefield`, `delayed.mjs` (`Flickerwisp`), `clearExileState`, and `Athreos, Shroud-Veiled`.
  - Enforced **CR 400.7** `battlefieldExits` / `liveSourceEntry` identity checks on `Crew`, `Saddle`, `Station`, `Venerated Loxodon` (`convokeTappedSnapshots` preserved through `putObjectOnStack`), `Gruul Ragebeast` (`eventCardExits` in `fight`), `Trusty Boomerang` (`grantedByEquipmentExits`), `Novel Nunchaku` (`firstAttachedBySource`), `Dread Slaver` (`returnCreatureFromGraveyard` entry guard), `Detention Sphere` (`isExiledWithObject` in `returnLinkedExileCards`), and `recordMilledCards` (`cards-left-graveyard` eviction).
  - Scoped look-back triggers across multi-pass state-based actions via non-enumerable `sbaPass` and deferred newly-detached Aura SBAs to the subsequent SBA pass under **CR 704.3 / 603.10a** (`Femeref Enchantress`, `Savior of the Sleeping`).
- **LKI, Counter-Placement, Entry Ordering, Targeting & Cost-Reduction Seams:**
  - Preserved LKI `grantedModularInstances` on death (`Blaster, Combat DJ`), emitted `permanent-became-tapped` on untapped regeneration shield consumption (**CR 701.19a / 603.2e**), propagated `earthbendReturn` and `diesExileAndGainLife` (`Serra Paragon`) on effect/SBA destruction, routed `Warp` end-step exile through `exilePermanentForRules`, and fixed `Ojer Axonil, Deepest Might` (`"source": true`), `Body Count` (`entry.typeLine`), `Laquatus's Champion` (stack target lookup), `Captain Kathryn Janeway` (exploring creature's current/LKI controller, **CR 701.44a/c**), and `Dack Fayden, Helping Hand` (entering controller ETB attribution).
  - Routed `Indominus Rex, Alpha` and `The Ozolith` counters through `replacedCounterAmount`, excluded exiled suspended cards from `matchesCounterPutting` (`All Will Be One`), prioritized `enteredTypeLine` / `preTransformTypeLine` (`Path of the Schemer`, `The Argent Etchings` + `Essence of Orthodoxy`), ordered simultaneous mass-return entry choices in APNAP order (**CR 101.4**, `Living Death`), excluded co-entering permanents from non-cast `Devour` (**CR 614.13a**), guarded `Mechtitan Core` (`"except this card"`) and `Tawnos's Coffin` (multi-creature return), linked `Kylox's Voltstrider` Collect Evidence cards, and added `ownerSeatId` on stack-resolved `permanent-entered` (`Brainstealer Dragon`).
  - Distinguished `'activatedAbility'` vs `'triggeredAbility'` in `inferTargetingSourceKind` (`Peace Talks`), restricted permanent-type ability cost reductions to the battlefield (**CR 109.2**) and ordered `minimumTotalMana > 0` reductions ahead of unrestricted reductions (**CR 601.2f**, `Heartstone` + `Tezzeret`), matched `'Hexproof from [quality]'` for `'Hexproof'` (**CR 702.11e**), attributed `Tangle Wire` self-chosen taps to the chooser, tracked in-resolution life gain synchronously (`Essence Pulse`) without artificial `999`/`100,000` clamps, fixed `Simic Guildmage`, `The Beamtown Bullies`, `Lucy MacLean`, `Hullbreaker Horror` (**CR 603.3c**), `The Five Doctors`, `Squandered Resources`, and `Opposition Agent` + `Vampiric Tutor`.

<!-- batches:end -->
