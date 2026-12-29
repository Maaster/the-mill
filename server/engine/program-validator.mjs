// Program, step, frame, and continuation schemas and validators for the effect engine.

import { EVENT_PATTERN } from './delayed.mjs'
import { ANSWER, CARD_OPTION, CAST_OFFER_OPTION, DECISION, PAYABLE_MANA_COST } from './decisions.mjs'
import { OBJECT_FILTER } from './filters.mjs'
import { OPERATION_REGISTRY } from './ops/index.mjs'
import { CONDITION, QUANTITY } from './quantities.mjs'
import { BINDING_NAME, OBJECT_SET, PLAYER_REF, PLAYER_SET } from './refs.mjs'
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

export const MAX_PROGRAM_STEPS = 64
export const MAX_FRAMES = 32

export const PROGRAM = lazy(() => arrayOf(STEP, { min: 0, max: MAX_PROGRAM_STEPS }))

const PROMPT = string({ maxLength: 2000 })
const LABEL = string({ maxLength: 600 })
const ERROR = string({ maxLength: 200 })
const VALUE_OPTION = object({ value: string({ maxLength: 80 }), label: string({ maxLength: 2000 }) })
const LISTED_VALUE_OPTION = object({
  value: string({ maxLength: 80 }),
  label: string({ maxLength: 2000 }),
  cardsFrom: optional(BINDING_NAME),
  countFrom: optional(BINDING_NAME),
})

const CARD_ZONES = arrayOf(object({
  zone: literal('hand', 'graveyard', 'exile', 'library', 'battlefield', 'command', 'sideboard'),
  top: optional(union(integer({ min: 1, max: 500 }), QUANTITY)),
  where: optional(OBJECT_FILTER),
  label: optional(LABEL),
  labelSuffix: optional(LABEL),
}), { min: 1, max: 3 })

const CONTROL_SCHEMAS = {
  if: object({ do: literal('if'), condition: CONDITION, then: PROGRAM, else: optional(PROGRAM) }),
  may: object({
    do: literal('may'),
    chooser: PLAYER_REF,
    prompt: PROMPT,
    promptPlayer: optional(BINDING_NAME),
    number: optional(QUANTITY),
    otherNumber: optional(QUANTITY),
    yesLabel: optional(LABEL),
    noLabel: optional(LABEL),
    oncePerTurn: optional(literal(true, 'check')),
    then: PROGRAM,
    else: optional(PROGRAM),
  }),
  forEach: union(
    object({ do: literal('forEach'), players: PLAYER_SET, bind: BINDING_NAME, body: PROGRAM }),
    object({ do: literal('forEach'), objects: OBJECT_SET, bind: BINDING_NAME, body: PROGRAM }),
    object({ do: literal('forEach'), entries: BINDING_NAME, bind: BINDING_NAME, body: PROGRAM }),
    object({ do: literal('forEach'), stackObjects: object({ controller: literal('you', 'opponents', 'all') }), bind: BINDING_NAME, body: PROGRAM }),
    object({ do: literal('forEach'), cardIds: arrayOf(string({ maxLength: 64 }), { max: 100 }),
      limit: optional(integer({ min: 1, max: 100 })), bind: BINDING_NAME, body: PROGRAM }),
    object({ do: literal('forEach'), times: QUANTITY, bind: BINDING_NAME, body: PROGRAM }),
    object({ do: literal('forEach'), counterKinds: OBJECT_SET, bind: BINDING_NAME, body: PROGRAM }),
  ),
  repeat: object({ do: literal('repeat'), body: PROGRAM, while: CONDITION, max: optional(integer({ min: 1, max: 100 })) }),
  chooseObjects: object({
    do: literal('chooseObjects'),
    chooser: PLAYER_REF,
    prompt: PROMPT,
    from: union(
      object({ cards: object({ player: optional(PLAYER_REF), zones: CARD_ZONES }) }),
      object({ binding: BINDING_NAME, in: optional(literal('library', 'exile', 'graveyard', 'hand', 'sideboard', 'any')) }),
      object({ listed: arrayOf(CARD_OPTION, { min: 1, max: 300 }) }),
      OBJECT_FILTER,
    ),
    min: optional(integer({ min: 0, max: 100 })),
    max: optional(integer({ min: 1, max: 100 })),
    count: optional(QUANTITY),
    upTo: optional(QUANTITY),
    number: optional(QUANTITY),
    all: optional(literal(true)),
    random: optional(literal(true)),
    append: optional(boolean()),
    distinctSeats: optional(boolean()),
    sameSeat: optional(boolean()),
    maxTotalPower: optional(QUANTITY),
    maxTotalManaValue: optional(QUANTITY),
    listedMaxTotalManaValue: optional(integer({ min: 0, max: 999 })),
    differentManaValues: optional(boolean()),
    bind: BINDING_NAME,
  }),
  chooseMode: object({
    do: literal('chooseMode'),
    chooser: PLAYER_REF,
    prompt: PROMPT,
    min: integer({ min: 1, max: 20 }),
    max: integer({ min: 1, max: 20 }),
    modes: arrayOf(object({ label: string({ maxLength: 2000 }), program: PROGRAM }), { min: 1, max: 20 }),
  }),
  choosePlayer: object({
    do: literal('choosePlayer'),
    chooser: PLAYER_REF,
    prompt: PROMPT,
    from: PLAYER_SET,
    optional: optional(boolean()),
    random: optional(literal(true)),
    bind: BINDING_NAME,
  }),
  chooseTarget: object({
    do: literal('chooseTarget'),
    chooser: PLAYER_REF,
    prompt: PROMPT,
    target: json({ maxLength: 2000 }),
    addTarget: optional(boolean()),
    bind: BINDING_NAME,
  }),
  offerCast: object({
    do: literal('offerCast'),
    chooser: PLAYER_REF,
    prompt: PROMPT,
    options: optional(arrayOf(CAST_OFFER_OPTION, { min: 1, max: 30 })),
    cardsFrom: optional(BINDING_NAME),
    cast: optional(json({ maxLength: 400 })),
    repeat: optional(boolean()),
    maxCount: optional(integer({ min: 1, max: 30 })),
    mustCast: optional(boolean()),
    maxTotalManaValue: optional(QUANTITY),
    number: optional(QUANTITY),
    bind: BINDING_NAME,
  }),
  venture: object({
    do: literal('venture'),
    undercity: optional(literal(true)),
    dungeonCardId: optional(string({ maxLength: 80 })),
    roomIndex: optional(integer({ min: 0, max: 20 })),
  }),
  chooseOption: object({
    do: literal('chooseOption'),
    chooser: PLAYER_REF,
    prompt: PROMPT,
    number: optional(QUANTITY),
    from: union(
      literal('color'),
      object({ values: arrayOf(LISTED_VALUE_OPTION, { min: 1, max: 300 }) }),
      object({ values: arrayOf(VALUE_OPTION, { min: 1, max: 300 }), excludeRecordedOnSource: literal('kimoyoBeadsChosenModes') }),
      object({ values: arrayOf(VALUE_OPTION, { min: 1, max: 300 }), excludeModesChosenThisTurn: literal(true) }),
      object({ cards: object({
        player: optional(PLAYER_REF),
        zones: CARD_ZONES,
        decline: optional(LABEL),
        first: optional(arrayOf(VALUE_OPTION, { min: 1, max: 4 })),
      }) }),
      object({ counterTypesOn: OBJECT_SET, decline: optional(LABEL) }),
      object({ roomDoorsOf: OBJECT_SET }),
      object({ attackRedirectsFor: OBJECT_SET, playersOnly: optional(literal(true)) }),
      object({ damageSources: literal(true) }),
      object({ damageSources: literal(true), where: OBJECT_FILTER }),
      object({ numbers: object({ max: QUANTITY, label: LABEL, decline: LABEL }) }),
      object({ cardPairs: object({
        player: PLAYER_REF,
        zones: CARD_ZONES,
        totalManaValueAtMost: QUANTITY,
        label: LABEL,
        none: LABEL,
      }) }),
    ),
    alwaysAsk: optional(boolean()),
    bind: BINDING_NAME,
  }),
  vote: object({
    do: literal('vote'),
    prompt: PROMPT,
    choices: arrayOf(VALUE_OPTION, { min: 2, max: 10 }),
    bind: BINDING_NAME,
  }),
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
    excludeCreatureTypes: optional(arrayOf(string({ maxLength: 40 }), { max: 10 })),
    excludeNotedOnSource: optional(literal(true)),
    suggestions: optional(arrayOf(string({ maxLength: 120 }), { max: 200 })),
    suggestionsFromHandOf: optional(PLAYER_REF),
    append: optional(literal(true)),
    bind: BINDING_NAME,
  }),
  chooseNumber: object({
    do: literal('chooseNumber'),
    chooser: PLAYER_REF,
    prompt: PROMPT,
    min: QUANTITY,
    max: QUANTITY,
    bind: BINDING_NAME,
  }),
  orderObjects: object({
    do: literal('orderObjects'),
    chooser: PLAYER_REF,
    prompt: PROMPT,
    objects: BINDING_NAME,
    bind: BINDING_NAME,
  }),
  distribute: object({
    do: literal('distribute'),
    chooser: PLAYER_REF,
    prompt: PROMPT,
    amount: QUANTITY,
    among: BINDING_NAME,
    minEach: optional(integer({ min: 0, max: 99 })),
    upTo: optional(boolean()),
    bind: BINDING_NAME,
  }),
  payCost: object({
    do: literal('payCost'),
    payer: PLAYER_REF,
    prompt: PROMPT,
    mana: optional(PAYABLE_MANA_COST),
    manaCostOf: optional(OBJECT_SET),
    reduceGeneric: optional(integer({ min: 1, max: 20 })),
    times: optional(QUANTITY),
    cumulativeUpkeep: optional(literal(true)),
    payLabel: optional(LABEL),
    declineLabel: optional(LABEL),
    then: PROGRAM,
    else: optional(PROGRAM),
  }),
  delayedTrigger: object({
    do: literal('delayedTrigger'),
    when: EVENT_PATTERN,
    label: string({ maxLength: 200 }),
    targetKind: optional(literal('graveyardCard', 'graveyardCreature', 'creature', 'permanent', 'player', 'anyDamageTarget', 'pairedTargets')),
    targets: optional(json({ maxLength: 2000 })),
    repeat: optional(literal('thisTurn', 'always')),
    while: optional(CONDITION),
    expires: optional(literal('endOfTurn', 'yourNextTurn', 'endOfYourNextTurn', 'endOfCombat')),
    eventBindings: optional(json({ maxLength: 400 })),
    keepTokens: optional(literal(true)),
    controller: optional(PLAYER_REF),
    program: PROGRAM,
  }),
  reflexiveTrigger: object({
    do: literal('reflexiveTrigger'),
    label: string({ maxLength: 200 }),
    targetKind: optional(literal('graveyardCard', 'graveyardCreature', 'creature', 'permanent', 'player', 'anyDamageTarget', 'pairedTargets', 'stackObject')),
    targets: optional(json({ maxLength: 2000 })),
    program: PROGRAM,
    modes: optional(json({ maxLength: 20000 })),
    modeCount: optional(json({ maxLength: 400 })),
  }),
  require: object({ do: literal('require'), condition: CONDITION, error: ERROR }),
  fail: object({ do: literal('fail'), error: ERROR }),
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

export const FRAME = object({
  steps: PROGRAM,
  pc: integer({ min: 0, max: MAX_PROGRAM_STEPS }),
  opState: optional(json({ maxLength: 20000 })),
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
  proliferateExpanded: optional(literal(true)),
  exploreExpanded: optional(literal(true)),
  villainousExpanded: optional(literal(true)),
  holdDies: optional(literal(true)),
  offeredCardIds: optional(arrayOf(string({ maxLength: 64 }), { max: 1000 })),
})

export const DECISION_STEPS = ['may', 'chooseObjects', 'chooseMode', 'choosePlayer', 'chooseOption', 'chooseNumber',
  'orderObjects', 'distribute', 'payCost', 'chooseName', 'chooseTarget', 'offerCast', 'look', 'vote', 'venture']

export const CONTINUATION = object({
  version: literal(1),
  frames: arrayOf(FRAME, { max: MAX_FRAMES }),
  bindings: json({ maxLength: 20000 }),
  pending: optional(union(DECISION, literal(null))),
  answer: optional(union(ANSWER, literal(null))),
})

export function loopItems(loop) {
  return loop.seatIds ?? loop.cards ?? loop.entries
}

export function loopBinding(loop) {
  if (loop.seatIds) return { seatId: loop.seatIds[loop.index] }
  return (loop.cards ?? loop.entries)[loop.index]
}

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
    const frame = continuation.frames.at(-1)
    const step = frame?.steps[frame.pc]
    if (!step || !(DECISION_STEPS.includes(step.do) || OPERATION_REGISTRY.get(step.op)?.decides)) {
      return 'continuation.answer: no decision step is waiting for it'
    }
  }
  return null
}
