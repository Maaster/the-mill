import { expect } from 'vitest'
import { getCardRuleDefinition, getCardRuleStatics } from '../../server/card-rules.mjs'
import { AUTHORED_CARD_DEFINITIONS } from '../../server/card-scripts/authored/index.mjs'

let authoredByNameMap: Map<string, any> | null = null
function getAuthoredByNameMap(): Map<string, any> {
  authoredByNameMap ??= new Map<string, any>(AUTHORED_CARD_DEFINITIONS.map((def: any) => [def.name, def]))
  return authoredByNameMap
}

export function authoredByName(name: string): any {
  const def = getAuthoredByNameMap().get(name)
  if (!def) throw new Error(`Missing authored card definition: ${name}`)
  return def
}

export function authoredByNames(names: readonly string[]): any[] {
  return names.map(authoredByName)
}

export function ruleDefinitionWithStatics(card: any): any {
  const rule = getCardRuleDefinition(card)
  const statics = getCardRuleStatics(card)
  if (statics.length === 0) return rule
  return { ...(rule ?? {}), ...Object.fromEntries(statics.map((name: string) => [name, true])) }
}

function stripClause(value: any): any {
  if (Array.isArray(value)) return value.map(stripClause)
  if (!value || typeof value !== 'object') return value
  const entries = Object.entries(value)
    .filter(([key]) => !(key === 'clause' && value.type === 'effectProgram'))
    .map(([key, entry]) => [key, stripClause(entry)])
  return Object.fromEntries(entries)
}

const isPlain = (value: unknown): value is Record<string, any> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
const isAsymmetric = (value: unknown): value is { asymmetricMatch(other: unknown): boolean } =>
  isPlain(value) && typeof value.asymmetricMatch === 'function'

function playerRef(seatId: unknown): any {
  if (seatId === undefined || seatId === 'controller') return 'you'
  if (seatId === 'targetSeat') return { seat: { slot: 'targetSeatId' } }
  if (seatId === 'eventSeat') return { seat: { slot: 'eventSeatId' } }
  if (Number.isSafeInteger(seatId)) return { seat: seatId }
  return seatId
}

function countExpr(count: any): any {
  if (count === 'eventXValue') return { stackX: { max: 999 } }
  if (count === 'sourceIntensity') return { damageSourceIntensity: true }
  if (!isPlain(count)) return count
  switch (count.kind) {
    case 'controlledCreatureCount':
      return { count: { controller: 'you', types: ['Creature'] } }
    case 'controlledArtifactSubtypeCount':
      return { count: { controller: 'you', types: ['Artifact'], subtype: count.subtype } }
    case 'sourceCounterCount':
      return { counters: count.counterType, of: { lookup: 'battlefieldOrSnapshot' } }
    case 'sourceCounterCountAtResolution':
      return { counters: count.counterType, of: { lookup: 'battlefield' } }
    default:
      return count
  }
}

const PERMANENT_TYPES_FILTER = {
  anyOf: ['Artifact', 'Battle', 'Creature', 'Enchantment', 'Land', 'Planeswalker']
    .map((t) => ({ typeLineHas: t })),
}

function targetFilterWhere(filter: unknown, requireCreature?: boolean): any {
  let base: any = null
  if (filter === 'land') base = { typeLineHas: 'Land' }
  else if (filter === 'artifact') base = { typeLineHas: 'Artifact' }
  else if (filter === 'permanent') base = PERMANENT_TYPES_FILTER
  if (requireCreature) {
    return base ? { allOf: [{ types: ['Creature'] }, base] } : { types: ['Creature'] }
  }
  return base
}

// Minimal test-only builder for constructing native `effectProgram` objects
// in unit tests that still pass simple instruction descriptors.
export function compiled(instruction: Record<string, any>): any {
  if (!isPlain(instruction)) return instruction
  if (instruction.type === 'effectProgram') return stripClause(instruction)

  const { type, ...rest } = instruction
  switch (type) {
    case 'gainLife': {
      const players = playerRef(instruction.seatId)
      return {
        type: 'effectProgram',
        label: 'Gain life.',
        ...(instruction.seatId === 'targetSeat' ? { targetSeatId: 'targetSeat' } : {}),
        program: [
          { do: 'require', condition: { playerExists: players }, error: 'The target player cannot gain life right now.' },
          { op: 'gainLife', players, amount: instruction.amount },
        ],
      }
    }
    case 'drawCards': {
      const players = playerRef(instruction.seatId)
      const drawStep = { op: 'draw', players, amount: countExpr(instruction.count) }
      const program = instruction.condition?.type === 'emptyHandAtTurnStart'
        ? [{ do: 'if', condition: { all: [{ playerExists: 'you' }, { fact: 'handEmptyAtTurnStart' }] }, then: [drawStep] }]
        : [drawStep]
      return { type: 'effectProgram', label: 'Draw cards.', program }
    }
    case 'addCounter': {
      const isSource = instruction.targetCardId === 'sourceCard'
      const step: Record<string, any> = {
        op: 'addCounters',
        objects: isSource ? { source: true } : { card: { slot: 'targetCardId' } },
        counterType: instruction.counterType,
        amount: instruction.amount,
        ...(instruction.reportRemaining ? { reportRemaining: true } : {}),
      }
      return {
        type: 'effectProgram',
        label: 'Put counters.',
        ...(!isSource ? { targetCardId: instruction.targetCardId } : {}),
        program: [step],
      }
    }
    case 'dealDamage': {
      const amount = countExpr(instruction.amount)
      const isTargetPlaceholder = instruction.targetCardId === 'targetCard' || instruction.targetSeatId === 'targetSeat'
      if (isTargetPlaceholder) {
        const targets: any[] = []
        if (instruction.targetCardId === 'targetCard') targets.push({ cardId: 'targetCard' })
        if (instruction.targetSeatId === 'targetSeat') targets.push({ seatId: 'targetSeat' })
        return {
          ...rest,
          type: 'effectProgram',
          targets,
          program: [{
            op: 'dealDamage',
            amount,
            ...(instruction.sourceCardId !== undefined ? { sourceCardId: instruction.sourceCardId } : {}),
            ...(instruction.targetCardId !== undefined ? { targetCardId: { slot: 'targetCardId' }, targetSeatId: { slot: 'targetSeatId' } }
              : { targetSeatId: { slot: 'targetSeatId' } }),
          }],
        }
      }
      return {
        ...rest,
        type: 'effectProgram',
        targeted: false,
        program: [{
          op: 'dealDamage',
          amount,
          ...(instruction.sourceCardId !== undefined ? { sourceCardId: instruction.sourceCardId } : {}),
          ...(instruction.targetCardId !== undefined ? { targetCardId: instruction.targetCardId } : {}),
          ...(instruction.targetSeatId !== undefined ? { targetSeatId: instruction.targetSeatId } : {}),
        }],
      }
    }
    case 'dealDamageToEachOpponent':
      return {
        ...rest,
        type: 'effectProgram',
        program: [{
          do: 'forEach',
          players: { set: 'opponents' },
          bind: 'opponent',
          body: [{ op: 'dealDamage', amount: instruction.amount, targetSeatId: { binding: 'opponent' } }],
        }],
      }
    case 'loseLife': {
      const isPlaceholder = instruction.targetSeatId === 'targetSeat'
      return {
        ...rest,
        type: 'effectProgram',
        ...(isPlaceholder ? { targets: [{ seatId: 'targetSeat' }] } : {}),
        program: [{
          op: 'loseLife',
          players: isPlaceholder ? { seat: { slot: 'targetSeatId' } } : playerRef(instruction.targetSeatId ?? instruction.seatId),
          amount: instruction.amount,
          failSilently: true,
        }],
      }
    }
    case 'loseLifeEachOpponent':
      return {
        ...rest,
        type: 'effectProgram',
        program: [{ op: 'loseLife', players: 'opponents', amount: instruction.amount, error: 'An opponent cannot lose that much life.' }],
      }
    case 'millCards': {
      const players = playerRef(instruction.seatId)
      return {
        type: 'effectProgram',
        label: 'Mill cards.',
        program: [
          { do: 'require', condition: { playerExists: players }, error: 'The player milling cards is no longer in the game.' },
          {
            op: 'mill',
            players,
            amount: instruction.count,
            error: 'The player library or graveyard is unavailable.',
            ...(instruction.eventCardOrder !== undefined ? { eventCardOrder: instruction.eventCardOrder } : {}),
            ...(instruction.reportAmount !== undefined ? { reportAmount: instruction.reportAmount } : {}),
          },
        ],
      }
    }
    case 'destroyPermanent': {
      const where = targetFilterWhere(instruction.targetFilter, instruction.requireCreature)
      return {
        ...rest,
        type: 'effectProgram',
        targeted: false,
        program: [{ op: 'destroy', objects: { card: instruction.targetCardId, ...(where ? { where } : {}) } }],
      }
    }
    case 'destroyCreature':
      return {
        ...rest,
        type: 'effectProgram',
        targeted: false,
        program: [{ op: 'destroy', objects: { card: instruction.targetCardId }, creaturesOnly: true }],
      }
    case 'returnPermanent':
      return {
        ...rest,
        type: 'effectProgram',
        targeted: false,
        program: [{ op: 'move', objects: { card: instruction.targetCardId }, to: 'hand' }],
      }
    case 'counterStackObject':
      return {
        ...rest,
        type: 'effectProgram',
        program: [{
          op: 'counter',
          stackObject: instruction.stackObjectId === 'targetSpell' ? { slot: 'stackObjectId' } : instruction.stackObjectId,
        }],
      }
    case 'addMana':
      return {
        type: 'effectProgram',
        ...(instruction.seatId === 'eventSeat' ? { seatId: 'eventSeat' } : {}),
        mana: rest,
        program: [{ op: 'addMana', fromMana: true }],
      }
    case 'createTokens':
      return {
        ...rest,
        type: 'effectProgram',
        program: [{ op: 'createTokens', fromInstruction: true, amount: { slot: 'count' } }],
      }
    case 'searchLibraryForCard':
      return {
        ...rest,
        type: 'effectProgram',
        program: [{ op: 'searchLibrary', fromInstruction: true }],
      }
    case 'scry':
      return {
        ...rest,
        type: 'effectProgram',
        program: [{ op: 'inspectLibrary', mode: 'scry', player: playerRef(instruction.seatId), count: countExpr(instruction.count) }],
      }
    case 'explore':
      return {
        ...rest,
        type: 'effectProgram',
        program: [{
          op: 'inspectLibrary',
          mode: 'explore',
          player: playerRef(instruction.seatId),
          ...(typeof instruction.targetCardId === 'string' && instruction.targetCardId !== 'sourceCard'
            ? { creatureCardId: instruction.targetCardId }
            : { creature: { source: true } }),
        }],
      }
    default:
      throw new Error(`compiled(): unsupported test instruction type "${String(type)}" — use a native effectProgram directly.`)
  }
}

// A definition's instruction as it sits on the stack once casting or
// activation filled its placeholders: the compiled program with `fills`
// (for example { targetCardId: card.id }) in its slot fields.
export function onStack(instruction: Record<string, unknown>, fills: Record<string, unknown>): any {
  return { ...compiled(instruction), ...fills }
}

// Whether an instruction is a compiled draw (optionally of a fixed count).
export function isDraw(instruction: any, count?: unknown): boolean {
  if (instruction?.type !== 'effectProgram') return false
  const draws: any[] = []
  const walk = (value: any) => {
    if (Array.isArray(value)) value.forEach(walk)
    else if (value && typeof value === 'object') {
      if (value.op === 'draw') draws.push(value)
      Object.values(value).forEach(walk)
    }
  }
  walk(instruction.program)
  return draws.some((draw) => count === undefined || draw.amount === count)
}

// Instructions as they run (strips `clause` metadata for comparison).
export function asExecuted(instructions: unknown): any {
  if (Array.isArray(instructions)) return instructions.map((entry) => stripClause(compiled(entry)))
  return stripClause(compiled(instructions as any))
}

// Whether a compiled instruction uses the given primitive (optionally with a
// fixed amount).
export function isOp(instruction: any, op: string, amount?: unknown): boolean {
  if (instruction?.type !== 'effectProgram') return false
  const found: any[] = []
  const walk = (value: any) => {
    if (Array.isArray(value)) value.forEach(walk)
    else if (value && typeof value === 'object') {
      if (value.op === op) found.push(value)
      Object.values(value).forEach(walk)
    }
  }
  walk(instruction.program)
  return found.some((step) => amount === undefined || step.amount === amount)
}

function subsetEquals(actual: any, expected: any): boolean {
  if (isAsymmetric(expected)) return expected.asymmetricMatch(actual)
  if (Array.isArray(expected)) {
    return Array.isArray(actual) && actual.length === expected.length
      && expected.every((entry, index) => subsetEquals(actual[index], entry))
  }
  if (isPlain(expected)) {
    return isPlain(actual) && Object.entries(expected)
      .every(([key, value]) => value === undefined || subsetEquals(actual[key], value))
  }
  return Object.is(actual, expected)
}

function filledProgram(instruction: any, self: unknown): unknown {
  const fill = (value: any): any => {
    if (Array.isArray(value)) return value.map(fill)
    if (isPlain(value)) {
      const keys = Object.keys(value)
      if (keys.length === 1 && typeof value.slot === 'string') return fill(instruction[value.slot])
      return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, fill(entry)]))
    }
    return value === 'you' && Number.isSafeInteger(self) ? { seat: self } : value
  }
  return fill(instruction.program)
}

function collectSteps(program: unknown): any[] {
  const steps: any[] = []
  const walk = (value: any) => {
    if (Array.isArray(value)) value.forEach(walk)
    else if (isPlain(value)) {
      if (typeof value.op === 'string' || typeof value.do === 'string') steps.push(value)
      Object.values(value).forEach(walk)
    }
  }
  walk(program)
  return steps
}

// Native effectProgram primitive(s) corresponding to each legacy instruction type.
const COMPILED_OPS: Record<string, { op?: string; do?: string; mode?: string; to?: string }> = {
  addCounter: { op: 'addCounters' },
  addPlusOneCounters: { op: 'addCounters' },
  addPlusOneCountersToTarget: { op: 'addCounters' },
  drawCards: { op: 'draw' },
  gainLife: { op: 'gainLife' },
  loseLife: { op: 'loseLife' },
  loseLifeEachOpponent: { op: 'loseLife' },
  millCards: { op: 'mill' },
  dealDamage: { op: 'dealDamage' },
  dealDamageToEachOpponent: { op: 'dealDamage' },
  dealDamageToAllCreatures: { op: 'dealDamage' },
  addContinuousEffect: { op: 'modify' },
  scry: { op: 'inspectLibrary', mode: 'scry' },
  surveil: { op: 'inspectLibrary', mode: 'surveil' },
  explore: { op: 'inspectLibrary', mode: 'explore' },
  tapPermanent: { op: 'tap' },
  untapPermanent: { op: 'untap' },
  destroyPermanent: { op: 'destroy' },
  destroyCreature: { op: 'destroy' },
  destroyAllCreatures: { op: 'destroy' },
  exilePermanent: { op: 'move', to: 'exile' },
  exileCreature: { op: 'move', to: 'exile' },
  returnPermanent: { op: 'move', to: 'hand' },
  createTokens: { op: 'createTokens' },
  searchLibraryForCard: { op: 'searchLibrary' },
  returnCardFromGraveyardToHand: { op: 'returnGraveyardCardToHand' },
  goadTargetCreature: { op: 'combatRequirement' },
  lookAtTopCardsForCardTypeChoice: { do: 'chooseObjects' },
}

// The mana an "Add ..." instruction describes: a compiled program's `mana`
// data, or a legacy `addMana` instruction itself.
export function manaOf(instruction: any): any {
  return instruction?.mana ?? (instruction?.type === 'addMana' ? instruction : undefined)
}

// Placeholders a compiled program reads through slots or references.
const PLACEHOLDER_VALUES = new Set<unknown>(['controller', 'sourceCard', 'targetCard', 'secondTargetCard', 'targetSeat',
  'eventSeat', 'eventCard', 'eventTargetSeat', 'eventDefenderSeat', 'eventTargetCard', 'attachedCreature', 'attachedToSource'])

export function legacy(expected: Record<string, any>): any {
  const self = Number.isSafeInteger(expected.seatId) ? expected.seatId : undefined
  return {
    asymmetricMatch(actual: any) {
      if (actual?.type === expected.type) return subsetEquals(actual, expected)
      if (actual?.type !== 'effectProgram') return false
      // A compiled "Add ..." instruction carries its description as `mana`.
      if (expected.type === 'addMana') {
        const { type: _type, ...fields } = expected
        return actual.mana !== undefined && subsetEquals(actual.mana, fields)
      }
      // Check that the program contains the expected primitive (and mode/destination when applicable).
      const spec = COMPILED_OPS[expected.type]
      if (!spec) return false
      const filled = filledProgram(actual, self)
      const steps = collectSteps(filled)
      const matchingStep = steps.find((step) =>
        (spec.op ? step.op === spec.op : true)
        && (spec.do ? step.do === spec.do : true)
        && (spec.mode ? step.mode === spec.mode : true)
        && (spec.to ? step.to === spec.to : true),
      )
      if (!matchingStep) return false

      // If the program carries top-level clause metadata matching all expected fields, accept.
      if (subsetEquals(actual, { ...expected, type: 'effectProgram' })) return true

      // Otherwise verify every expected field/value appears in the filled program or top-level fields.
      const values = new Set<string>()
      const subObjects: any[] = []
      const collect = (value: unknown) => {
        values.add(JSON.stringify(value))
        if (Array.isArray(value)) value.forEach(collect)
        else if (isPlain(value)) {
          subObjects.push(value)
          Object.values(value).forEach(collect)
        }
      }
      collect(filled)
      collect(Object.fromEntries(Object.entries(actual).filter(([key]) => key !== 'program')))
      return Object.entries(expected).every(([key, value]) => {
        if (key === 'type' || value === undefined || PLACEHOLDER_VALUES.has(value)) return true
        if (actual[key] !== undefined && subsetEquals(actual[key], value)) return true
        if (values.has(JSON.stringify(value))) return true
        const mapped = key === 'amount' || key === 'count' ? countExpr(value) : value
        if (mapped !== value && (values.has(JSON.stringify(mapped))
          || subObjects.some((candidate) => subsetEquals(candidate, mapped)))) return true
        if (isPlain(value) || isAsymmetric(value)) {
          return subObjects.some((candidate) => subsetEquals(candidate, value))
        }
        return false
      })
    },
    toString: () => 'legacy',
    toAsymmetricMatcher: () => `legacy(${JSON.stringify(expected)})`,
  }
}

// An "as this enters, choose ..." program that records the choice in `field`.
export function entryChoice(field: string): any {
  return expect.objectContaining({ type: 'effectProgram',
    program: expect.arrayContaining([expect.objectContaining({ op: 'recordEntryChoice', field })]) })
}

// A program attaching the source Equipment to the creature you control.
export function attachTo(cardId: string): any {
  return { type: 'effectProgram', program: [{ op: 'attach', equipment: { source: true, where: { controller: 'you', typeLineHas: 'Equipment' } },
    to: { card: cardId, where: { allOf: [{ types: ['Creature'] }, { controller: 'you' }] } } }] }
}

// A program that animates a permanent (`objects`: its card or the source).
export function animated(fields: Record<string, unknown> = {}): any {
  return expect.objectContaining({ type: 'effectProgram',
    program: expect.arrayContaining([expect.objectContaining({ op: 'animate', ...fields })]) })
}
