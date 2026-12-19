import { findBattlefieldCard } from '../rules-characteristics.mjs'
import { LEFT_BATTLEFIELD_EVENTS } from './delayed.mjs'
import { OBJECT_FILTER, matchesObject } from './filters.mjs'
import { validateProgram } from './interpreter.mjs'
import { arrayOf, boolean, literal, object, optional, string } from './schema.mjs'
// Triggered abilities defined for the effect engine:
// { when: { events, self?, controller?, object? }, label, program,
//   targetKind?, targets?, sourceCardId, controllerSeatId }
//
// `when.events` lists event types ('leaves-battlefield' expands as in delayed
// triggers). `self` requires the event to be about the source; `controller`
// relates the event's player to the ability's controller; `object` filters the
// event's permanent while it is on the battlefield. A match puts an
// `effectProgram` on the stack with the event card and player in its slots.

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

function eventTypes(when) {
  return when.events.flatMap((type) => type === 'leaves-battlefield' ? LEFT_BATTLEFIELD_EVENTS : [type])
}

function matches(seats, turnState, definition, event) {
  const { when } = definition
  if (!eventTypes(when).includes(event.type)) return false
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

// Pending triggered abilities for the program triggers matched by `events`.
export function collectProgramTriggers(seats, turnState, events, definitions, orderIndex) {
  const pending = []
  for (const definition of definitions) {
    if (!validProgramTrigger(definition) || !orderIndex.has(definition.controllerSeatId)) continue
    for (const event of events) {
      if (!matches(seats, turnState, definition, event)) continue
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
