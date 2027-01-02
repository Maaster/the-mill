// Shared constants and pure helper utilities for triggered-ability queueing.
// Tier 0 leaf module — imports no sibling under server/rules-triggers/, and
// has zero dependency on rules-stack.mjs or rules-trigger-targets.mjs.

import { eventObjectAsItLeft } from '../engine/trigger-events.mjs'
import { deriveCardCharacteristics, findBattlefieldCard } from '../rules-characteristics.mjs'
import { matchesDamageConditions } from '../rules-state.mjs'

export const TRIGGER_TARGET_KINDS = new Set([
  'creature',
  'permanent',
  'nonlandPermanent',
  'artifactOrCreature',
  'land',
  'graveyardCreature',
  'graveyardCard',
  'creatureOrPlaneswalker',
  'player',
  'playerOrPlaneswalker',
  'anyDamageTarget',
  // TQ3: a declared spell or ability on the stack ("counter target spell").
  'stackObject',
  // TQ4: two declared targets (rules-trigger-targets pairedTriggerTargetRequest).
  'pairedTargets',
  // B25: a spell or a permanent (engine/b25-targeting-modal.mjs).
  'spellOrPermanent',
])

// PRE45: the events of an activation whose triggers are on the stack already. The caller queues the triggers of the events it
// gets back; without this a creature sacrificed as a cost triggered "whenever a creature dies" twice.
export const costEventsAlreadyQueued = new WeakSet()

// Events of a permanent leaving the battlefield, whose triggers look back in
// time (603.10a, LB1).
export const LOOK_BACK_EVENT_TYPES = new Set([
  'creature-died',
  'permanent-put-into-command-zone',
  'permanent-destroyed',
  'permanent-sacrificed',
  'creature-exiled',
  'permanent-exiled',
  'permanent-left-battlefield',
  'permanent-returned',
  'permanent-returned-to-hand',
  'permanent-put-on-library',
  'player-lost',
])

// A spell color as the trigger filters name it: 'R' and 'red' are both 'red'.
const SPELL_COLOR_NAMES = Object.freeze({ w: 'white', u: 'blue', b: 'black', r: 'red', g: 'green' })

// A11Q: the permanents and counter kinds put this turn (snapshot-safe, not serialized).
const COUNTERS_PUT_THIS_TURN = Symbol('a11CountersPutThisTurn')

export function beginKeywordChoice(turnState, choice) {
  turnState.pendingKeywordChoice = choice
  turnState.prioritySeatId = null
  turnState.passedPrioritySeatIds = []
  return { ok: true, pendingKeywordChoice: true, turnState }
}

export function clockwiseSeats(seats, startSeatId, turnOrderReversed = false) {
  const activeSeats = seats
    .filter((seat) => seat.resumeToken && !seat.isEliminated)
    .sort((first, second) => first.id - second.id)
  const turnOrderSeats = turnOrderReversed ? activeSeats.reverse() : activeSeats
  const startIndex = turnOrderSeats.findIndex((seat) => seat.id === startSeatId)
  if (startIndex < 0) return turnOrderSeats
  return [...turnOrderSeats.slice(startIndex), ...turnOrderSeats.slice(0, startIndex)]
}

// "Return this permanent to its owner's hand" (a program moving its source to hand).
export function returnsSourceToHand(instruction) {
  return instruction?.type === 'effectProgram' && instruction.program?.some((step) =>
    step.op === 'move' && step.to === 'hand' && step.objects?.source === true)
}

// RV45S: the permanent an event names, on the battlefield or as it last existed there (engine/event-objects.mjs; that one has `characteristics`).
export function eventPermanentEntry(seats, turnState, event) {
  const found = findBattlefieldCard(seats, event.cardId) ?? eventObjectAsItLeft(seats, turnState, event)
  if (found && typeof event?.preTransformTypeLine === 'string') {
    return { ...found, card: { ...found.card, type_line: event.preTransformTypeLine, isTransformed: false } }
  }
  return found
}

// The type line of a permanent that just entered, as it is now.
export function enteredTypeLine(seats, turnState, event) {
  const entered = typeof event.cardId === 'string' ? eventPermanentEntry(seats, turnState, event) : null
  if (entered?.characteristics) return entered.characteristics.typeLine
  return entered ? deriveCardCharacteristics(entered.card, turnState.continuousEffects ?? [], seats, turnState).typeLine : undefined
}

// EK2: a state trigger's label on the stack, which tells it is still there.
export function stateTriggerLabel(definition) {
  if (definition.event?.type !== 'state-check') return undefined
  const label = typeof definition.label === 'string' ? definition.label : definition.effect?.[0]?.label
  return typeof label === 'string' && label ? label.slice(0, 200) : 'State trigger'
}

// The event type a trigger definition waits for. Stored definitions with the
// excess noncombat damage requirement (Magmatic Galleon) name the dealt-damage
// event 'damage', its type before D3; it is 'damage-dealt'.
export function triggerEventType(definition) {
  return definition.event.type === 'damage' && definition.requires?.excessNoncombatDamageToOpponentCreature === true
    ? 'damage-dealt' : definition.event.type
}

// RV42: the exit count of one of the event's objects as the ability triggered, so that the binding names that object and not
// the new one the card is after it left and came back (400.7).
export function objectExits(seats, cardIds) {
  return Object.fromEntries(cardIds.filter((cardId) => typeof cardId === 'string')
    .flatMap((cardId) => { const live = findBattlefieldCard(seats, cardId); return live ? [[cardId, live.card.battlefieldExits ?? 0]] : [] }))
}

export function eventExits(event, cardId) {
  return Number.isSafeInteger(event.objectExits?.[cardId]) ? { exits: event.objectExits[cardId] } : {}
}

// RV46R: the same for the bindings of a delayed trigger (`stepCardExits`: the object a step trigger was made for).
export function withObjectExits(seats, event) {
  return {
    ...event,
    objectExits: {
      ...objectExits(seats, [event.cardId, event.sourceCardId, event.targetCardId,
        event.attachedCreatureCardId, ...(event.attackerCardIds ?? [])]),
      ...(Number.isSafeInteger(event.stepCardExits) && findBattlefieldCard(seats, event.cardId)
        ? { [event.cardId]: event.stepCardExits } : {}),
      ...event.objectExits,
    },
  }
}

export function countersPutThisTurn(turnState) {
  const entry = turnState[COUNTERS_PUT_THIS_TURN]
  if (entry && entry.turnNumber === turnState.turnNumber) return entry.keys
  const fresh = { turnNumber: turnState.turnNumber, keys: new Set() }
  Object.defineProperty(turnState, COUNTERS_PUT_THIS_TURN, { value: fresh, enumerable: true, configurable: true, writable: true })
  return fresh.keys
}

// RV42: the permanent a trigger's source is attached to; as the source leaves, the one it was attached to then, even when
// the source is a token or is already back on the battlefield as a new object.
export function sourceHostFields(seats, turnState, sourceCardId, event, sourcePermanent) {
  const left = event.cardId === sourceCardId && typeof sourceCardId === 'string' && event.type !== 'permanent-entered'
    ? (turnState.lastKnownInformation ?? []).findLast((entry) => entry.cardId === sourceCardId) : undefined
  const hostId = left?.attachedToCardId ?? sourcePermanent?.card.attachedToCardId
  const host = typeof hostId === 'string' ? findBattlefieldCard(seats, hostId) : null
  return host ? { sourceHost: { cardId: hostId, seatId: host.seat.id, exits: host.card.battlefieldExits ?? 0 } } : {}
}

// TF2: a spell cast with its kicker (or multikicker) paid, from the cast
// event's stack object snapshot.
export function spellWasKicked(snapshot) {
  const card = snapshot?.cardSnapshot
  return [snapshot?.paidOptionalCosts, card?.paidOptionalCosts].some((paid) => Array.isArray(paid) && paid.includes('kicker'))
    || card?.kickerPaid === true || Number.isSafeInteger(card?.multikickerCount) && card.multikickerCount > 0
}

// A once-per-batch damage trigger naming a recipient but no source: "that
// many" is all the damage that recipient was dealt in the batch (CR 120.3).
export function recipientBatchSum(definition) {
  const conditions = definition.event.damageConditions
  return definition.event.oncePerBatch === true && Boolean(conditions?.recipient)
    && conditions.sourceFilter === undefined && conditions.sourceIsSelf !== true && conditions.sourceIsAttached !== true
}

// TM2: the damage one source dealt in a batch of damage events, counting the
// events a once-per-batch damage trigger would see (combat or noncombat).
export function batchDamageTotal(events, definition, event, seats, turnState) {
  const combatOnly = definition.event.combatDamage === true
  const noncombatOnly = definition.event.damageConditions?.noncombatOnly === true
  // TF1: "whenever enchanted creature is dealt damage": all the damage dealt
  // to that creature in the batch.
  // TF5: or to this permanent ("whenever this is dealt combat damage, ... that much").
  // RV39S: or to the recipient a source-unrestricted "whenever a creature is
  // dealt damage, ... that many" names (Expedited Inheritance).
  // B10: or to the recipient across all matching sources in a `oncePerBatch` trigger
  // ("Whenever one or more Rogues you control deal combat damage to a player, that player mills a card for each 1 damage dealt to them").
  const multiSourceRecipient = definition.event.oncePerBatch === true
    && Boolean(definition.event.damageConditions?.sourceFilter)
    && Boolean(definition.event.damageConditions?.recipient)
  const perRecipient = definition.event.targetCardId === 'attachedCreature'
    || definition.event.damageConditions?.recipientIsSelf === true
    || definition.event.dealtDamage === true
    || recipientBatchSum(definition)
    || multiSourceRecipient
  const sameRecipient = (other) => (event.targetCardId
    ? other.targetCardId === event.targetCardId
    : !other.targetCardId && other.targetSeatId === event.targetSeatId)
  return events.reduce((total, other) => other.type === 'damage-dealt'
    && (perRecipient ? sameRecipient(other) : other.sourceCardId === event.sourceCardId)
    && (!multiSourceRecipient || !seats || matchesDamageConditions(seats, turnState,
      { controllerSeatId: definition.controllerSeatId, sourceCardId: definition.sourceCardId },
      definition.event.damageConditions, other))
    && (!combatOnly || other.combatDamage === true) && (!noncombatOnly || other.combatDamage !== true)
    && Number.isSafeInteger(other.amount) && other.amount > 0 ? total + other.amount : total, 0)
}

// RV43 (400.7, 603.10a): a permanent's own leave trigger belongs to the object that left, also when the card is already back
// on the battlefield (a blink): its snapshot says which object it was.
export function withLeavingObject(snapshot, event) {
  if (event.leftBattlefield !== true || event.cardId !== snapshot.id || !event.cardSnapshot) return snapshot
  const exits = event.cardSnapshot.battlefieldExits ?? 0
  return (snapshot.battlefieldExits ?? 0) === exits ? snapshot : { ...snapshot, battlefieldExits: exits }
}

export function spellColorName(color) {
  const lower = String(color).toLocaleLowerCase('en')
  return SPELL_COLOR_NAMES[lower] ?? lower
}
