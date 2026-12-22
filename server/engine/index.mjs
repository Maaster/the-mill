// Entry points connecting the effect engine to the legacy stack.
//
// Legacy resolution calls `executeLegacyInstruction` for instruction types in
// the lowering registry. When a program needs a player decision, its
// continuation is stored on the instruction (`effectContinuation`) and an
// `effect-decision` pending choice is opened; the choice handler stores the
// answer and resolution re-runs the instruction, which resumes the program.

import { randomUUID } from 'node:crypto'
import { recordAbilityResolutionThisTurn } from './domains/multiface-and-rooms.mjs'
import { DECISION, canDeclineCastOffer, manaPaymentWays, parseAnswer } from './decisions.mjs'
import {
  createContinuation,
  isDeeplyFrozen,
  runContinuation,
  validateContinuation,
  validateProgram,
} from './interpreter.mjs'
import { TARGET_SLOTS, UNFILLED_PLACEHOLDERS, arrayOf, boolean, isSlotReference, literal, object, optional, string } from './schema.mjs'
import { validateFilteredCardName } from './card-name-filters.mjs'
import { OBJECT_FILTER, PLAYER_FILTER, matchesObject } from './filters.mjs'
import { CONDITION, QUANTITY, evaluateCondition, evaluateQuantity } from './quantities.mjs'
import { findBattlefieldCard, registerEngineStatics } from '../rules-characteristics.mjs'
import { doesBattlefieldProhibitLifePaymentForCosts } from '../card-rules.mjs'
import { getManaPayment } from '../rules-mana.mjs'
import { preventionPrograms, registerEngineEffectSchemas } from '../rules-state.mjs'
import { getEffectiveMiracleOffer } from './domains/casting-and-spells.mjs'
import { diesReplacementPrograms } from './zone-replacements.mjs'
import { setLibraryEntryHistoryRecorder } from '../table/library-actions.mjs'
import { recordTurnHistory } from './turn-history.mjs'
import { LEFT_BATTLEFIELD_EVENTS } from './delayed.mjs'
import { startDrawProgramReplacement, wireDrawProgramRuns } from './draw-replacements.mjs'
import { payableLife } from './spell-cast-helpers.mjs'

// Let the characteristics and persistence code evaluate and validate
// engine-based static effects.
registerEngineStatics({ matchesObject, evaluateQuantity, evaluateCondition })
registerEngineEffectSchemas({ objectFilter: OBJECT_FILTER, quantity: QUANTITY, condition: CONDITION, startProcedure, getEffectiveMiracleOffer })
setLibraryEntryHistoryRecorder(recordTurnHistory)
wireDrawProgramRuns({ createContinuation, runContinuation, validateProgram, startProcedure, findBattlefieldCard })

export const EFFECT_DECISION_KIND = 'effect-decision'

// The open cast offer that lets this player cast this card from this source
// zone, or null.
export function matchEffectCastOffer(turnState, actorSeatId, sourceZone, cardId) {
  const pending = turnState?.pendingKeywordChoice
  const decision = pending?.kind === EFFECT_DECISION_KIND ? pending.decision : null
  if (decision?.type !== 'castOffer' || decision.chooserSeatId !== actorSeatId || decision.sourceZone !== sourceZone) return null
  return decision.options.find((option) => option.id === cardId) ?? null
}

// Answer a procedure's open cast offer with the card that was cast, and run
// the procedure on. Returns null when the open offer is not a procedure's.
export function answerProcedureCastOffer(seats, turnState, cardId, events = []) {
  const pending = turnState.pendingKeywordChoice
  const procedure = turnState.pendingProcedure
  const continuation = procedure?.continuation
  if (typeof pending?.procedureId !== 'string' || procedure?.id !== pending.procedureId || !continuation?.pending) {
    return null
  }
  continuation.answer = { type: 'castOffer', cardId }
  continuation.pending = null
  turnState.pendingKeywordChoice = null
  return runProcedure(seats, turnState, procedure, events)
}

// Answer the open cast offer with the card that was cast. Returns the id of
// the stack object whose effect made the offer, so its resolution can go on.
export function answerEffectCastOffer(turnState, cardId) {
  const pending = turnState.pendingKeywordChoice
  const stackObject = turnState.stack?.find((item) => item.id === pending?.stackObjectId)
  const continuation = stackObject?.instructions?.[pending.instructionIndex]?.effectContinuation
  if (!continuation?.pending) return null
  continuation.answer = { type: 'castOffer', cardId }
  continuation.pending = null
  turnState.pendingKeywordChoice = null
  return stackObject.id
}

// An instruction that carries its own effect program:
// { type: 'effectProgram', program: [...], targets?: [...], targetCardId?,
//   secondTargetCardId?, targetSeatId?, label?, bindings? }
// `bindings` seeds the program's bindings (used by delayed triggers).
// `targets` declares the targets in the stack's target-requirement shape
// (for example { cardId: 'targetCard', requireCreature: true }). The slot
// fields are filled by the normal casting and trigger code, and the program
// refers to them as { slot: 'targetCardId' }.
export const PROGRAM_INSTRUCTION_TYPE = 'effectProgram'

export { validateContinuation }

// Instruction types executed by the effect engine.
export function isEngineInstruction(type, instruction = undefined) {
  return type === PROGRAM_INSTRUCTION_TYPE
}

// Slot fields still holding their placeholder were not chosen (for example
// the player slot when "any target" chose a creature).
const UNFILLED = UNFILLED_PLACEHOLDERS

// The target slots a delayed trigger with its own targets fills when it triggers.
const OWN_TARGET_SLOTS = new Set(['targetCardId', 'targetSeatId', 'secondTargetCardId', 'targetCardIds', 'targetSeatIds', 'targetStackObjectId', 'dividedAmount', 'eventCardSnapshot'])
// P6.2B: event stack-object slots a delayed trigger fills from the triggering event when it fires (delayed.mjs).
const DELAYED_EVENT_SLOTS = new Set(['sourceStackObjectSnapshot', 'stackObjectId'])

const frozenSlotFreeCache = new WeakMap()

function hasSlotOrUndefined(value) {
  if (value === undefined) return true
  if (!value || typeof value !== 'object') return false
  if (isSlotReference(value)) return true
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) {
      if (hasSlotOrUndefined(value[i])) return true
    }
    return false
  }
  for (const key in value) {
    if (Object.prototype.hasOwnProperty.call(value, key) && hasSlotOrUndefined(value[key])) return true
  }
  return false
}

// An optional target left unchosen ("up to one target ..."), as the one object or player of a step: it names none (601.2c), so
// the step does nothing.
const unchosenTarget = (key, slot) => key === 'card' && /(?:^|[a-z])CardId$/i.test(slot) ? 'unchosen-target'
  : key === 'seat' && /(?:^|[a-z])SeatId$/i.test(slot) ? -1 : undefined
function substituteSlots(value, instruction, keepTargetSlots = false, keepDelayedEventSlots = false) {
  if (isSlotReference(value)) {
    if (keepTargetSlots && OWN_TARGET_SLOTS.has(value.slot)) return value
    if (keepDelayedEventSlots && DELAYED_EVENT_SLOTS.has(value.slot)) return value
    const filled = instruction[value.slot]
    // A value slot with a fallback: the filled number or quantity, or else
    // the fallback (the slot still holds its legacy placeholder).
    if (value.else !== undefined) {
      const usable = Number.isSafeInteger(filled)
        || filled !== null && typeof filled === 'object' && !Array.isArray(filled) && filled.kind === undefined
      return usable ? filled : substituteSlots(value.else, instruction, keepTargetSlots, keepDelayedEventSlots)
    }
    // B25: the unchosen side of a spell-or-permanent target names no object (its step does nothing).
    if (value.unchosen !== undefined) return UNFILLED.has(filled) || filled === undefined ? 'unchosen-target' : filled
    return UNFILLED.has(filled) ? undefined : filled
  }
  if (Array.isArray(value)) {
    return value
      .map((entry) => substituteSlots(entry, instruction, keepTargetSlots, keepDelayedEventSlots))
      .filter((entry) => entry !== undefined && entry !== null)
  }
  if (value && typeof value === 'object') {
    // A delayed trigger with its own targets fills its program's target slots
    // from them when it triggers ("when you do, return another target card");
    // its other slots (a damage source) are filled now.
    const ownTargets = ['delayedTrigger', 'reflexiveTrigger'].includes(value.do) && Array.isArray(value.targets)
    const isDelayed = value.do === 'delayedTrigger'
    // QB2: the triggered abilities a grantTriggers step grants fill their own
    // slots ("that much" damage) when they trigger.
    // AG1: so do granted activated abilities, and the abilities a copy has besides (BC1).
    // B25: a modal reflexive trigger's modes fill their own slots when it triggers (engine/b25-targeting-modal.mjs).
    const ownSlots = ['grantTriggers', 'grantStackSpellTrigger', 'createAttachedAuraToken'].includes(value.op) ? ['triggers']
      : ['grantActivated', 'grantEmblemWithActivated'].includes(value.op) ? ['abilities']
      : ['becomeCopy', 'createTokenCopy', 'createTokens'].includes(value.op) ? ['addTriggers', 'addActivated']
      : value.op === 'mark' && value.data && (Array.isArray(value.data.addActivated) || Array.isArray(value.data.addTriggers)) ? ['data']
      : value.op === 'modify' && value.effect?.operation?.type === 'grantAbilities' ? ['effect']
      : value.do === 'reflexiveTrigger' && Array.isArray(value.modes) ? ['modes'] : []
    const isPlayerOrController = Object.hasOwn(value, 'card') && Object.hasOwn(value, 'seat')
    return Object.fromEntries(Object.entries(value)
      .map(([key, entry]) => [key, ownSlots.includes(key) ? entry
        : substituteSlots(entry, instruction, keepTargetSlots || (ownTargets && key === 'program'), keepDelayedEventSlots || (isDelayed && key === 'program'))
          ?? (!isPlayerOrController && isSlotReference(entry) && entry.else === undefined ? unchosenTarget(key, entry.slot) : undefined)])
      .filter(([, entry]) => entry !== undefined))
  }
  return value
}

// Clause types whose `optionalAction` flag means "you may": the clause's
// program asks the controller first (a `may` step choosing between the
// 'do' and 'decline' forms).
export const OPTIONAL_ACTION_TYPES = new Set(['destroyPermanent', 'destroyCreature',
  'createTokens'])

const TARGET_FIELD = /^(?:cardId|seatId|stackObjectId|zone|minTargets|maxTargets|differentNames|differentManaValues|differentCardTypes|equalToughness|targetGroup|xTargets|divideAmount|divideUpTo|divideAmongUpTo|onePerController|differentControllers|mutualController|sameController|exactTargetsCount|maxTotalManaValue|maxTotalPower|maxManaValueWatcher|kickedTargets|kickedMinTargets|opponentChooses|randomTarget|require[A-Z][A-Za-z]*|excludeSourceCard|excludeCardId|excludeCardIdField|excludeEventCard|excludeEventController|excludeSeatId|excludeEnchantedPlayer|mentorSourceCardId|sourcePowerAtTrigger)$/

function validTargetDeclaration(target) {
  if (!target || typeof target !== 'object' || Array.isArray(target)) return false
  if (target.cardId !== 'targetCard' && target.cardId !== 'secondTargetCard' && target.cardId !== 'thirdTargetCard' && target.cardId !== 'fourthTargetCard' && target.cardId !== 'fifthTargetCard'
    && target.seatId !== 'targetSeat' && target.seatId !== 'secondTargetSeat' && target.seatId !== 'thirdTargetSeat'
        && target.stackObjectId !== 'targetStackObjectId') {
    return false
  }
  return Object.entries(target).every(([key, value]) => (key === 'where' || key === 'graveyardWhere' || key === 'exileWhere' || key === 'battlefieldWhere') && OBJECT_FILTER.check(value, key) === null
    || key === 'playerWhere' && PLAYER_FILTER.check(value, 'playerWhere') === null
    || key === 'playerWhereAtActivationOnly' && value === true
    // B26: a total mana value cap counted as the targets are chosen.
    || key === 'maxTotalManaValueCount' && QUANTITY.check(value, key) === null
    // B26: a player target judged against the player who chooses it (engine/b26-loops-divided-choosers.mjs).
    || key === 'requireChooserCondition' && value !== null && typeof value === 'object' && !Array.isArray(value) && CONDITION.check(value, key) === null
    // B25: a spell-or-permanent target's spell side (engine/b25-targeting-modal.mjs).
    || key === 'orSpell' && value !== null && typeof value === 'object' && !Array.isArray(value)
      && validTargetDeclaration({ ...value, stackObjectId: 'targetStackObjectId' })
    // UX1: "up to X target ...", X a quantity counted as the targets are chosen.
    || key === 'maxTargetsCount' && QUANTITY.check(value, key) === null
    // A6C: dynamic divided amount (X damage / counters / prevention divided as you choose).
    || key === 'divideAmount' && value !== null && typeof value === 'object' && !Array.isArray(value) && QUANTITY.check(value, key) === null
    || TARGET_FIELD.test(key)
    && ['string', 'number', 'boolean'].includes(typeof value)
    || TARGET_FIELD.test(key) && Array.isArray(value) && value.length <= 20
      && value.every((entry) => typeof entry === 'string' && entry.length <= 40))
}

// Shape check for an `effectProgram` instruction (definition or resolved).
export function validProgramInstruction(instruction) {
  if (validateProgram(instruction.program) !== null) return false
  if (instruction.targets !== undefined
    && !(Array.isArray(instruction.targets) && instruction.targets.length <= 8
      && instruction.targets.every(validTargetDeclaration))) return false
  if (instruction.label !== undefined
    && !(typeof instruction.label === 'string' && instruction.label.length <= 200)) return false
  if (instruction.bindings !== undefined && (!instruction.bindings || typeof instruction.bindings !== 'object'
    || Array.isArray(instruction.bindings) || JSON.stringify(instruction.bindings).length > 20000)) return false
  if (instruction.targetCardIds !== undefined && instruction.targetCardIds !== 'targetCards'
    && !(Array.isArray(instruction.targetCardIds) && instruction.targetCardIds.length <= 100
      && instruction.targetCardIds.every((id) => typeof id === 'string' && id.length <= 64))) return false
  if (instruction.dividedAmount !== undefined
    && !(Number.isSafeInteger(instruction.dividedAmount) && instruction.dividedAmount >= 1 && instruction.dividedAmount <= 999)) return false
  if (instruction.targetSeatIds !== undefined && instruction.targetSeatIds !== 'targetSeats'
    && !(Array.isArray(instruction.targetSeatIds) && instruction.targetSeatIds.length <= 8
      && instruction.targetSeatIds.every(Number.isSafeInteger))) return false
  return TARGET_SLOTS.every((slot) => instruction[slot] === undefined
    // A clause's own player or damage-source field: a seat or card id, or a
    // placeholder (filled or kept for the code reading the instruction).
    || slot === 'seatId' && (Number.isSafeInteger(instruction.seatId)
      || typeof instruction.seatId === 'string' && instruction.seatId.length <= 64)
    || slot === 'sourceCardId' && (instruction.sourceCardId === null
      || typeof instruction.sourceCardId === 'string' && instruction.sourceCardId.length <= 64)
    || (slot === 'targetSeatId' || slot === 'secondTargetSeatId' || slot === 'eventSeatId' || slot === 'defendingSeatId'
      ? Number.isSafeInteger(instruction[slot])
        || ['targetSeat', 'secondTargetSeat', 'thirdTargetSeat', 'eventSeat', 'eventDefenderSeat', 'eventTargetSeat', 'eventDestroyerSeat', 'targetController']
          .includes(instruction[slot])
      : typeof instruction[slot] === 'string' && instruction[slot].length <= (slot === 'eventCardName' ? 200 : 64)))
}

function annotateDecisionLegality(seats, turnState, decision) {
  if (decision?.type === 'castOffer' && decision.mustCast === true) {
    decision.canDeclineMustCast = canDeclineCastOffer(seats, turnState, decision)
  }
  return decision
}

function normalizeDecisionChooserSeatId(seats, turnState, decision, fallbackSeatId) {
  if (!decision || typeof decision !== 'object') return fallbackSeatId
  const anyClaimed = Array.isArray(seats) && seats.some((s) => Boolean(s?.resumeToken))
  const isLiveParticipant = (sid) =>
    Number.isSafeInteger(sid)
    && Array.isArray(seats)
    && seats.some((s) => s && s.id === sid && !s.isEliminated && (!anyClaimed || Boolean(s.resumeToken)))
  const raw = decision.chooserSeatId
  if (isLiveParticipant(raw)) return raw
  const fb = isLiveParticipant(fallbackSeatId)
    ? fallbackSeatId
    : (seats?.find((s) => isLiveParticipant(s?.id))?.id ?? 1)
  decision.chooserSeatId = fb
  return fb
}

function openDecision(seats, turnState, stackObject, instructionIndex, decision) {
  const chooserSeatId = normalizeDecisionChooserSeatId(
    seats,
    turnState,
    decision,
    stackObject?.controllerSeatId ?? turnState?.activeSeatId,
  )
  annotateDecisionLegality(seats, turnState, decision)
  turnState.pendingKeywordChoice = {
    // A string literal, so the pending-choice contract test can see it.
    kind: 'effect-decision',
    chooserSeatId,
    stackObjectId: stackObject.id,
    sourceCardId: stackObject.sourceCardId,
    sourceCardName: stackObject.cardSnapshot?.name ?? stackObject.label,
    instructionIndex,
    decision,
  }
  turnState.prioritySeatId = null
  turnState.passedPrioritySeatIds = []
}

// Execute a lowered legacy instruction. Returns an error message or null,
// matching `executeRuleInstruction`. `resumable` is true only when the
// instruction belongs to the stack object being resolved, so resolution can
// stop and continue later. `rulesHelpers` are legacy rules functions the
// engine cannot import (it would be an import cycle); marks read them from
// the context until they move to a shared module.
export function executeLegacyInstruction(seats, turnState, stackObject, instruction, events, resumable,
  rulesHelpers = {}) {
  let continuation = instruction.effectContinuation
  if (!continuation) {
    if (stackObject?.kind === 'triggeredAbility') recordAbilityResolutionThisTurn(turnState, stackObject)
    let slotFree = false
    if (Array.isArray(instruction.program) && Object.isFrozen(instruction.program)) {
      slotFree = frozenSlotFreeCache.get(instruction.program)
      if (slotFree === undefined) {
        slotFree = isDeeplyFrozen(instruction.program) && !hasSlotOrUndefined(instruction.program)
        frozenSlotFreeCache.set(instruction.program, slotFree)
      }
    }
    const program = slotFree ? instruction.program : substituteSlots(instruction.program, instruction)
    const error = validateProgram(program)
    if (error) return `This effect could not be resolved (${error}).`
    continuation = createContinuation(program, { validated: true })
    if (instruction.type === PROGRAM_INSTRUCTION_TYPE && instruction.bindings) {
      continuation.bindings = structuredClone(instruction.bindings)
    }
    // A card name chosen when the ability was activated is the binding
    // `chosenCardName`, as a chooseName step would bind it.
    if (instruction.type === PROGRAM_INSTRUCTION_TYPE && typeof stackObject?.chosenCardName === 'string'
      && stackObject.chosenCardName.length > 0) {
      continuation.bindings.chosenCardName ??= { value: stackObject.chosenCardName }
    }
  } else if (continuation.pending) {
    return 'Make the pending effect decision before resolving this effect.'
  }
  const result = runContinuation({ seats, turnState, stackObject, events, legacyInstruction: instruction, rulesHelpers,
    resumable: resumable && (stackObject?.instructions?.includes(instruction) ?? false) }, continuation)
  if (result.status === 'waiting') {
    const instructionIndex = stackObject?.instructions?.indexOf(instruction) ?? -1
    if (!resumable || instructionIndex < 0) {
      delete instruction.effectContinuation
      // Outside stack resolution the rest of the effect becomes a procedure:
      // the player decides, and the effect goes on when they answer.
      if (turnState.pendingKeywordChoice || turnState.pendingProcedure
        || !Number.isSafeInteger(stackObject?.controllerSeatId)) {
        return 'This effect needs a player decision that cannot be made here.'
      }
      parkProcedure(seats, turnState, { id: randomUUID(), kind: 'effect', controllerSeatId: stackObject.controllerSeatId,
        ...(typeof stackObject.sourceCardId === 'string' ? { sourceCardId: stackObject.sourceCardId } : {}),
        label: String(stackObject.cardSnapshot?.name ?? stackObject.label ?? 'Effect').slice(0, 120),
        continuation }, result.decision)
      return null
    }
    instruction.effectContinuation = continuation
    openDecision(seats, turnState, stackObject, instructionIndex, result.decision)
    return null
  }
  delete instruction.effectContinuation
  // A step opened a legacy pending choice; the rest of the program resumes as
  // the stack object's next instruction, with the bindings so far.
  if (result.status === 'done' && result.halted && stackObject && resumable) {
    stackObject.resumeAfterHalt = { ...instruction, type: PROGRAM_INSTRUCTION_TYPE, program: continuation.frames[0].steps,
      bindings: structuredClone(continuation.bindings ?? {}), effectContinuation: structuredClone(continuation) }
  }
  return result.status === 'error' ? result.error : null
}

// Apply a submitted answer to a pending effect decision. Returns
// { ok: true } or { ok: false, error }. `seats` is needed to check that a
// mana payment is affordable when the player answers "pay".
// `getLocalLandCardName` (name -> land name or undefined) lets a card-name
// decision refuse land names.
export function answerEffectDecision(turnState, stackObject, pending, actorSeatId, choice, seats = [],
  getLocalLandCardName = undefined) {
  const instruction = stackObject?.instructions?.[pending.instructionIndex]
  const continuation = instruction?.effectContinuation
  if (!continuation?.pending || pending.chooserSeatId !== actorSeatId
    || JSON.stringify(continuation.pending) !== JSON.stringify(pending.decision)) {
    return { ok: false, error: 'This effect decision is no longer available.' }
  }
  return applyAnswer(turnState, continuation, choice, seats, getLocalLandCardName)
}

// Check a submitted answer against the continuation's open decision and
// store it for the continuation to resume with.
function applyAnswer(turnState, continuation, choice, seats, getLocalLandCardName) {
  const parsed = parseAnswer(continuation.pending, choice, { seats, turnState })
  if (parsed.error) return { ok: false, error: parsed.error }
  if (parsed.answer.type === 'payCost' && parsed.answer.value !== 'decline') {
    const payer = seats.find((seat) => seat.id === continuation.pending.chooserSeatId && !seat.isEliminated)
    const payRestrictions = continuation.pending.cumulativeUpkeep === true ? 'cumulative-upkeep' : undefined
    const canPayLife = Boolean(payer) && !doesBattlefieldProhibitLifePaymentForCosts(seats)
    const maxLife = canPayLife ? payableLife(seats, turnState, payer) : 0
    const ways = payer ? manaPaymentWays(continuation.pending.mana,
      (mana, life = 0) => (life <= 0 || (canPayLife && payer.lifeTotal >= life && maxLife >= life))
        && Boolean(getManaPayment(payer, mana, payRestrictions, false, false, seats))) : []
    if (!ways.some((way) => parsed.answer.value === 'pay' || way.value === parsed.answer.value)) {
      return { ok: false, error: 'You no longer have enough mana to pay.' }
    }
  }
  if (parsed.answer.type === 'chooseName' && continuation.pending.nameKind === 'landName') {
    const landName = getLocalLandCardName?.(parsed.answer.value)
    if (typeof landName !== 'string' || !landName) {
      return { ok: false, error: 'Choose the exact name of a land card in the local card catalog.' }
    }
    parsed.answer.value = landName
  }
  if (parsed.answer.type === 'chooseName' && continuation.pending.excludeLandNames
    && typeof getLocalLandCardName?.(parsed.answer.value) === 'string') {
    return { ok: false, error: 'Choose the name of a nonland card.' }
  }
  if (parsed.answer.type === 'chooseName' && typeof continuation.pending.cardNameFilter === 'string') {
    const check = validateFilteredCardName(parsed.answer.value, continuation.pending.cardNameFilter)
    if (!check.ok) return { ok: false, error: check.error }
    parsed.answer.value = check.name
  }
  continuation.answer = parsed.answer
  continuation.pending = null
  turnState.pendingKeywordChoice = null
  return { ok: true }
}

// Persistence check for an `effect-decision` pending choice: a resolving
// effect's (stackObjectId and instructionIndex) or a procedure's (procedureId).
export function validEffectDecisionChoice(choice) {
  const owner = typeof choice.stackObjectId === 'string'
    ? Number.isSafeInteger(choice.instructionIndex) && choice.instructionIndex >= 0
    : typeof choice.procedureId === 'string' && choice.procedureId.length <= 64
  return owner
    && DECISION.check(choice.decision, 'decision') === null
    && choice.decision.chooserSeatId === choice.chooserSeatId
}

// Procedures: engine programs run for a rules procedure rather than a
// resolving object (the legend rule, the cleanup discard, ...). A procedure
// waiting for a decision is kept in `turnState.pendingProcedure`
// ({ id, kind, controllerSeatId, label, continuation }); its decision is an
// `effect-decision` choice with a `procedureId`. The caller finishes the
// procedure's rules work when it is done. A procedure that continues an
// effect (kind 'effect') also keeps the effect's `sourceCardId`. A procedure
// with a `stackObjectId` makes choices for that stack object as it is put on
// the stack (an opponent choosing its target), and runs with it.
function procedureObject(procedure, turnState) {
  if (typeof procedure.stackObjectId === 'string') {
    return turnState.stack?.find((item) => item.id === procedure.stackObjectId) ?? null
  }
  return { id: procedure.id, kind: 'procedure', controllerSeatId: procedure.controllerSeatId,
    sourceCardId: procedure.sourceCardId ?? null, label: procedure.label, cardSnapshot: { name: procedure.label },
    instructions: [] }
}

function parkProcedure(seats, turnState, procedure, decision) {
  const chooserSeatId = normalizeDecisionChooserSeatId(
    seats,
    turnState,
    decision,
    procedure?.controllerSeatId ?? turnState?.activeSeatId,
  )
  annotateDecisionLegality(seats, turnState, decision)
  turnState.pendingProcedure = procedure
  turnState.pendingKeywordChoice = {
    // A string literal, so the pending-choice contract test can see it.
    kind: 'effect-decision',
    chooserSeatId,
    procedureId: procedure.id,
    sourceCardName: procedure.label,
    instructionIndex: -1,
    decision,
  }
  turnState.prioritySeatId = null
  turnState.passedPrioritySeatIds = []
}

// Whether a stored delayed trigger's `while` condition holds now.
export function delayedTriggerHolds(seats, turnState, trigger) {
  if (!trigger.while) return true
  const stackObject = { id: trigger.id, kind: 'triggeredAbility', controllerSeatId: trigger.controllerSeatId,
    sourceCardId: trigger.sourceCardId ?? null, cardSnapshot: { name: trigger.sourceName }, instructions: [] }
  return evaluateCondition({ seats, turnState, stackObject, events: [], bindings: structuredClone(trigger.bindings ?? {}) },
    trigger.while) === true
}

// Legacy rules functions procedures need (registered by the rules modules,
// which the engine cannot import).
var procedureHelpers
var procedureCompletionHandlers
procedureHelpers ??= {}
procedureCompletionHandlers ??= new Map()
export function registerProcedureHelpers(helpers) {
  Object.assign((procedureHelpers ??= {}), helpers)
}

export function registerProcedureCompletionHandler(kind, handler) {
  if (typeof kind === 'string' && typeof handler === 'function') (procedureCompletionHandlers ??= new Map()).set(kind, handler)
}

export function completeProcedure(kind, seats, turnState, bindings, triggerDefinitions, events = []) {
  return procedureCompletionHandlers.get(kind)?.(seats, turnState, bindings, triggerDefinitions, events)
}

function runProcedure(seats, turnState, procedure, events) {
  const stackObject = procedureObject(procedure, turnState)
  if (!stackObject) {
    if (turnState.pendingProcedure?.id === procedure.id) delete turnState.pendingProcedure
    return { status: 'error', kind: procedure.kind, error: 'That ability is no longer on the stack.' }
  }
  const result = runContinuation({ seats, turnState, stackObject, events, resumable: true,
    rulesHelpers: procedureHelpers }, procedure.continuation)
  if (result.status === 'waiting') {
    delete procedure.halted
    parkProcedure(seats, turnState, procedure, result.decision)
    return { status: 'waiting', kind: procedure.kind }
  }
  if (result.status === 'done' && result.halted) {
    procedure.halted = true
    turnState.pendingProcedure = procedure
    return { status: 'halted', halted: true, kind: procedure.kind }
  }
  delete procedure.halted
  if (turnState.pendingProcedure?.id === procedure.id) delete turnState.pendingProcedure
  return { ...result, kind: procedure.kind }
}

// Resume a procedure that halted for a legacy pending choice (library search,
// scry/inspection) once that choice has been resolved.
export function resumeHaltedProcedure(seats, turnState, events = []) {
  const procedure = turnState?.pendingProcedure
  if (!procedure?.halted) return null
  delete procedure.halted
  return runProcedure(seats, turnState, procedure, events)
}

// B18: a 'dies' exile replacement's program ("instead exile it and create a 2/2 black Zombie creature token"), run as the
// creature is exiled: the card as `exiledCard`, the creature's last known power as `diedPower`.
diesReplacementPrograms.run = (seats, turnState, effect, exiledCard, power, events) => {
  startProcedure(seats, turnState, { kind: 'diesReplacement', controllerSeatId: effect.controllerSeatId, sourceCardId: effect.sourceCardId,
    ...(effect.sourceCardSnapshot ? { cardSnapshot: effect.sourceCardSnapshot } : {}),
    initialBindings: { exiledCard: [{ cardId: exiledCard.id, seatId: Number.isSafeInteger(exiledCard.ownerSeatId) ? exiledCard.ownerSeatId : effect.controllerSeatId }] },
    label: effect.operation.label ?? 'Exiled instead', program: [{ op: 'bindNumber', bind: 'diedPower', amount: power }, ...effect.operation.program] }, events)
}

// SH1: a damage replacement's program ("prevent that damage and ..."), run as the damage is replaced.
preventionPrograms.run = (seats, turnState, effect, event, events) => {
  // O12: damage to a player binds that player as `damagedPlayer` ("that player mills that many cards").
  const initialBindings = {
    ...(typeof event.sourceCardId === 'string' && seats.some((s) => (s.battlefieldCards ?? []).some((c) => c.id === event.sourceCardId))
      ? { damageSource: [{ cardId: event.sourceCardId }] } : {}),
    ...(typeof effect.savedTargetCardId === 'string' && seats.some((s) => (s.battlefieldCards ?? []).some((c) => c.id === effect.savedTargetCardId))
      ? { savedTarget: [{ cardId: effect.savedTargetCardId }] } : {}),
    ...(Number.isSafeInteger(effect.savedTargetSeatId) && seats.some((s) => s.id === effect.savedTargetSeatId && !s.isEliminated)
      ? { savedTargetPlayer: [{ seatId: effect.savedTargetSeatId }] } : {}),
  }
  const program = [
    { op: 'bindNumber', bind: 'prevented', amount: event.prevented },
    { op: 'bindNumber', bind: 'damageSourceIsCreature', amount: event.sourceIsCreature === true ? 1 : 0 },
    ...(typeof event.targetCardId === 'string'
      ? [{ do: 'forEach', objects: { card: event.targetCardId }, bind: 'damaged', body: effect.operation.program }]
      : Number.isSafeInteger(event.targetSeatId)
        ? [{ do: 'forEach', players: { seat: event.targetSeatId }, bind: 'damagedPlayer', body: effect.operation.program }]
        : effect.operation.program),
  ]
  const controller = event.sourceControllerSeatId
  startProcedure(seats, turnState, { kind: 'damageReplacement', controllerSeatId: effect.controllerSeatId, sourceCardId: effect.sourceCardId,
    ...(effect.sourceCardSnapshot ? { cardSnapshot: effect.sourceCardSnapshot } : {}),
    initialBindings,
    label: effect.operation.label ?? 'Prevented damage', program: Number.isSafeInteger(controller)
      ? [program[0], program[1], { do: 'forEach', players: { seat: controller }, bind: 'sourceController', body: program.slice(2) }] : program }, events)
}

// Start a procedure: { kind, controllerSeatId, label, program, sourceCardId?,
// stackObjectId?, cardSnapshot?, initialBindings? }.
// Returns { status: 'done' | 'waiting' | 'error', kind, error? }.
export function startProcedure(seats, turnState, spec, events = []) {
  const error = validateProgram(spec.program)
  if (error) return { status: 'error', kind: spec.kind, error: `The procedure could not run (${error}).` }
  const continuation = createContinuation(spec.program, { validated: true })
  if (spec.initialBindings && typeof spec.initialBindings === 'object') {
    Object.assign(continuation.bindings, spec.initialBindings)
  }
  const procedure = { id: randomUUID(), kind: spec.kind, controllerSeatId: spec.controllerSeatId,
    ...(typeof spec.sourceCardId === 'string' ? { sourceCardId: spec.sourceCardId.slice(0, 64) } : {}),
    ...(typeof spec.stackObjectId === 'string' ? { stackObjectId: spec.stackObjectId.slice(0, 64) } : {}),
    ...(spec.cardSnapshot ? { cardSnapshot: structuredClone(spec.cardSnapshot) } : {}),
    label: String(spec.label ?? 'Rules procedure').slice(0, 120), continuation }
  return runProcedure(seats, turnState, procedure, events)
}

// A draw that stopped for a replacement choice (Dredge, Ring of Ma'rûf; the
// `pendingDredgeChoice` of a draw) goes on as a procedure: the player chooses,
// then the rest of the cards are drawn.
export function startDrawReplacement(seats, turnState, replacement, label, events = []) {
  return startProcedure(seats, turnState, { kind: 'drawReplacement', controllerSeatId: replacement.seatId,
    ...(typeof replacement.sourceCardId === 'string' ? { sourceCardId: replacement.sourceCardId } : {}),
    label: replacement.replacementKind === 'ring-of-maruf' ? "Ring of Ma'rûf" : label,
    program: [{ op: 'draw', players: { seat: replacement.seatId }, amount: 0, replacement }] }, events)
}

// A draw outside the engine that stopped because several replacement effects
// apply in an order that matters (the draw step; rule 616.1) goes on as a
// procedure: the affected player orders them, then the draw finishes.
export function startDrawReplacementOrder(seats, turnState, pending, label, events = []) {
  const seatId = pending.event?.targetSeatId ?? pending.event?.seatId
  return startProcedure(seats, turnState, { kind: 'drawReplacement', controllerSeatId: seatId,
    ...(typeof pending.sourceCardId === 'string' ? { sourceCardId: pending.sourceCardId } : {}),
    label, program: [{ op: 'draw', players: { seat: seatId }, amount: 0, replacementOrder: pending }] }, events)
}

// A life-gain event outside the engine that stopped because several replacement
// effects apply in an order that matters (rule 616.1) goes on as a procedure:
// the affected player orders them, then the life gain finishes.
export function startLifeGainReplacementOrder(seats, turnState, pending, label, events = []) {
  const seatId = pending.event?.targetSeatId ?? pending.event?.seatId
  const amount = Math.max(0, pending.event?.amount ?? 0)
  return startProcedure(seats, turnState, { kind: 'lifeGainReplacement', controllerSeatId: seatId,
    ...(typeof pending.sourceCardId === 'string' ? { sourceCardId: pending.sourceCardId } : {}),
    label, program: [{ op: 'gainLife', players: { seat: seatId }, amount, replacementOrder: pending }] }, events)
}

// Answer the open procedure decision and run the procedure on.
export function answerProcedure(seats, turnState, pending, actorSeatId, choice, events = [],
  getLocalLandCardName = undefined) {
  const procedure = turnState.pendingProcedure
  const continuation = procedure?.continuation
  if (!procedure || procedure.id !== pending.procedureId || !continuation?.pending
    || pending.chooserSeatId !== actorSeatId
    || JSON.stringify(continuation.pending) !== JSON.stringify(pending.decision)) {
    return { ok: false, error: 'This decision is no longer available.' }
  }
  const answered = applyAnswer(turnState, continuation, choice, seats, getLocalLandCardName)
  if (!answered.ok) return answered
  const result = runProcedure(seats, turnState, procedure, events)
  if (result.status === 'error') return { ok: false, error: result.error }
  return { ok: true, status: result.status, kind: procedure.kind, controllerSeatId: procedure.controllerSeatId,
    ...(result.status === 'done' ? { bindings: structuredClone(procedure.continuation.bindings ?? {}) } : {}) }
}

// Persistence check for a stored procedure.
export function sanitizePendingProcedure(value, depth = 0) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || typeof value.id !== 'string' || value.id.length > 64
    || typeof value.kind !== 'string' || value.kind.length > 40 || !Number.isSafeInteger(value.controllerSeatId)
    || (value.sourceCardId !== undefined && (typeof value.sourceCardId !== 'string' || value.sourceCardId.length > 64))
    || (value.stackObjectId !== undefined && (typeof value.stackObjectId !== 'string' || value.stackObjectId.length > 64))
    || (value.halted !== undefined && typeof value.halted !== 'boolean')
    || typeof value.label !== 'string' || validateContinuation(value.continuation) !== null) return undefined
  if (value.manaAbilityResume !== undefined) {
    const resume = value.manaAbilityResume
    if (value.kind !== 'manaAbility' || depth > 0 || !resume || typeof resume !== 'object' || Array.isArray(resume)
      || !Number.isSafeInteger(resume.actorSeatId)
      || (resume.cardName !== undefined && (typeof resume.cardName !== 'string' || resume.cardName.length > 200))
      || (resume.manaResult !== undefined && (!resume.manaResult || typeof resume.manaResult !== 'object' || Array.isArray(resume.manaResult)))
      || !Array.isArray(resume.priorEvents) || resume.priorEvents.length > 200
      || (resume.hasLifeCost !== undefined && typeof resume.hasLifeCost !== 'boolean')) return undefined
    const outer = resume.savedOuter
    if (!outer || typeof outer !== 'object' || Array.isArray(outer)
      || (outer.prioritySeatId !== null && !Number.isSafeInteger(outer.prioritySeatId))
      || !Array.isArray(outer.passedPrioritySeatIds) || outer.passedPrioritySeatIds.length > 10
      || !outer.passedPrioritySeatIds.every(Number.isSafeInteger)) return undefined
    if (outer.pendingKeywordChoice !== null && outer.pendingKeywordChoice !== undefined) {
      const choice = outer.pendingKeywordChoice
      if (!choice || typeof choice !== 'object' || Array.isArray(choice)
        || !Number.isSafeInteger(choice.chooserSeatId)
        || typeof choice.kind !== 'string' || choice.kind.length > 64
        || (choice.kind === EFFECT_DECISION_KIND && !validEffectDecisionChoice(choice))) return undefined
    }
    if (outer.pendingProcedure !== null && outer.pendingProcedure !== undefined) {
      if (depth >= 1) return undefined
      const nested = sanitizePendingProcedure(outer.pendingProcedure, depth + 1)
      if (!nested) return undefined
      if (typeof outer.pendingKeywordChoice?.procedureId === 'string' && nested.id !== outer.pendingKeywordChoice.procedureId) {
        return undefined
      }
    }
  }
  return structuredClone(value)
}

// Persistence check for an instruction's stored continuation.
export function validInstructionContinuation(instruction) {
  if (instruction.effectContinuation === undefined) return true
  return isEngineInstruction(instruction.type, instruction)
    && validateContinuation(instruction.effectContinuation) === null
}

// Triggered abilities defined directly as engine programs.
export const TRIGGER_CONDITION = object({
  events: arrayOf(string({ maxLength: 60, pattern: /^[a-z][a-z-]{0,59}$/ }), { min: 1, max: 20 }),
  self: optional(boolean()),
  controller: optional(literal('you', 'opponent')),
  object: optional(OBJECT_FILTER),
})

export function isProgramTrigger(definition) {
  return Boolean(definition && typeof definition === 'object' && definition.when && definition.program)
}

export function validProgramTrigger(definition) {
  return TRIGGER_CONDITION.check(definition.when, 'when') === null
    && validateProgram(definition.program) === null
}

function triggerEventTypes(when) {
  return when.events.flatMap((type) => type === 'leaves-battlefield' ? LEFT_BATTLEFIELD_EVENTS : [type])
}

function matchesProgramTrigger(seats, turnState, definition, event) {
  const { when } = definition
  if (!triggerEventTypes(when).includes(event.type)) return false
  if (when.self === true && event.cardId !== definition.sourceCardId) return false
  if (when.controller === 'you' && event.seatId !== definition.controllerSeatId) return false
  if (when.controller === 'opponent'
    && (!Number.isSafeInteger(event.seatId) || event.seatId === definition.controllerSeatId)) return false
  if (when.object) {
    const found = typeof event.cardId === 'string' ? findBattlefieldCard(seats, event.cardId) : null
    const ctx = { seats, turnState, stackObject: { controllerSeatId: definition.controllerSeatId,
      sourceCardId: definition.sourceCardId }, bindings: {} }
    if (!found || !matchesObject(ctx, found.card, found.seat, when.object)) return false
  }
  return true
}

export function collectProgramTriggers(seats, turnState, events, definitions, orderIndex) {
  const pending = []
  for (const definition of definitions) {
    if (!validProgramTrigger(definition) || !orderIndex.has(definition.controllerSeatId)) continue
    for (const event of events) {
      if (!matchesProgramTrigger(seats, turnState, definition, event)) continue
      pending.push({
        kind: 'triggeredAbility',
        controllerSeatId: definition.controllerSeatId,
        sourceCardId: definition.sourceCardId ?? null,
        ...(definition.sourceCardSnapshot ? { cardSnapshot: definition.sourceCardSnapshot } : {}),
        ...(definition.targetKind ? { targetKind: definition.targetKind } : {}),
        label: definition.label ?? 'Triggered ability',
        instructions: [{
          type: 'effectProgram',
          ...(typeof definition.label === 'string' ? { label: definition.label } : {}),
          program: structuredClone(definition.program),
          ...(definition.targets ? {
            targets: structuredClone(definition.targets),
            ...(definition.targets.some((target) => target.cardId === 'targetCard') ? { targetCardId: 'targetCard' } : {}),
            ...(definition.targets.some((target) => target.seatId === 'targetSeat') ? { targetSeatId: 'targetSeat' } : {}),
          } : {}),
          ...(typeof event.cardId === 'string' ? { eventCardId: event.cardId } : {}),
          ...(Number.isSafeInteger(event.seatId) ? { eventSeatId: event.seatId } : {}),
        }],
        apnapIndex: orderIndex.get(definition.controllerSeatId),
      })
    }
  }
  return pending
}

export { collectDelayedTriggers, END_OF_COMBAT_STEP_EVENT, sanitizeDelayedTriggers } from './delayed.mjs'
export { startDrawProgramReplacement }
export { validateProgram }
export {
  toActivatedAbility, toReplacementEffects, toStaticEffects,
  validActivatedAbility, validReplacementAbility,
} from './abilities.mjs'
