# The Mill — Glossary

A Magic: The Gathering table whose rules engine plays cards automatically, and the work of bringing Commander-legal cards to full
rules support. Comprehensive Rules terms keep their usual meaning; only terms the project uses in its own way are listed here.

## Rules engine

**Effect program**:
An ordered list of steps that says what an ability does; each step is a primitive or a control step.

**Step**:
One entry of an effect program. Turn steps keep their Comprehensive Rules meaning.
_Avoid_: step for a work stage or a range of names (see **Thousand check**)

**Primitive**:
One elementary game action an effect program can perform, such as dealing damage or moving an object.
_Avoid_: op, instruction (for new code)

**Control step**:
A step that shapes the flow of a program rather than changing the game: may, if, choose a mode, for each, repeat, pay optionally.

**Filter**:
A structured description of which objects or players qualify, never a text pattern.

**Quantity**:
A structured description of an amount, fixed or counted from the game.

**Decision**:
A prompt to a player, of one of a small set of generic **Decision kinds** (yes/no, choose objects, choose a number, …).
_Avoid_: pending choice, choice kind (the legacy names)

**Watcher**:
Game history derived from events (such as "a creature died this turn") that cards can ask about.
_Avoid_: turn-state field

**Duration**:
How long an effect lasts, such as until end of turn or for as long as its source stays.

**Ability kind**:
One of spell, activated, triggered, static, replacement or keyword ability.

**Legacy**:
The instruction-based rules path from before the effect engine, kept until each part is migrated.

**Lowering**:
Translating a legacy instruction into an effect program that does the same thing.
_Avoid_: compiling (for this)

**Differential test**:
A test that plays the same situation on the legacy path and on the effect engine and requires the same outcome.

**Freeze**:
The rule that no new legacy instruction types, pending-choice kinds, card-specific turn-state fields or card-name branches are added.

## Card data

**Card definition**:
The stored rules data of one card: its faces and their abilities as effect programs.
_Avoid_: card script, rule definition

**Oracle profile**:
The identity of one wording of a card, taken from its normalized Oracle and face text.

**Authored script**:
A hand-written file that produces or overrides the card definition of one card or one family.
_Avoid_: card script

**Compiled**:
Produced by the Oracle compiler from card text.
_Avoid_: compiled for a lowered legacy instruction

**Generated data**:
The stored card definitions every game loads (`server/card-scripts/generated/data/`): merged from the clean native `server/card-scripts/base/` snapshot, deterministic `server/card-scripts/oracle-compiler/`, and hand-authored scripts in `server/card-scripts/authored/` (precedence `authored > active base > oracle-compiler`).

**Integrate**:
Regenerating every derived file (`authored/cards/index.mjs`, `server/card-scripts/generated/data/`, and batch doc regions) via `npm run integrate`.

## Coverage

**Ledger**:
The record of every eligible name with its coverage status and its evidence.

**Eligible name**:
A Commander-legal display name; the universe the coverage goal counts against.

**Full**:
The ledger status of a name whose every face, cost, ability and effect is supported and backed by focused tests.
_Avoid_: fully supported, fully implemented, done

**Partial**, **Unsupported**, **Unassessed**, **Intentionally excluded**:
The other ledger statuses; unassessed means no decision has been recorded, not known to be unsupported.

**Supported behavior**:
A rules behavior covered by tests and listed in the supported-rules record. It describes behavior, never a card.

**Open name**:
An eligible name that is neither full nor intentionally excluded.
_Avoid_: open for text the engine cannot handle (call that missing)

**Missing**:
A line of Oracle text the engine cannot yet perform.

**Promotion**:
Moving a name to full.

**Excluded mechanic**:
A mechanic the project does not support (Draft-specific cards, Conspiracy, Archenemy/Schemes, Vanguard, Ante, Dexterity, Alchemy-only mechanics, Playtest/`UNK`/`OUNK` cards, and physically/print-metadata non-feasible Un-cards). Stickers, Tickets, Attractions, Contraptions, Host/Augment, Subgames, opt-in Planechase (161 official Planes & Phenomena), pregame actions, sideboard-backed "outside the game" (Wish/Learn) cards, and digitally feasible Silver-bordered/Acorn cards are supported.

**Cohort**:
A routing group of the ledger: each eligible name belongs to exactly one, by card type or face count.
_Avoid_: cohort for a test file grouped by mechanic (call that a mechanic test)

**Family**:
A set of cards whose wordings share one implementation: one authored-script file or one compiler rule.
_Avoid_: family for groupings of open names (cluster) or for the lead's work (lead category)

**Cluster**:
A group of open names that share a wording, before it is known which piece they need.

**Piece**:
A missing engine capability together with the open names it would unlock; **additive** if it extends the engine without
reshaping it, **structural** if it does.
_Avoid_: blocker (for this)

**Structural name**:
An open name whose recorded piece is structural.
_Avoid_: tail

**Unplaced name**:
An open name whose newest record names no piece.
_Avoid_: the gap (that is a count of names still unaccounted for, not a set of names)

**Lead category**:
A block of open names reserved for the lead rather than packages, such as two-faced cards, loyalty abilities, face-down cards and
tokens with rules text.

**Milestone**:
A full count at which the expansion branch is merged into `main`, after the owner's go.

**Thousand check**:
The checks run at every thousand full names; its range is the names promoted since the previous one.
_Avoid_: step

## Work

**Phase**:
One stage of the effect-engine design (0 to 6); Phase 5 is card expansion, and Phase 6 is complete feasible card coverage.
_Avoid_: stage, track (archived)

**Round**:
One dealt set of packages, run, merged and reviewed together; numbered.
_Avoid_: wave

**Package**:
A dealt list of open names for one routine, delivered as one or more batches.

**Package kind**:
The letter that says how a package was dealt (S, O, T, V, U, P, A, B); a line package is one package kind.

**Piece package**:
A package of kind B that builds one structural piece and writes the open names it unlocks.

**Batch**:
The smallest committed unit of work, with its own batch code and batch record.

**Batch record**:
The file that logs one batch, its supported behavior and its manual game tests.

**Written**, **Noted**, **Left**, **Unread**:
What happens to a name in a package: made full; kept with an additive piece to build later in the package; given up with a
reason; after the stop point and dealt again.
_Avoid_: no piece (for written), leave

**Yield**:
The share of a package's names that became full.

**Owner**:
The person who decides milestones, merges into `main`, and anything outside the plan.

**Analysis session**:
The long-lived session that checks each round and deals the next.

**Lead**:
The session that runs one round: launches its routines, merges them, reviews and closes.
_Avoid_: round session

**Routine**:
One cloud run of one package.
_Avoid_: routine agent, cloud agent

**Review**:
Reading newly full cards clause by clause against their definitions and tests: the **first review** at the round's merge, the
**second review** a round later; its batch record is RV followed by the round number.

**Packet**:
The slice of names one reviewer reads.

**Reviewer**, **Fixer**:
The two roles in a review: reviewers find defects; one fixer fixes the confirmed ones.

**Sweep**:
A scripted check over every full card for one concern, such as costs, ward or tokens.
