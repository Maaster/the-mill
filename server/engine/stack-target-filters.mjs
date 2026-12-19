// B17: what a spell (or an ability) on the stack targets, for cast and activation
// triggers ("whenever you cast a spell that targets only this creature", "that
// targets only a single creature you control", "if it targets one or more other
// permanents you control"). These describe the targets; they don't target them.
//
// The objects a spell targets as it was cast (115.1): the distinct cards, players
// and stack objects among its targets. "Targets only a single <object>" means it
// has one or more targets and every one of them is that same object.
import { findBattlefieldCard } from '../rules-characteristics.mjs'
import { inferTargetsFromInstructions } from '../rules-targeting.mjs'
import { matchesObject } from './filters.mjs'

function targetedObjects(turnState, event) {
  const objects = new Map()
  for (const cardId of Array.isArray(event.spellTargetCardIds) ? event.spellTargetCardIds : []) {
    if (typeof cardId === 'string') objects.set(`card:${cardId}`, { cardId })
  }
  for (const seatId of Array.isArray(event.spellTargetSeatIds) ? event.spellTargetSeatIds : []) {
    if (Number.isSafeInteger(seatId)) objects.set(`seat:${seatId}`, { seatId })
  }
  // The stack object as it is now (an activated ability's targets are chosen after its event's snapshot).
  const live = typeof event.stackObjectId === 'string' ? (turnState.stack ?? []).find((item) => item.id === event.stackObjectId) : null
  // Before its targets list is filled, its instructions name them (as for "a spell or ability with a single target").
  const liveTargets = live?.targets?.length ? live.targets : live ? inferTargetsFromInstructions(live.instructions ?? []) : []
  const snapshotTargets = [...(event.stackObjectSnapshot?.targets ?? []), ...liveTargets]
  for (const target of snapshotTargets) {
    if (typeof target?.stackObjectId === 'string') objects.set(`stack:${target.stackObjectId}`, { stackObjectId: target.stackObjectId })
    else if (typeof target?.cardId === 'string') objects.set(`card:${target.cardId}`, { cardId: target.cardId })
    else if (Number.isSafeInteger(target?.seatId)) objects.set(`seat:${target.seatId}`, { seatId: target.seatId })
  }
  // An activated ability's stack object names its chosen targets in its own fields.
  const snapshot = event.stackObjectSnapshot ?? {}
  if (typeof snapshot.targetCardId === 'string') objects.set(`card:${snapshot.targetCardId}`, { cardId: snapshot.targetCardId })
  for (const cardId of Array.isArray(snapshot.targetCardIds) ? snapshot.targetCardIds : []) {
    if (typeof cardId === 'string') objects.set(`card:${cardId}`, { cardId })
  }
  if (Number.isSafeInteger(snapshot.targetSeatId)) objects.set(`seat:${snapshot.targetSeatId}`, { seatId: snapshot.targetSeatId })
  if (typeof snapshot.targetStackObjectId === 'string') objects.set(`stack:${snapshot.targetStackObjectId}`, { stackObjectId: snapshot.targetStackObjectId })
  return [...objects.values()]
}

function permanentMatches(seats, turnState, definition, cardId, where) {
  const found = findBattlefieldCard(seats, cardId)
  if (!found) return false
  if (where === 'source') return cardId === definition.sourceCardId
  return matchesObject({ seats, turnState, bindings: {}, subject: null,
    stackObject: { controllerSeatId: definition.controllerSeatId, sourceCardId: definition.sourceCardId } }, found.card, found.seat, where)
}

// `spellTargetsOnly`: 'source' ("targets only this creature") or an object filter
// ("targets only a single creature you control"): exactly one targeted object,
// a permanent matching it.
export function spellTargetsOnlyMatches(seats, turnState, definition, event) {
  const objects = targetedObjects(turnState, event)
  return objects.length === 1 && typeof objects[0].cardId === 'string'
    && permanentMatches(seats, turnState, definition, objects[0].cardId, definition.event.spellTargetsOnly)
}

// `spellTargetsAny`: an object filter: one or more of the targeted permanents
// match ("if it targets one or more other permanents you control").
export function spellTargetsAnyMatches(seats, turnState, definition, event) {
  return targetedObjects(turnState, event).some((object) => typeof object.cardId === 'string'
    && permanentMatches(seats, turnState, definition, object.cardId, definition.event.spellTargetsAny))
}

// `targetingStackKind`: the targeting stack object (the event's) is of this kind
// ('activatedAbility': "activate an ability that targets ...", from the
// `ability-targeted` event reported once its targets are chosen).
export function targetingStackKindMatches(turnState, definition, event) {
  const live = typeof event.stackObjectId === 'string' ? (turnState.stack ?? []).find((item) => item.id === event.stackObjectId) : null
  return live?.kind === definition.event.targetingStackKind
}
