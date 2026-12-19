import { randomUUID } from 'node:crypto'
import { deriveCardCharacteristics, evaluateSourceQuantity, findBattlefieldCard, hasCreatureSubtype, isCreature } from '../rules-characteristics.mjs'
import { attachEquipmentToTarget, findAvailableBattlefieldPosition } from '../rules-permanents.mjs'
import { createTokensForRules, replaceTokenCreation } from '../rules-state/rules-tokens.mjs'
import { QUANTITY, evaluateQuantity } from './quantities.mjs'
import { counterAddedEvent, amassArmySubtypeEffect } from './counter-helpers.mjs'
import { replacedCounterAmount } from '../rules-state/counter-replacements.mjs'
import { getCounterProperty, adjustPermanentCounter } from '../rules-state/rules-counters.mjs'
import { ENTRY_COUNTER_TYPES } from '../rules-state/rules-graveyard-returns.mjs'

// B26 (round 45): trigger target choosers (CR 603.3d / 115.1): a target of a triggered ability chosen by a
// player other than its controller ("target creature of their choice", "of defending player's choice",
// "of an opponent's choice"). The ability's controller doesn't change: the targets must still be legal for it
// (hexproof and ward are judged from the controller); only the player who answers the target prompt differs.
//
// A target declaration's `requireChooser` names that player:
//   'eventSeat'      the instruction's `eventSeatId` (filled from the trigger's event: the upkeep player, the
//                    player who attacked, the player dealt damage)
//   'defendingSeat'  the instruction's `defendingSeatId` (filled from the event: the defending player)
//   'opponent'       an opponent of the controller; with two or more, the controller first chooses which one
export const TARGET_CHOOSERS = new Set(['eventSeat', 'defendingSeat', 'opponent'])

function liveSeat(seats, seatId) {
  return Number.isSafeInteger(seatId) && seats.some((seat) => seat.id === seatId && !seat.isEliminated) ? seatId : null
}

// The prompt's chooser and the steps that come before the prompt: `{ chooser, before }`, or null for the controller.
export function triggerTargetChooser(seats, stackObject, request) {
  const instruction = stackObject?.instructions?.[request?.instructionIndex]
  const declared = (Array.isArray(instruction?.targets) ? instruction.targets : [])
    .find((target) => TARGET_CHOOSERS.has(target?.requireChooser))
  if (!declared) return null
  if (declared.requireChooser === 'eventSeat' || declared.requireChooser === 'defendingSeat') {
    const seatId = liveSeat(seats, declared.requireChooser === 'eventSeat' ? instruction.eventSeatId : instruction.defendingSeatId)
    return seatId === null || seatId === stackObject.controllerSeatId ? null : { chooser: { seat: seatId }, before: [] }
  }
  const opponents = seats.filter((seat) => seat.id !== stackObject.controllerSeatId && !seat.isEliminated && seat.occupied !== false)
  if (opponents.length === 0) return null
  if (opponents.length === 1) return { chooser: { seat: opponents[0].id }, before: [] }
  return { chooser: { binding: 'targetChooser' }, before: [
    { do: 'choosePlayer', chooser: 'you', bind: 'targetChooser', prompt: 'Choose an opponent to choose the target.', from: 'opponents' }] }
}

// B26: a player target judged against the player who chooses it ("that player chooses target player who controls more
// creatures than they do and is their opponent"): `requireChooserOpponent` (not the chooser) and `requireChooserCondition`
// (a condition read with the bindings `targetChooser` and `targetCandidate`, each { seatId }). Applied to the candidates as
// the target is chosen; the program checks the condition again as it resolves (608.2b).
export function chooserRelativeSeatIds(seats, turnState, stackObject, instruction, seatIds, evaluateCondition) {
  const declared = (Array.isArray(instruction?.targets) ? instruction.targets : [])
    .find((target) => target?.seatId === 'targetSeat' && (target.requireChooserOpponent === true || target.requireChooserCondition !== undefined))
  if (!declared) return seatIds
  const chooser = triggerTargetChooser(seats, stackObject, { instructionIndex: stackObject?.instructions?.indexOf(instruction) })
  const chooserSeatId = chooser?.chooser?.seat ?? stackObject.controllerSeatId
  return seatIds.filter((seatId) => (declared.requireChooserOpponent !== true || seatId !== chooserSeatId)
    && (declared.requireChooserCondition === undefined || evaluateCondition({ seats, turnState, stackObject, events: [], subject: null,
      bindings: { targetChooser: { seatId: chooserSeatId }, targetCandidate: { seatId } } }, declared.requireChooserCondition) === true))
}

// B26: "distribute up to N counters among any number of target creatures" (`divideUpTo` on the target declaration): each target
// gets at least 1 and the shares add up to N or less (601.2d). Returns the shares, or null.
export function dividedUpToShares(amount, targetCount, shares) {
  if (!Number.isSafeInteger(amount) || amount < 1 || !Array.isArray(shares) || shares.length !== targetCount || targetCount < 1) return null
  if (!shares.every((share) => Number.isSafeInteger(share) && share >= 1)) return null
  return shares.reduce((total, share) => total + share, 0) <= amount ? [...shares] : null
}

// RV45: how many splits of `amount` (or of "up to" it) among `targetCount` targets there are, counted up to 1000: more than
// MAX_LISTED_DIVISIONS are not listed but entered share by share (a `distribute` decision).
export const MAX_LISTED_DIVISIONS = 200
export function divisionCount(amount, targetCount, upTo = false) {
  // Compositions of n into k parts: C(n - 1, k - 1); of every total up to n: C(n, k).
  const [from, take] = upTo ? [amount, targetCount] : [amount - 1, targetCount - 1]
  if (take < 0 || take > from) return 0
  let count = 1
  for (let index = 1; index <= Math.min(take, from - take); index += 1) {
    count = count * (from - index + 1) / index
    if (count > 1000) return 1000
  }
  return Math.round(count)
}

// The splits offered for "up to N": every total from one per target up to N, the largest first.
export function upToDivisionOptions(amount, targetCount, divisionOptions) {
  const options = []
  for (let total = amount; total >= targetCount && total >= 1; total -= 1) options.push(...divisionOptions(total, targetCount))
  return options
}

// B26: "put it onto the battlefield with an indestructible counter on it" from a library (digResolve `counters`): the counters
// are part of its entering (counter replacement effects apply).
export const ENTRY_COUNTER_KINDS = ENTRY_COUNTER_TYPES
export function placeEntryCounters(seats, turnState, controller, card, counters, events) {
  for (const { type, amount } of counters ?? []) {
    const property = ENTRY_COUNTER_TYPES.includes(type) ? getCounterProperty(type) : null
    if (!property || !Number.isSafeInteger(amount) || amount <= 0) continue
    const placed = replacedCounterAmount(seats, turnState, controller, card, type, amount).amount
    if (placed <= 0) continue
    card[property] = (Number.isSafeInteger(card[property]) ? card[property] : 0) + placed
    events.push(counterAddedEvent({ cardId: card.id, seatId: controller.id, counterType: type, amount: placed }, controller.id))
  }
}

// --- Merged from amass.mjs ---
// Amass [subtype] N (701.47a): put N +1/+1 counters on an Army you control, creating a 0/0 black [subtype] Army token first if you
// control none. `step.card`: the Army chosen (none: the token is created); `data.amount` a number or a quantity; `data.armySubtype`;
// `data.playerBinding`: another player amasses (the binding's seat); `data.attachSourceToArmy`: the source Equipment attaches to it.
// The Army is bound as `amassedArmy` ("the amassed Army"). The counters are put by an `addCounters` step of their own, with the
// replacements that apply to it (122.6).
export const AMASSED_ARMY = 'amassedArmy'

// The Army token; a doubler's extra ones (and "plus a Food token") come first (614.1a): the counters go on one of the Armies.
function createArmy(ctx, seat, subtype) {
  const { seats, turnState, stackObject, events } = ctx
  const position = findAvailableBattlefieldPosition(seat)
  const typeLine = `Token Creature — ${subtype} Army`
  const armies = replaceTokenCreation(seats, turnState, stackObject, { seatId: seat.id, amount: 1, typeLine }, events)
  if (armies < 1) return null
  if (armies > 1) {
    createTokensForRules(seats, turnState, stackObject, { tokenName: `${subtype} Army`, count: armies - 1, skipTokenReplacements: true,
      tokenDefinition: { name: `${subtype} Army`, typeLine, power: 0, toughness: 0, colors: ['B'], keywords: [] } },
    events, () => ({ baseCount: armies - 1, count: armies - 1 }))
  }
  const army = { id: randomUUID(), ownerSeatId: seat.id, name: `${subtype} Army`,
    type_line: typeLine, power: '0', toughness: '0', colors: ['B'],
    keywords: [], isToken: true, rotation: 0, x: position.x, y: position.y }
  seat.battlefieldCards.push(army)
  events.push({ type: 'token-created', seatId: seat.id, cardId: army.id, cardName: army.name })
  return army
}

export function amass(ctx, step) {
  const { seats, turnState, stackObject } = ctx
  const data = step.data ?? {}
  const subtype = data.armySubtype ?? 'Orc'
  const bound = data.playerBinding !== undefined ? ctx.bindings?.[data.playerBinding] : undefined
  const amasserSeatId = data.playerBinding !== undefined ? (Array.isArray(bound) ? bound[0] : bound)?.seatId : stackObject.controllerSeatId
  const seat = seats.find((item) => item.id === amasserSeatId && !item.isEliminated)
  if (!seat || !Array.isArray(seat.battlefieldCards)) return data.playerBinding !== undefined ? undefined : 'The Amass player cannot create or choose an Army right now.'
  let army = step.card ? seat.battlefieldCards.find((card) => card.id === step.card) : null
  if (step.card && !army) return 'The chosen Army is no longer on the battlefield.'
  if (army) {
    const characteristics = deriveCardCharacteristics(army, turnState.continuousEffects ?? [], seats, turnState)
    // A changeling is an Army too (702.73a).
    if (!isCreature(army, characteristics) || !hasCreatureSubtype(army, 'Army', characteristics)) return 'Amass requires a creature with the Army subtype.'
    amassArmySubtypeEffect(turnState, army, subtype, stackObject.sourceCardId, hasCreatureSubtype(army, subtype, characteristics))
  } else army = createArmy(ctx, seat, subtype)
  if (!army) return undefined
  if (ctx.bindings) ctx.bindings[AMASSED_ARMY] = [{ cardId: army.id, seatId: seat.id, exits: army.battlefieldExits ?? 0 }]
  if (data.attachSourceToArmy === true) {
    const equipment = findBattlefieldCard(seats, stackObject.sourceCardId)
    if (equipment?.seat.id === seat.id && /\bEquipment\b/i.test(equipment.card.type_line ?? '')) {
      attachEquipmentToTarget(seats, equipment.card, army, ctx.events, turnState, stackObject, ctx.legacyInstruction)
    }
  }
  const amount = typeof data.amount === 'object' && data.amount !== null ? evaluateQuantity(ctx, data.amount) : data.amount
  if (!Number.isSafeInteger(amount) || amount <= 0) return undefined
  return { branch: [{ op: 'addCounters', objects: { card: army.id }, counterType: '+1/+1', amount: Math.min(999, amount),
    ...(data.playerBinding !== undefined ? { by: { binding: data.playerBinding } } : {}) }] }
}

// --- Merged from face-up-counters.mjs ---
// FD1: "As this creature is turned face up, put N +1/+1 counters on it" (and "X counters, where X is ...").
// A permanent spell's `turnedFaceUpCounters`: [{ counterType, amount }] or [{ counterType, count: <quantity> }], put on the
// permanent as it is turned face up (not a triggered ability; 708.8 is for "when"). The number is counted then,
// with the permanent as the source. Counter-placement replacements apply (122.6).
const COUNTER_TYPE = /^(?:[+-]1\/[+-]1|[a-z][a-z -]{0,29})$/

export function turnedFaceUpCountersError(entries) {
  if (entries === undefined) return null
  const valid = Array.isArray(entries) && entries.length >= 1 && entries.length <= 2 && entries.every((entry) => entry
    && typeof entry === 'object' && COUNTER_TYPE.test(entry.counterType ?? '') && Object.keys(entry).length === 2
    && (Number.isSafeInteger(entry.amount) && entry.amount >= 1 && entry.amount <= 99
      || entry.count !== null && typeof entry.count === 'object' && QUANTITY.check(entry.count, 'count') === null))
  return valid ? null : 'turnedFaceUpCounters: expected [{ counterType, amount | count }]'
}

// Puts the counters on `card` (controlled by `seat`) as it is turned face up; returns the counter events.
export function applyTurnedFaceUpCounters(seats, turnState, seat, card, entries) {
  const events = []
  if (!Array.isArray(entries)) return events
  for (const entry of entries) {
    const placed = entry.count === undefined ? entry.amount
      : Math.min(999, evaluateSourceQuantity(entry.count, seats, turnState, seat.id, card.id, card))
    if (!Number.isSafeInteger(placed) || placed <= 0) continue
    const { amount } = replacedCounterAmount(seats, turnState, seat, card, entry.counterType, placed)
    const added = adjustPermanentCounter(card, entry.counterType, amount)
    if (added > 0) events.push(counterAddedEvent({ cardId: card.id, seatId: seat.id, counterType: entry.counterType, amount: added }, seat.id))
  }
  return events
}
