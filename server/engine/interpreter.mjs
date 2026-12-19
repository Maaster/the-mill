// Effect-program interpreter.
//
// A program is a list of steps. A step is a primitive operation
// (`{ op: 'gainLife', ... }`) or a control step (`{ do: 'if', ... }`).
// Execution state lives in a JSON-serializable continuation so a program can
// stop for a player decision, be saved with the game, and resume later.

import { holdDiesReplacements } from './zone-replacements.mjs'
import { cardHasRule } from '../card-rules.mjs'
import { countRuleStaticOnController } from './domains/layers-and-text.mjs'
import { dyingCreatureReplacementInfo } from '../rules-state.mjs'
import { DECISION_STEP_HANDLERS } from './decision-steps.mjs'
import { EVENT_PATTERN, createDelayedTrigger, createReflexiveTrigger } from './delayed.mjs'
import { ANSWER, CARD_OPTION, CAST_OFFER_OPTION, DECISION, PAYABLE_MANA_COST, chooseObjectOptions, noteLibrarySearched } from './decisions.mjs'
import { OBJECT_FILTER } from './filters.mjs'
import { currentManaValue } from './object-characteristics.mjs'
import { deriveCardCharacteristics, findBattlefieldCard, hasLostAllAbilities } from '../rules-characteristics.mjs'
import { getExtraVillainousChoiceCount } from './domains/combat-statics.mjs'
import { getPermanentCounterTypes } from '../rules-state/rules-counters.mjs'
import { OPERATION_REGISTRY } from './ops/index.mjs'
import { noteCounterPutter } from './turn-history.mjs'

import { notePublicReveals, entryBatchStart, inEntryBatch } from './damage-history.mjs'
import { CONDITION, QUANTITY, evaluateCondition, evaluateQuantity } from './quantities.mjs'
import {
  BINDING_NAME,
  OBJECT_SET,
  PLAYER_REF,
  PLAYER_SET,
  resolveObjects,
  resolvePlayer,
  resolvePlayers,
  setInTurnOrder,
} from './refs.mjs'
import {
  arrayOf,
  boolean,
  integer,
  json,
  lazy,
  literal,
  object,
  optional,
  string,
  union,
} from './schema.mjs'
import { applyLandEntries } from './land-entries.mjs'
import { noteEnteredTogether } from './entry-counters.mjs'
const MAX_PROGRAM_STEPS = 64
const MAX_FRAMES = 32
const MAX_EXECUTED_STEPS = 10000

export const PROGRAM = lazy(() => arrayOf(STEP, { min: 0, max: MAX_PROGRAM_STEPS }))

const PROMPT = string({ maxLength: 300 })
const LABEL = string({ maxLength: 120 })
const ERROR = string({ maxLength: 200 })
const VALUE_OPTION = object({ value: string({ maxLength: 80 }), label: string({ maxLength: 300 }) })
// RV45: `cardsFrom`: the (public) cards of a binding are named in the label ("The first pile: Grizzly Bears, Forest").
// RV46R: `countFrom`: only how many cards a binding holds, for a face-down pile ("The face-down pile: 2 cards").
const LISTED_VALUE_OPTION = object({ value: string({ maxLength: 80 }), label: string({ maxLength: 300 }), cardsFrom: optional(BINDING_NAME),
  countFrom: optional(BINDING_NAME) })

// Cards in a player's zones (matching `where`), fixed when the step runs.
const CARD_ZONES = arrayOf(object({
  zone: literal('hand', 'graveyard', 'exile', 'library', 'battlefield', 'command', 'sideboard'),
  // For the library or a graveyard: the top `top` cards (a number or a
  // quantity; none when it is below 1), top card first.
  top: optional(union(integer({ min: 1, max: 500 }), QUANTITY)),
  where: optional(OBJECT_FILTER),
  label: optional(LABEL),
  // Shown after the card name ("(library)").
  labelSuffix: optional(LABEL),
}), { min: 1, max: 3 })

const CONTROL_SCHEMAS = {
  if: object({ do: literal('if'), condition: CONDITION, then: PROGRAM, else: optional(PROGRAM) }),
  may: object({
    do: literal('may'),
    chooser: PLAYER_REF,
    // `{player}` in the prompt names the player bound to `promptPlayer`.
    prompt: PROMPT,
    promptPlayer: optional(BINDING_NAME),
    // A number shown in the prompt and labels: `{n}` is replaced by it.
    number: optional(QUANTITY),
    // LR1: a second number, shown as `{m}` ("you rolled {n} and {m}").
    otherNumber: optional(QUANTITY),
    yesLabel: optional(LABEL),
    noLabel: optional(LABEL),
    // TV6: "Do this only once each turn": offered only while the source
    // permanent hasn't done it this turn (resolvedLimitTurnNumber). `true`
    // uses the turn up when the choice is yes; 'check' only checks, and a
    // `useTurnLimit` step in the branch uses it up once the thing is done.
    oncePerTurn: optional(literal(true, 'check')),
    then: PROGRAM,
    else: optional(PROGRAM),
  }),
  // Loop over players, or over permanents. The set is fixed when the loop
  // starts; permanents that leave are skipped when their turn comes.
  forEach: union(
    object({ do: literal('forEach'), players: PLAYER_SET, bind: BINDING_NAME, body: PROGRAM }),
    object({ do: literal('forEach'), objects: OBJECT_SET, bind: BINDING_NAME, body: PROGRAM }),
    // Loop over the entries of a binding (for example a distribution).
    object({ do: literal('forEach'), entries: BINDING_NAME, bind: BINDING_NAME, body: PROGRAM }),
    // B26: loop over the spells and abilities on the stack (top first) controlled by these players, other than the resolving
    // object ("for each spell and ability your opponents control"); each is bound as { cardId: <stack object id>, seatId: <its controller> }.
    object({ do: literal('forEach'), stackObjects: object({ controller: literal('you', 'opponents', 'all') }), bind: BINDING_NAME, body: PROGRAM }),
    // Loop over card ids, usually { slot: 'targetCardIds' }; each entry is
    // bound as { cardId }. Repeated ids count once; `limit` caps the count.
    object({ do: literal('forEach'), cardIds: arrayOf(string({ maxLength: 64 }), { max: 100 }),
      limit: optional(integer({ min: 1, max: 100 })), bind: BINDING_NAME, body: PROGRAM }),
    // Repeat the body this many times (at most 100); each pass binds { value: n }.
    object({ do: literal('forEach'), times: QUANTITY, bind: BINDING_NAME, body: PROGRAM }),
    // V14: each distinct kind of counter on these permanents, binding { value: counterType }.
    object({ do: literal('forEach'), counterKinds: OBJECT_SET, bind: BINDING_NAME, body: PROGRAM }),
  ),
  // O22: "repeat this process": the body runs once, then again while the condition holds (read after each pass,
  // with the bindings the body made); at most `max` passes (default and cap 100).
  repeat: object({ do: literal('repeat'), body: PROGRAM, while: CONDITION, max: optional(integer({ min: 1, max: 100 })) }),
  // Choose objects on the battlefield (an object filter) or cards in a
  // player's zones ({ cards }); binds [{ cardId, seatId }].
  chooseObjects: object({
    do: literal('chooseObjects'),
    chooser: PLAYER_REF,
    prompt: PROMPT,
    // Without `player`, the cards come from every player's zones.
    // Or a fixed list of objects (`listed`), checked by the steps that use it.
    from: union(object({ cards: object({ player: optional(PLAYER_REF), zones: CARD_ZONES }) }),
      // CD1: bound cards still in `in` (default: the library).
      object({ binding: BINDING_NAME, in: optional(literal('library', 'exile', 'graveyard', 'hand', 'sideboard', 'any')) }),
      object({ listed: arrayOf(CARD_OPTION, { min: 1, max: 300 }) }), OBJECT_FILTER),
    // Choose between `min` and `max` objects, or exactly `count` (a
    // quantity, evaluated when the step runs); fewer when fewer are available.
    min: optional(integer({ min: 0, max: 100 })),
    max: optional(integer({ min: 1, max: 100 })),
    count: optional(QUANTITY),
    // Up to this many (a quantity): `max` evaluated when the step runs.
    upTo: optional(QUANTITY),
    // {n} in the prompt shows this number.
    number: optional(QUANTITY),
    // Bind every option without asking ("each card exiled with ...").
    all: optional(literal(true)),
    // CO5: choose at random ("choose a creature at random"): the number to
    // choose (count, or max) is picked among the options without asking.
    random: optional(literal(true)),
    // Add the chosen objects to the binding instead of replacing it (choices
    // made in a loop, gathered for a later step).
    append: optional(boolean()),
    // At most one object per player, or all from one player.
    distinctSeats: optional(boolean()),
    sameSeat: optional(boolean()),
    // O23B: the chosen objects' total power is at most this (a quantity, read when the step runs).
    maxTotalPower: optional(QUANTITY),
    // P6.4B: the chosen objects' total mana value is at most this (a quantity, read when the step runs).
    maxTotalManaValue: optional(QUANTITY),
    // RV44: the listed options' mana values (`manaValue`) add up to at most this (a trigger's counted targets).
    listedMaxTotalManaValue: optional(integer({ min: 0, max: 999 })),
    // P6.5B: Seasons Past — chosen objects must have different mana values.
    differentManaValues: optional(boolean()),
    bind: BINDING_NAME,
  }),
  chooseMode: object({
    do: literal('chooseMode'),
    chooser: PLAYER_REF,
    prompt: PROMPT,
    min: integer({ min: 1, max: 20 }),
    max: integer({ min: 1, max: 20 }),
    modes: arrayOf(object({ label: string({ maxLength: 300 }), program: PROGRAM }), { min: 1, max: 20 }),
  }),
  // Choose a player from a set; binds { seatId } (or null when declined).
  choosePlayer: object({
    do: literal('choosePlayer'),
    chooser: PLAYER_REF,
    prompt: PROMPT,
    from: PLAYER_SET,
    optional: optional(boolean()),
    // O22: "chosen at random": a player of the set is picked without asking.
    random: optional(literal(true)),
    bind: BINDING_NAME,
  }),
  // Choose a target permanent (or graveyard card) for the resolving ability.
  // `target` is a target template checked with the rules' target legality
  // (hexproof, shroud, protection, and the template's requirements). The
  // chosen card is recorded in the stack object's targets and bound as
  // { cardId, seatId }; with no legal target, binds null.
  chooseTarget: object({
    do: literal('chooseTarget'),
    chooser: PLAYER_REF,
    prompt: PROMPT,
    target: json({ maxLength: 2000 }),
    // Add the target to the stack object's targets instead of replacing them.
    addTarget: optional(boolean()),
    bind: BINDING_NAME,
  }),
  // Let a player cast one of these spells now (an effect's "you may cast"),
  // through the cast action with source zone `sourceZone`; the effect
  // continues after the cast. Binds the cast cards ({ cardId, seatId }
  // entries). With `repeat`, the remaining cards are offered again until the
  // player declines.
  offerCast: object({
    do: literal('offerCast'),
    chooser: PLAYER_REF,
    prompt: PROMPT,
    // The listed cards, or the exiled cards bound to `cardsFrom` with the
    // `cast` flags of an option (free, manaCost, ...). `cast.copy` offers a
    // copy of each bound card instead (a nonpermanent spell).
    options: optional(arrayOf(CAST_OFFER_OPTION, { min: 1, max: 30 })),
    cardsFrom: optional(BINDING_NAME),
    cast: optional(json({ maxLength: 400 })),
    repeat: optional(boolean()),
    maxCount: optional(integer({ min: 1, max: 30 })),
    // The player must cast the spell if able: a spell without targets can't
    // be declined.
    mustCast: optional(boolean()),
    // The cast spells' total mana value may not exceed this.
    maxTotalManaValue: optional(QUANTITY),
    // `{n}` in the prompt shows this quantity.
    number: optional(QUANTITY),
    bind: BINDING_NAME,
  }),
  // Venture into the dungeon (rule 701.46): move to the next room of your
  // current dungeon, choosing the room when there are several, or start a
  // dungeon you choose. `undercity`: venture into Undercity (it is created
  // first when you have none). `dungeonCardId` / `roomIndex` continue a
  // venture whose dungeon is already chosen.
  venture: object({
    do: literal('venture'),
    undercity: optional(literal(true)),
    dungeonCardId: optional(string({ maxLength: 80 })),
    roomIndex: optional(integer({ min: 0, max: 20 })),
  }),
  // Choose a color or one of the listed values; binds { value }.
  chooseOption: object({
    do: literal('chooseOption'),
    chooser: PLAYER_REF,
    prompt: PROMPT,
    // A number shown in the prompt and labels: `{n}` is replaced by it.
    number: optional(QUANTITY),
    from: union(
      literal('color'),
      object({ values: arrayOf(LISTED_VALUE_OPTION, { min: 1, max: 300 }) }),
      // The values, less those already recorded on the source (Kimoyo Beads' chosen modes).
      object({ values: arrayOf(VALUE_OPTION, { min: 1, max: 300 }), excludeRecordedOnSource: literal('kimoyoBeadsChosenModes') }),
      // Only the values (mode ids) not chosen for the source this turn.
      object({ values: arrayOf(VALUE_OPTION, { min: 1, max: 300 }), excludeModesChosenThisTurn: literal(true) }),
      // The player's cards in these zones (matching `where`), fixed when the
      // step runs; the value is the card id. No cards: binds null. Without
      // `player`, every player's cards.
      object({ cards: object({
        player: optional(PLAYER_REF),
        zones: CARD_ZONES,
        // Also offer a Decline option (binds null) when there are cards.
        decline: optional(LABEL),
        // Fixed options offered before the cards, when there are cards.
        first: optional(arrayOf(VALUE_OPTION, { min: 1, max: 4 })),
      }) }),
      // The kinds of counters on the (first) object; the value is the kind.
      object({ counterTypesOn: OBJECT_SET, decline: optional(LABEL) }),
      // The doors of the (first) Room: value is the door index, labelled Lock/Unlock.
      object({ roomDoorsOf: OBJECT_SET }),
      // The players, planeswalkers and battles the (first) attacking creature
      // could attack instead (value 'seat:N' or a card id), and Decline.
      object({ attackRedirectsFor: OBJECT_SET, playersOnly: optional(literal(true)) }),
      // The damage sources all players can see: permanents, other spells and
      // abilities on the stack, and face-up cards in graveyards and exile.
      object({ damageSources: literal(true) }),
      // CH1: only the damage sources matching `where` ("a black source of
      // your choice"), checked as the choice is made (609.7a).
      object({ damageSources: literal(true), where: OBJECT_FILTER }),
      // Decline, then each number from 1 to `max` (at most 100), labelled
      // with `label` ({n} is the number); binds { value: n } or null.
      object({ numbers: object({ max: QUANTITY, label: LABEL, decline: LABEL }) }),
      // The player's cards in these zones, offered alone or in pairs whose
      // total mana value is at most `totalManaValueAtMost` (value 'a,b'),
      // then `none` (value 'none').
      object({ cardPairs: object({
        player: PLAYER_REF,
        zones: CARD_ZONES,
        totalManaValueAtMost: QUANTITY,
        label: LABEL,
        none: LABEL,
      }) }),
    ),
    // Ask even when there is only one option (a target the player names).
    alwaysAsk: optional(boolean()),
    bind: BINDING_NAME,
  }),
  // Name a creature type or a card; binds { value }.
  // Each player votes for one of the choices, starting with you and going
  // in seat order; binds { votes: [{ seatId, choice }] }.
  vote: object({
    do: literal('vote'),
    prompt: PROMPT,
    choices: arrayOf(VALUE_OPTION, { min: 2, max: 10 }),
    bind: BINDING_NAME,
  }),
  // Look at cards in a player's zones (a hand, the top of a library); the
  // chooser sees them and confirms. Nothing is bound.
  look: object({
    do: literal('look'),
    chooser: PLAYER_REF,
    prompt: PROMPT,
    cards: object({ player: optional(PLAYER_REF), zones: CARD_ZONES }),
  }),
  chooseName: object({
    do: literal('chooseName'),
    chooser: PLAYER_REF,
    prompt: PROMPT,
    nameKind: literal('creatureType', 'planeswalkerType', 'cardName', 'landName'),
    excludeLandNames: optional(boolean()),
    cardNameFilter: optional(literal('creature', 'artifact', 'noncreatureNonland', 'nonBasicLand', 'nonartifactNonland', 'nonbasicLandCard')),
    // U1: creature types the chooser may not name ("a creature type other than Wall").
    excludeCreatureTypes: optional(arrayOf(string({ maxLength: 40 }), { max: 10 })),
    // A11R: nor the values noted on the ability's source ("a creature type that hasn't been noted for this Saga").
    excludeNotedOnSource: optional(literal(true)),
    suggestions: optional(arrayOf(string({ maxLength: 120 }), { max: 200 })),
    // Also suggest the names of the cards in this player's hand (looking at it).
    suggestionsFromHandOf: optional(PLAYER_REF),
    // BF2: add { value, seatId } (the chooser's) to a list instead: one name per player.
    append: optional(literal(true)),
    bind: BINDING_NAME,
  }),
  // Choose a number in a range; binds { value }.
  chooseNumber: object({
    do: literal('chooseNumber'),
    chooser: PLAYER_REF,
    prompt: PROMPT,
    min: QUANTITY,
    max: QUANTITY,
    bind: BINDING_NAME,
  }),
  // Put the cards of a binding in an order; rebinds them in that order.
  orderObjects: object({
    do: literal('orderObjects'),
    chooser: PLAYER_REF,
    prompt: PROMPT,
    objects: BINDING_NAME,
    bind: BINDING_NAME,
  }),
  // Divide an amount among the entries of a binding (cards or players);
  // binds the entries with an `amount` each.
  distribute: object({
    do: literal('distribute'),
    chooser: PLAYER_REF,
    prompt: PROMPT,
    amount: QUANTITY,
    among: BINDING_NAME,
    minEach: optional(integer({ min: 0, max: 99 })),
    // RV45: "distribute up to N": the shares may add up to less.
    upTo: optional(boolean()),
    bind: BINDING_NAME,
  }),
  // "You may pay {cost}. If you do, ..."
  payCost: object({
    do: literal('payCost'),
    payer: PLAYER_REF,
    prompt: PROMPT,
    // B16: `mana`, or `manaCostOf` ("unless you pay its mana cost": the object's printed mana cost; upkeep-costs.mjs).
    mana: optional(PAYABLE_MANA_COST),
    manaCostOf: optional(OBJECT_SET),
    reduceGeneric: optional(integer({ min: 1, max: 20 })),
    // The cost is paid this many times (Cumulative upkeep: once per age
    // counter); evaluated when the choice opens and when it is answered.
    times: optional(QUANTITY),
    // P6.4B: allows mana restricted to cumulative upkeep costs (Adarkar Unicorn).
    cumulativeUpkeep: optional(literal(true)),
    payLabel: optional(LABEL),
    declineLabel: optional(LABEL),
    then: PROGRAM,
    else: optional(PROGRAM),
  }),
  // Create a delayed triggered ability with the current bindings.
  delayedTrigger: object({
    do: literal('delayedTrigger'),
    when: EVENT_PATTERN,
    label: string({ maxLength: 200 }),
    // A target chosen when the trigger is put on the stack: the stack's
    // target kind and the declared target ({ cardId: 'targetCard', ... });
    // the program reads it through the targetCardId slot.
    targetKind: optional(literal('graveyardCard', 'graveyardCreature', 'creature', 'permanent', 'player', 'anyDamageTarget', 'pairedTargets')),
    targets: optional(json({ maxLength: 2000 })),
    // "Whenever ... this turn": the trigger fires on every match until the
    // turn ends, instead of once.
    // 'always': "at the beginning of each of your upkeeps for the rest of the
    // game", while `while` holds.
    repeat: optional(literal('thisTurn', 'always')),
    // The trigger stays only while this condition holds (checked when an
    // event matches); it is removed once the condition fails.
    while: optional(CONDITION),
    // "When ... this turn": a trigger that has not fired by the end of the
    // turn is removed. 'yourNextTurn': "until your next turn", with `repeat: 'always'`.
    expires: optional(literal('endOfTurn', 'yourNextTurn', 'endOfYourNextTurn', 'endOfCombat')),
    // Bindings filled from the matching event ({ name: 'eventCard' |
    // 'eventAttackTarget' | ... }).
    eventBindings: optional(json({ maxLength: 400 })),
    // Keep the source card's tokens, for a program that creates them.
    keepTokens: optional(literal(true)),
    // P1: another player gets the delayed trigger / emblem ("target opponent gets an emblem with ...").
    controller: optional(PLAYER_REF),
    program: PROGRAM,
  }),
  // "When you do, ..." (603.12): a reflexive triggered ability, put on the
  // stack at the next trigger check with the current bindings; its target
  // (as for delayedTrigger) is chosen then.
  reflexiveTrigger: object({
    do: literal('reflexiveTrigger'),
    label: string({ maxLength: 200 }),
    targetKind: optional(literal('graveyardCard', 'graveyardCreature', 'creature', 'permanent', 'player', 'anyDamageTarget', 'pairedTargets', 'stackObject')),
    targets: optional(json({ maxLength: 2000 })),
    program: PROGRAM,
    // B25: "When you do, choose one —" (engine/b25-targeting-modal.mjs): the modes, chosen as it is put on the stack (603.3c).
    modes: optional(json({ maxLength: 20000 })),
    modeCount: optional(json({ maxLength: 400 })),
  }),
  // Legacy-compatible guard: stop the whole resolution with an error unless
  // the condition holds. Only used by lowerings that must keep old behavior.
  require: object({ do: literal('require'), condition: CONDITION, error: ERROR }),
  fail: object({ do: literal('fail'), error: ERROR }),
  // The rest of the resolving stack object's instructions do nothing (legacy
  // "skip the remaining instructions" flags). Only meaningful during stack
  // resolution.
  skipRemainingInstructions: object({ do: literal('skipRemainingInstructions') }),
}

export const STEP = {
  kind: 'step',
  check(value, path) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return `${path}: expected a step`
    if (typeof value.op === 'string') {
      const operation = OPERATION_REGISTRY.get(value.op)
      return operation ? operation.schema.check(value, path) : `${path}: unknown operation "${value.op}"`
    }
    const control = CONTROL_SCHEMAS[value.do]
    return control ? control.check(value, path) : `${path}: unknown step`
  },
}

const FRAME = object({
  steps: PROGRAM,
  pc: integer({ min: 0, max: MAX_PROGRAM_STEPS }),
  // Progress of an operation that is waiting for a decision.
  opState: optional(json({ maxLength: 20000 })),
  // O22: a `repeat` body's pass count and its continue condition.
  repeat: optional(object({ while: json({ maxLength: 4000 }), count: integer({ min: 1, max: 100 }), max: integer({ min: 1, max: 100 }) })),
  loop: optional(union(
    object({
      bind: BINDING_NAME,
      seatIds: arrayOf(integer(), { min: 1, max: 16 }),
      index: integer({ min: 0, max: 15 }),
    }),
    object({
      bind: BINDING_NAME,
      cards: arrayOf(object({ cardId: string({ maxLength: 64 }), seatId: integer() }), { min: 1, max: 1000 }),
      index: integer({ min: 0, max: 999 }),
    }),
    object({
      bind: BINDING_NAME,
      entries: arrayOf(json({ maxLength: 2000 }), { min: 1, max: 100 }),
      index: integer({ min: 0, max: 99 }),
    }),
  )),
  controllerSeatId: optional(integer()),
  // Loop-safe replacement expansion flags (Tekuthal proliferate, Topography Tracker explore, The Valeyard villainous choice).
  proliferateExpanded: optional(literal(true)),
  exploreExpanded: optional(literal(true)),
  villainousExpanded: optional(literal(true)),
  // Legal card IDs offered when pausing on `chooseObjects`, so only genuinely stale IDs count toward `droppedStaleCount`.
  offeredCardIds: optional(arrayOf(string({ maxLength: 64 }), { max: 1000 })),
})

const DECISION_STEPS = ['may', 'chooseObjects', 'chooseMode', 'choosePlayer', 'chooseOption', 'chooseNumber',
  'orderObjects', 'distribute', 'payCost', 'chooseName', 'chooseTarget', 'offerCast', 'look', 'vote', 'venture']
// A step whose decision is shown as another decision type.
const ANSWER_TYPES = { chooseTarget: 'chooseOption', offerCast: 'castOffer', vote: 'chooseOption', venture: 'chooseOption' }

// The decisions for choices made as an Equipment becomes attached (queued by
// the attach rules on the resolving stack object).
function attachmentChoiceSteps(choices) {
  return choices.slice(0, 8).flatMap((choice) => {
    const card = String(choice.equipmentCardId ?? '')
    const data = { targetCardId: String(choice.targetCardId ?? '') }
    if (choice.kind === 'protectionColor') {
      return [
        { do: 'chooseOption', chooser: 'you', bind: 'attachmentColor', from: 'color',
          prompt: 'Choose a color for the attached Equipment.' },
        { op: 'mark', mark: 'attachmentColorChosen', card, data: { ...data, binding: 'attachmentColor' } },
      ]
    }
    if (choice.kind === 'nameAndType') {
      return [
        { do: 'chooseName', chooser: 'you', nameKind: 'cardName', bind: 'attachmentName',
          prompt: 'Choose a creature card name.' },
        { do: 'chooseName', chooser: 'you', nameKind: 'creatureType', bind: 'attachmentType',
          prompt: 'Choose a creature type.' },
        { op: 'mark', mark: 'attachmentNameAndTypeChosen', card,
          data: { ...data, nameBinding: 'attachmentName', typeBinding: 'attachmentType' } },
      ]
    }
    return []
  })
}

// T2-B2: builds inline entry-choice frames (Clone / Vesuva / Echoing Deeps / land entry choices) for permanents
// put onto the battlefield mid-loop (Primal Surge, Eureka), registered by rules-stack.mjs.
let inlineEntryChoiceBuilder = null
export function setInlineEntryChoiceBuilder(builder) {
  inlineEntryChoiceBuilder = builder
}

export const CONTINUATION = object({
  version: literal(1),
  frames: arrayOf(FRAME, { max: MAX_FRAMES }),
  bindings: json({ maxLength: 20000 }),
  pending: optional(union(DECISION, literal(null))),
  answer: optional(union(ANSWER, literal(null))),
})

const frozenProgramValidationCache = new WeakMap()

export function isDeeplyFrozen(value) {
  if (!value || typeof value !== 'object') return true
  if (!Object.isFrozen(value)) return false
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) {
      if (!isDeeplyFrozen(value[i])) return false
    }
    return true
  }
  for (const key in value) {
    if (Object.prototype.hasOwnProperty.call(value, key) && !isDeeplyFrozen(value[key])) return false
  }
  return true
}

export function validateProgram(program) {
  if (Array.isArray(program) && Object.isFrozen(program)) {
    if (frozenProgramValidationCache.has(program)) {
      return frozenProgramValidationCache.get(program)
    }
    if (isDeeplyFrozen(program)) {
      const result = PROGRAM.check(program, 'program')
      frozenProgramValidationCache.set(program, result)
      return result
    }
  }
  return PROGRAM.check(program, 'program')
}

export function validateContinuation(continuation) {
  const error = CONTINUATION.check(continuation, 'continuation')
  if (error) return error
  if (!continuation.bindings || typeof continuation.bindings !== 'object'
    || Array.isArray(continuation.bindings)) return 'continuation.bindings: expected an object'
  for (const [index, frame] of continuation.frames.entries()) {
    if (frame.pc > frame.steps.length) return `continuation.frames[${index}].pc: out of range`
    if (frame.loop && frame.loop.index >= loopItems(frame.loop).length) {
      return `continuation.frames[${index}].loop.index: out of range`
    }
  }
  if (continuation.answer && !continuation.pending) {
    // An answer is only kept between submission and resumption; the decision
    // it answers has already been cleared.
    const frame = continuation.frames.at(-1)
    const step = frame?.steps[frame.pc]
    if (!step || !(DECISION_STEPS.includes(step.do) || OPERATION_REGISTRY.get(step.op)?.decides)) {
      return 'continuation.answer: no decision step is waiting for it'
    }
  }
  return null
}

function loopItems(loop) {
  return loop.seatIds ?? loop.cards ?? loop.entries
}

function loopBinding(loop) {
  if (loop.seatIds) return { seatId: loop.seatIds[loop.index] }
  return (loop.cards ?? loop.entries)[loop.index]
}

export function createContinuation(program, { validated = false } = {}) {
  if (!validated) {
    const error = validateProgram(program)
    if (error) throw new Error(`Invalid effect program: ${error}`)
  }
  return { version: 1, frames: [{ steps: program, pc: 0 }], bindings: {}, pending: null, answer: null }
}

function takeAnswer(continuation, type) {
  const answer = continuation.answer
  if (answer?.type !== type) return null
  continuation.answer = null
  return answer
}

// `{source}` in a prompt names the resolving object's card; `{bound:NAME}`
// names the (first) card in that binding, in any zone.
function wait(continuation, decision, ctx) {
  if (typeof decision.prompt === 'string' && decision.prompt.includes('{source}')) {
    const name = String(ctx?.stackObject?.cardSnapshot?.name ?? ctx?.stackObject?.label ?? 'this permanent').slice(0, 120)
    decision.prompt = decision.prompt.split('{source}').join(name).slice(0, 500)
  }
  if (typeof decision.prompt === 'string' && decision.prompt.includes('{bound:')) {
    decision.prompt = decision.prompt.replace(/\{bound:([A-Za-z][A-Za-z0-9_]{0,39})\}/g, (_, binding) => {
      const entry = [ctx?.bindings?.[binding]].flat()[0]
      const cardId = entry?.cardId ?? entry?.value
      const card = (ctx?.seats ?? []).flatMap((seat) => ['mainDeck', 'handCards', 'battlefieldCards', 'graveyardCards', 'exileCards']
        .flatMap((zone) => seat[zone] ?? [])).find((item) => item.id === cardId)
      return typeof card?.name === 'string' ? card.name.slice(0, 120) : 'a card'
    }).slice(0, 500)
  }
  continuation.pending = decision
  return { status: 'waiting', decision }
}

// Run until the program finishes, fails, or needs a decision.
// Returns { status: 'done' } | { status: 'error', error } |
// { status: 'waiting', decision }.
export function runContinuation(ctx, continuation) {
  // RV42: "destroy all ...": the permanents of one loop are destroyed at the same time (zone-replacements.mjs holdDiesReplacements).
  const held = { frame: null, release: null }
  try {
    return runSteps(ctx, continuation, held)
  } finally {
    held.release?.()
  }
}

// RV45: "each player / each opponent sacrifices a creature": the players choose in turn order, then everything chosen is sacrificed at the
// same time (101.4). Written as a loop of "choose, sacrifice", which for several players runs as: all choose, then one sacrifice.
function sacrificedTogether(run, step) {
  const [choose, sacrifice, ...rest] = step.body
  if (!step.players || rest.length > 0 || choose?.do !== 'chooseObjects' || choose.append || choose.chooser?.binding !== step.bind
    || typeof choose.bind !== 'string' || sacrifice?.op !== 'sacrifice' || sacrifice.objects?.binding !== choose.bind) return null
  if (resolvePlayers(run, step.players).length < 2) return null
  return [{ ...step, body: [{ ...choose, append: true }] }, { ...sacrifice, objects: { all: { bound: choose.bind } } }]
}

function runSteps(ctx, continuation, held) {
  const baseRun = { ...ctx, bindings: continuation.bindings }
  let executed = 0
  while (continuation.frames.length > 0) {
    if (++executed > MAX_EXECUTED_STEPS) return { status: 'error', error: 'The effect did not finish.' }
    const frame = continuation.frames.at(-1)
    let activeControllerSeatId
    for (let i = continuation.frames.length - 1; i >= 0; i -= 1) {
      if (Number.isSafeInteger(continuation.frames[i].controllerSeatId)) {
        activeControllerSeatId = continuation.frames[i].controllerSeatId
        break
      }
    }
    const run = activeControllerSeatId !== undefined && baseRun.stackObject
      ? { ...baseRun, stackObject: { ...baseRun.stackObject, controllerSeatId: activeControllerSeatId } }
      : baseRun
    if (frame.pc >= frame.steps.length) {
      if (frame.repeat && frame.repeat.count < frame.repeat.max && evaluateCondition(run, frame.repeat.while)) {
        frame.repeat.count += 1
        frame.pc = 0
        continue
      }
      if (frame.loop && frame.loop.index + 1 < loopItems(frame.loop).length) {
        frame.loop.index += 1
        frame.pc = 0
        continuation.bindings[frame.loop.bind] = loopBinding(frame.loop)
        continue
      }
      if (frame.loop) delete continuation.bindings[frame.loop.bind]
      if (frame === held.frame) {
        held.release()
        held.frame = held.release = null
      }
      continuation.frames.pop()
      continue
    }
    let step = frame.steps[frame.pc]

    // P6.3C: Tekuthal, Inquiry Dominus — "If you would proliferate, proliferate twice instead."
    if (step?.do === 'chooseObjects' && frame.steps[frame.pc + 1]?.op === 'proliferate' && frame.proliferateExpanded !== true) {
      const doublers = countRuleStaticOnController(run.seats, run.turnState, run.stackObject?.controllerSeatId, 'proliferateTwice', cardHasRule)
      if (doublers > 0) {
        const hasPlayerLoop = frame.steps[frame.pc + 2]?.do === 'forEach'
          && JSON.stringify(frame.steps[frame.pc + 2]).includes('"proliferate"')
        const sliceLen = hasPlayerLoop ? 3 : 2
        const slice = structuredClone(frame.steps.slice(frame.pc, frame.pc + sliceLen))
        const totalRuns = Math.min(16, 2 ** doublers)
        frame.pc += sliceLen
        const loop = {
          bind: 'proliferatePass',
          entries: Array.from({ length: totalRuns }, (_, idx) => ({ value: idx + 1 })),
          index: 0,
        }
        continuation.bindings.proliferatePass = loopBinding(loop)
        continuation.frames.push({ steps: slice, pc: 0, loop, proliferateExpanded: true })
        continue
      }
    }

    // P6.3C: Topography Tracker / Twists and Turns — explore replacements (CR 701.40 / 614.1).
    if (step?.op === 'inspectLibrary' && step.mode === 'explore' && frame.exploreExpanded !== true) {
      const explorerSeat = step.player !== undefined
        ? resolvePlayer(run, step.player)
        : run.seats.find((s) => s.id === run.stackObject?.controllerSeatId)
      const explorerSeatId = explorerSeat?.id
      const exploreDoublers = countRuleStaticOnController(run.seats, run.turnState, explorerSeatId, 'exploreTwice', cardHasRule)
      const scryReplacers = countRuleStaticOnController(run.seats, run.turnState, explorerSeatId, 'scryBeforeExplore', cardHasRule)
      if (exploreDoublers > 0 || scryReplacers > 0) {
        const totalExplores = Math.min(8, 2 ** exploreDoublers)
        const scrySteps = Array.from({ length: Math.min(16, scryReplacers) }, () => ({
          op: 'inspectLibrary',
          ...(step.player !== undefined ? { player: step.player } : {}),
          mode: 'scry',
          count: 1,
        }))
        const passSteps = [...scrySteps, structuredClone(step)]
        frame.pc += 1
        const loop = {
          bind: 'explorePass',
          entries: Array.from({ length: totalExplores }, (_, idx) => ({ value: idx + 1 })),
          index: 0,
        }
        continuation.bindings.explorePass = loopBinding(loop)
        continuation.frames.push({ steps: passSteps, pc: 0, loop, exploreExpanded: true })
        continue
      }
    }

    if (typeof step.op === 'string') {
      const operation = OPERATION_REGISTRY.get(step.op)
      let result
      const eventsBefore = run.events?.length ?? 0
      const batchStart = entryBatchStart(run.events, frame)
      if (operation.decides) {
        const answer = continuation.answer ?? null
        continuation.answer = null
        result = inEntryBatch(run.turnState, run.events, batchStart, () => operation.execute(run, step, { answer, state: frame.opState }))
        if ((run.events?.length ?? 0) > eventsBefore) notePublicReveals(run.turnState, run.seats, run.events.slice(eventsBefore))
        if (result?.decision) {
          frame.opState = result.state
          return wait(continuation, result.decision, run)
        }
        delete frame.opState
      } else {
        result = inEntryBatch(run.turnState, run.events, batchStart, () => operation.execute(run, step))
        if ((run.events?.length ?? 0) > eventsBefore) notePublicReveals(run.turnState, run.seats, run.events.slice(eventsBefore))
      }
      // RV45: lands this step put onto the battlefield enter together (614.12): tapped or not, with their counters.
      if ((run.events?.length ?? 0) > eventsBefore) {
        const entered = run.events.slice(eventsBefore)
        const count = entered.length
        applyLandEntries(run.seats, run.turnState, entered)
        run.events.push(...entered.slice(count))
        noteEnteredTogether(run.events.slice(batchStart))
      }
      // RW1: the player who put the counters (turn-history `putBy`): the effect's controller.
      // A8C: also record `causeControllerSeatId` on zone-leave events caused by resolving this spell/ability (Sacred Ground).
      if (Number.isSafeInteger(run.stackObject?.controllerSeatId)) {
        for (const event of (run.events ?? []).slice(eventsBefore)) {
          noteCounterPutter(event, run.stackObject.controllerSeatId)
          if (event && event.causeControllerSeatId === undefined
            && (event.type === 'permanent-destroyed' || event.type === 'permanent-sacrificed' || event.type === 'permanent-left-battlefield')) {
            Object.defineProperty(event, 'causeControllerSeatId', { value: run.stackObject.controllerSeatId, enumerable: false, configurable: true })
          }
        }
      }
      if (result?.halt === true) {
        // The operation handed control to a legacy pending choice (a scry,
        // a library search). BF2: the continuation goes on after this step once
        // that choice is made, open branches and loop rounds included.
        frame.pc += 1
        const open = continuation.frames.some(({ steps, pc, loop, repeat }) => pc < steps.length || repeat
          || loop && loop.index + 1 < loopItems(loop).length)
        return { status: 'done', ...(open ? { halted: true } : {}) }
      }
      // RV45: an operation may go on with steps of its own ({ branch }), as a deciding step does.
      const branch = Array.isArray(result?.branch) ? result.branch : null
      if (result && !branch) return { status: 'error', error: result }
      frame.pc += 1
      if (branch?.length) continuation.frames.push({ steps: branch, pc: 0 })
      const attachmentChoices = run.stackObject?.pendingAttachmentChoices
      if (Array.isArray(attachmentChoices) && attachmentChoices.length > 0) {
        delete run.stackObject.pendingAttachmentChoices
        continuation.frames.push({ steps: attachmentChoiceSteps(attachmentChoices), pc: 0 })
      }
      // T2-B2: inside a repeat loop (Primal Surge, Eureka), ask Clone / Vesuva / Echoing Deeps / land entry choices immediately
      // so later iterations of the loop see the chosen permanent or land state.
      if (inlineEntryChoiceBuilder && run.stackObject?.kind !== 'entryChoice'
        && (run.events?.length ?? 0) > eventsBefore && continuation.frames.some((item) => item.repeat)) {
        const inlineFrames = inlineEntryChoiceBuilder(run.seats, run.turnState, run.events, run.events.slice(eventsBefore))
        for (let i = inlineFrames.length - 1; i >= 0; i -= 1) {
          continuation.frames.push({ steps: inlineFrames[i].steps, pc: 0, controllerSeatId: inlineFrames[i].controllerSeatId })
        }
      }
      continue
    }

    if (step.do === 'repeat') {
      frame.pc += 1
      if (step.body.length > 0) continuation.frames.push({ steps: step.body, pc: 0, repeat: { while: step.while, count: 1, max: step.max ?? 100 } })
      continue
    }

    if (step.do === 'if') {
      frame.pc += 1
      const branch = evaluateCondition(run, step.condition) ? step.then : step.else ?? []
      if (branch.length > 0) continuation.frames.push({ steps: branch, pc: 0 })
      continue
    }

    if (step.do === 'require') {
      if (!evaluateCondition(run, step.condition)) return { status: 'error', error: step.error }
      frame.pc += 1
      continue
    }

    if (step.do === 'fail') return { status: 'error', error: step.error }

    if (step.do === 'skipRemainingInstructions') {
      if (run.stackObject) run.stackObject.skipRemainingInstructions = true
      frame.pc += 1
      continue
    }

    if (step.do === 'delayedTrigger') {
      createDelayedTrigger(run, step)
      frame.pc += 1
      continue
    }

    if (step.do === 'reflexiveTrigger') {
      createReflexiveTrigger(run, step)
      frame.pc += 1
      continue
    }

    if (step.do === 'forEach') {
      frame.pc += 1
      const together = sacrificedTogether(run, step)
      if (together) {
        delete continuation.bindings[step.body[0].bind]
        continuation.frames.push({ steps: together, pc: 0 })
        continue
      }
      const bound = step.entries === undefined ? null : continuation.bindings[step.entries]
      const loop = step.players
        ? { bind: step.bind, seatIds: resolvePlayers(run, setInTurnOrder(step.players)).map((seat) => seat.id), index: 0 }
        : step.objects
          ? {
            bind: step.bind,
            cards: resolveObjects(run, step.objects).map(({ card, seat }) => ({ cardId: card.id, seatId: seat.id })),
            index: 0,
          }
          : step.times !== undefined
            ? {
              bind: step.bind,
              entries: Array.from({ length: Math.max(0, Math.min(100, evaluateQuantity(run, step.times) || 0)) },
                (_, index) => ({ value: index + 1 })),
              index: 0,
            }
          : step.counterKinds
            ? {
              bind: step.bind,
              entries: [...new Set(resolveObjects(run, step.counterKinds).flatMap(({ card }) => getPermanentCounterTypes(card)))]
                .map((kind) => ({ value: kind })),
              index: 0,
            }
          : step.stackObjects
            ? {
              bind: step.bind,
              entries: stackObjectEntries(run, step.stackObjects),
              index: 0,
            }
          : step.cardIds
            ? {
              bind: step.bind,
              entries: [...new Set(step.cardIds)].slice(0, step.limit ?? 100).map((cardId) => ({ cardId })),
              index: 0,
            }
          : {
            bind: step.bind,
            entries: structuredClone(Array.isArray(bound) ? bound : bound === undefined || bound === null ? [] : [bound]),
            index: 0,
          }
      if (loopItems(loop).length === 0 || step.body.length === 0) continue
      continuation.bindings[step.bind] = loopBinding(loop)
      continuation.frames.push({ steps: step.body, pc: 0, loop })
      if (held.release === null && step.objects && step.body.some((item) => item.op === 'destroy')) {
        held.frame = continuation.frames.at(-1)
        held.release = holdDiesReplacements(run.turnState, resolveObjects(run, step.objects),
          (card, seat) => dyingCreatureReplacementInfo(run.seats, run.turnState, card, seat))
      }
      continue
    }

    // P6.4D (The Valeyard): "If an opponent would face a villainous choice, they face that choice an additional time."
    if (step.do === 'chooseOption' && frame.villainousExpanded !== true
      && typeof step.prompt === 'string' && /villainous choice/i.test(step.prompt)) {
      const chooser = resolvePlayer(run, step.chooser)
      const extra = chooser ? getExtraVillainousChoiceCount(run.seats, run.turnState, chooser.id, cardHasRule, hasLostAllAbilities) : 0
      if (extra > 0) {
        const block = [structuredClone(step)]
        let nextPc = frame.pc + 1
        while (nextPc < frame.steps.length) {
          const follow = frame.steps[nextPc]
          if (follow?.do === 'if' && follow.condition?.chosen === step.bind) {
            block.push(follow)
            nextPc += 1
          } else {
            break
          }
        }
        frame.pc = nextPc
        const loop = {
          bind: 'villainousChoicePass',
          entries: Array.from({ length: 1 + extra }, (_, idx) => ({ value: idx + 1 })),
          index: 0,
        }
        continuation.bindings.villainousChoicePass = loopBinding(loop)
        continuation.frames.push({ steps: block, pc: 0, loop, villainousExpanded: true })
        continue
      }
    }

    if (step.do === 'may') {
      const chooser = resolvePlayer(run, step.chooser)
      const limitedSource = step.oncePerTurn !== undefined ? run.seats.flatMap((seat) => seat.battlefieldCards ?? [])
        .find((card) => card.id === run.stackObject?.sourceCardId) : null
      if (!chooser || limitedSource?.resolvedLimitTurnNumber === run.turnState.turnNumber) {
        // Nobody can make the choice, or (TV6) it was done this turn: treat it as declined.
        frame.pc += 1
        if (step.else?.length) continuation.frames.push({ steps: step.else, pc: 0 })
        continue
      }
      const answer = takeAnswer(continuation, 'yesNo')
      if (!answer) {
        const named = step.promptPlayer === undefined ? null
          : resolvePlayer(run, { binding: step.promptPlayer })
        const shown = step.number === undefined ? null : String(evaluateQuantity(run, step.number))
        const other = step.otherNumber === undefined ? null : String(evaluateQuantity(run, step.otherNumber))
        const fill = (text) => {
          const filled = shown === null ? text : text.split('{n}').join(shown)
          return other === null ? filled : filled.split('{m}').join(other)
        }
        return wait(continuation, {
          type: 'yesNo',
          chooserSeatId: chooser.id,
          prompt: fill(named ? step.prompt.split('{player}').join(typeof named.playerName === 'string' && named.playerName
            ? named.playerName.slice(0, 120) : `Seat ${named.id}`) : step.prompt),
          yesLabel: fill(step.yesLabel ?? 'Yes'),
          noLabel: fill(step.noLabel ?? 'No'),
        }, run)
      }
      frame.pc += 1
      if (answer.value === 'yes' && limitedSource && step.oncePerTurn === true) limitedSource.resolvedLimitTurnNumber = run.turnState.turnNumber
      const branch = answer.value === 'yes' ? step.then : step.else ?? []
      if (branch.length > 0) continuation.frames.push({ steps: branch, pc: 0 })
      continue
    }

    if (step.do === 'chooseObjects') {
      const chooser = resolvePlayer(run, step.chooser)
      const options = chooser ? chooseObjectOptions(run, step.from) : []
      const powerLimit = step.maxTotalPower === undefined ? undefined
        : Math.max(0, Math.min(999, evaluateQuantity(run, step.maxTotalPower) || 0))
      const mvLimit = step.maxTotalManaValue === undefined ? undefined
        : Math.max(0, Math.min(999, evaluateQuantity(run, step.maxTotalManaValue) || 0))
      if (mvLimit !== undefined || step.differentManaValues === true) {
        for (const option of options) {
          const entry = findBattlefieldCard(run.seats, option.id)
          const cardObj = entry?.card ?? run.seats.flatMap((seat) => [
            ...(seat.graveyardCards ?? []), ...(seat.handCards ?? []), ...(seat.exileCards ?? []), ...(seat.mainDeck ?? []),
          ]).find((item) => item.id === option.id)
          const mv = currentManaValue(cardObj)
          option.manaValue = Number.isFinite(mv) ? Math.max(0, Math.min(999, mv)) : 0
        }
      }
      if (powerLimit !== undefined) {
        for (const option of options) {
          const entry = findBattlefieldCard(run.seats, option.id)
          let power = 0
          if (entry) {
            power = Number(deriveCardCharacteristics(entry.card, run.turnState.continuousEffects ?? [], run.seats, run.turnState).power)
          } else {
            const offCard = run.seats.flatMap((seat) => [
              ...(seat.graveyardCards ?? []), ...(seat.handCards ?? []), ...(seat.exileCards ?? []), ...(seat.mainDeck ?? []),
            ]).find((item) => item.id === option.id)
            const rawPower = offCard?.power ?? offCard?.card_faces?.[0]?.power
            power = Number(rawPower)
          }
          option.power = Number.isFinite(power) ? Math.max(-999, Math.min(999, power)) : 0
        }
      }
      const answer = takeAnswer(continuation, 'chooseObjects')
      const legalIds = new Set(options.map((option) => option.id))
      const previous = step.append && Array.isArray(continuation.bindings[step.bind]) ? continuation.bindings[step.bind] : []
      if (!answer && step.all === true) {
        continuation.bindings[step.bind] = [...previous, ...options.map((option) => ({ cardId: option.id, seatId: option.seatId }))]
        frame.pc += 1
        continue
      }
      const counted = step.count === undefined ? null
        : Math.max(0, Math.min(100, evaluateQuantity(run, step.count) || 0))
      const stepMin = counted ?? step.min ?? 0
      const stepMax = counted ?? (step.upTo !== undefined
        ? Math.max(0, Math.min(100, evaluateQuantity(run, step.upTo) || 0)) : step.max ?? 1)
      if (!answer && step.random === true) {
        const pool = [...options]
        const picked = []
        while (picked.length < Math.min(stepMax, options.length)) picked.push(pool.splice(Math.floor(Math.random() * pool.length), 1)[0])
        continuation.bindings[step.bind] = [...previous, ...picked.map((option) => ({ cardId: option.id, seatId: option.seatId }))]
        frame.pc += 1
        continue
      }
      if (!answer) {
        const max = Math.min(stepMax, options.length)
        if (!chooser || max === 0 || (stepMin === max && max === options.length && stepMin > 0)) {
          // No real choice: bind everything that must be chosen.
          noteLibrarySearched(run, step.from?.cards, chooser)
          continuation.bindings[step.bind] = [...previous, ...(stepMin > 0 ? options : [])
            .map((option) => ({ cardId: option.id, seatId: option.seatId }))]
          frame.pc += 1
          continue
        }
        frame.offeredCardIds = options.map((option) => option.id)
        return wait(continuation, {
          type: 'chooseObjects',
          chooserSeatId: chooser.id,
          prompt: step.number === undefined ? step.prompt
            : step.prompt.split('{n}').join(String(evaluateQuantity(run, step.number))),
          min: Math.min(stepMin, max),
          max,
          options,
          ...(step.distinctSeats ? { distinctSeats: true } : {}),
          ...(step.sameSeat ? { sameSeat: true } : {}),
          ...(powerLimit !== undefined ? { maxTotalPower: powerLimit } : {}),
          ...(mvLimit !== undefined ? { maxTotalManaValue: mvLimit }
            : step.listedMaxTotalManaValue !== undefined ? { maxTotalManaValue: step.listedMaxTotalManaValue } : {}),
          ...(step.differentManaValues === true ? { differentManaValues: true } : {}),
        }, run)
      }
      // Revalidate against the current state; drop choices that were offered and are no longer legal,
      // reject forged/unoffered invalid IDs, and reject answers violating min, max, differentManaValues, distinctSeats, or sameSeat.
      const offeredCardIds = Array.isArray(frame.offeredCardIds) ? new Set(frame.offeredCardIds) : null
      const optionById = new Map(options.map((option) => [option.id, option]))
      const rawCardIds = Array.isArray(answer.cardIds) ? answer.cardIds : []
      if (new Set(rawCardIds).size !== rawCardIds.length) {
        return { status: 'error', error: 'Duplicate objects cannot be chosen.' }
      }
      let powerLeft = powerLimit
      let mvLeft = mvLimit
      let droppedStaleCount = 0
      const chosenOptions = []
      for (const id of rawCardIds) {
        if (!legalIds.has(id)) {
          if (offeredCardIds?.has(id)) {
            droppedStaleCount += 1
            continue
          }
          return { status: 'error', error: 'Invalid object selected.' }
        }
        const option = optionById.get(id)
        if (!option) {
          if (offeredCardIds?.has(id)) {
            droppedStaleCount += 1
            continue
          }
          return { status: 'error', error: 'Invalid object selected.' }
        }
        if (mvLeft !== undefined) {
          const mv = Math.max(0, option.manaValue ?? 0)
          if (mv > mvLeft) continue
          mvLeft -= mv
        }
        if (powerLeft !== undefined) {
          const power = Math.max(0, option.power ?? 0)
          if (power > powerLeft) continue
          powerLeft -= power
        }
        chosenOptions.push(option)
      }
      if (step.distinctSeats === true) {
        const seatIds = chosenOptions.map((option) => option.seatId)
        if (new Set(seatIds).size !== seatIds.length) {
          return { status: 'error', error: 'Choose no more than one object per player.' }
        }
      }
      if (step.sameSeat === true) {
        const seatIds = chosenOptions.map((option) => option.seatId)
        if (new Set(seatIds).size > 1) {
          return { status: 'error', error: "Choose objects from one player's cards." }
        }
      }
      if (step.differentManaValues === true) {
        const mvs = chosenOptions.map((option) => (Number.isFinite(option.manaValue) ? option.manaValue : 0))
        if (new Set(mvs).size !== mvs.length) {
          return { status: 'error', error: 'Choose cards with different mana values.' }
        }
      }
      const effectiveMax = Math.min(stepMax, options.length)
      let achievableMax = effectiveMax
      if (step.distinctSeats === true) {
        achievableMax = Math.min(achievableMax, new Set(options.map((option) => option.seatId)).size)
      }
      if (step.differentManaValues === true) {
        achievableMax = Math.min(
          achievableMax,
          new Set(options.map((option) => (Number.isFinite(option.manaValue) ? option.manaValue : 0))).size,
        )
      }
      if (step.sameSeat === true) {
        const seatCounts = new Map()
        for (const option of options) seatCounts.set(option.seatId, (seatCounts.get(option.seatId) ?? 0) + 1)
        const maxSameSeat = seatCounts.size > 0 ? Math.max(...seatCounts.values()) : 0
        achievableMax = Math.min(achievableMax, maxSameSeat)
      }
      const effectiveMin = Math.min(stepMin, achievableMax)
      if (chosenOptions.length + droppedStaleCount < effectiveMin) {
        return { status: 'error', error: `Choose at least ${effectiveMin} of the listed objects.` }
      }
      if (chosenOptions.length > effectiveMax) {
        return { status: 'error', error: `Choose at most ${effectiveMax} of the listed objects.` }
      }
      noteLibrarySearched(run, step.from?.cards, chooser)
      delete frame.offeredCardIds
      continuation.bindings[step.bind] = [...previous, ...chosenOptions.map((option) => ({ cardId: option.id, seatId: option.seatId }))]
      frame.pc += 1
      continue
    }

    if (step.do === 'chooseMode') {
      const chooser = resolvePlayer(run, step.chooser)
      const answer = takeAnswer(continuation, 'chooseMode')
      if (!answer) {
        if (!chooser) return { status: 'error', error: 'Nobody can choose a mode for this effect.' }
        return wait(continuation, {
          type: 'chooseMode',
          chooserSeatId: chooser.id,
          prompt: step.prompt,
          min: step.min,
          max: Math.min(step.max, step.modes.length),
          options: step.modes.map((mode, index) => ({ value: String(index), label: mode.label })),
        }, run)
      }
      frame.pc += 1
      // Push in reverse so modes run in printed order.
      for (const mode of [...answer.modes].sort((a, b) => b - a)) {
        const program = step.modes[mode]?.program ?? []
        if (program.length > 0) continuation.frames.push({ steps: program, pc: 0 })
      }
      continue
    }

    const handler = DECISION_STEP_HANDLERS[step.do]
    if (handler) {
      const result = handler(run, step, takeAnswer(continuation, ANSWER_TYPES[step.do] ?? step.do))
      if (result.error) return { status: 'error', error: result.error }
      if (result.decision) return wait(continuation, result.decision, run)
      frame.pc += 1
      if (result.branch?.length) continuation.frames.push({ steps: result.branch, pc: 0 })
      continue
    }

    return { status: 'error', error: 'Unsupported effect step.' }
  }
  return { status: 'done' }
}


// B26: the stack objects a `forEach` over `stackObjects` visits: RV45S: each player's in turn order (101.4: they make their
// choices in that order), and a player's own from the top of the stack.
function stackObjectEntries(run, spec) {
  const you = run.stackObject?.controllerSeatId
  const order = resolvePlayers(run, { set: 'all', turnOrder: true }).map((seat) => seat.id)
  const place = (item) => (order.includes(item.controllerSeatId) ? order.indexOf(item.controllerSeatId) : order.length)
  return [...(run.turnState?.stack ?? [])].reverse()
    .filter((item) => item && item.id !== run.stackObject?.id
      && (spec.controller === 'all' || (spec.controller === 'you') === (item.controllerSeatId === you)))
    .sort((first, second) => place(first) - place(second))
    .slice(0, 100).map((item) => ({ cardId: item.id, seatId: item.controllerSeatId }))
}
