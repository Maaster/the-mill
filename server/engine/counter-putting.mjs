// CN1: "Whenever you put one or more [+1/+1] counters on <a permanent> [or player]".
// The trigger's event filter `counterPutting`: { by, on }:
//   by: 'you' (the trigger's controller put them), 'opponent' or 'anyone';
//   on: 'permanent', 'player' or 'permanentOrPlayer'.
// The permanent itself is filtered by `battlefieldCard` and the kind by
// `counterType`, as for other triggers. One putting on one object triggers once
// (122.6, 603.2c): the reports of the same batch for the same object and putter
// (several kinds put by proliferate, the extra counters of a replacement) count
// as one, and its amount ("that many", "that much") is the sum of them.
import { literal, object } from './schema.mjs'
import { counterPutterSeatId } from './counter-helpers.mjs'

export const COUNTER_PUTTING = object({
  by: literal('you', 'opponent', 'anyone'),
  on: literal('permanent', 'player', 'permanentOrPlayer'),
})

function sameKind(definition, event) {
  const wanted = definition.event?.counterType
  return typeof wanted !== 'string' || typeof event.counterType === 'string'
    && event.counterType.toLocaleLowerCase('en') === wanted.toLocaleLowerCase('en')
}

function sameObject(first, second) {
  return typeof first.cardId === 'string' ? first.cardId === second.cardId
    : typeof second.cardId !== 'string' && first.seatId === second.seatId
}

// The reports in `events` that belong to the same putting as `event`.
function samePutting(definition, event, events) {
  const putter = counterPutterSeatId(event)
  return (Array.isArray(events) ? events : [event]).filter((other) => other?.type === 'counter-added'
    && Number.isSafeInteger(other.amount) && other.amount > 0 && sameObject(event, other)
    && counterPutterSeatId(other) === putter && sameKind(definition, other))
}

function matchesPuttingEntry(definition, other) {
  const putting = definition.event?.counterPutting
  if (!putting) return false
  if (other?.type !== 'counter-added' || other.inExile === true || !Number.isSafeInteger(other.amount) || other.amount <= 0) return false
  const onPermanent = typeof other.cardId === 'string'
  if (putting.on === 'permanent' && !onPermanent) return false
  if (putting.on === 'player' && (onPermanent || !Number.isSafeInteger(other.seatId))) return false
  const putter = counterPutterSeatId(other)
  if (putting.by === 'you' && putter !== definition.controllerSeatId) return false
  if (putting.by === 'opponent' && (!Number.isSafeInteger(putter) || putter === definition.controllerSeatId)) return false
  return sameKind(definition, other)
}

// RV37: for `together: true` (`oncePerBatch: true`), sum across every matching
// permanent/player in the batch (e.g. Bioessence Hydra with Proliferate).
function batchPutting(definition, event, events, matchesObjectFilter) {
  if (definition.event?.oncePerBatch !== true) return samePutting(definition, event, events)
  return (Array.isArray(events) ? events : [event]).filter((other) => matchesPuttingEntry(definition, other)
    && (typeof matchesObjectFilter !== 'function' || matchesObjectFilter(other)))
}

export function matchesCounterPutting(definition, event, events) {
  const putting = definition.event?.counterPutting
  if (!putting) return true
  if (event?.type !== 'counter-added' || event.inExile === true || !Number.isSafeInteger(event.amount) || event.amount <= 0) return false
  const onPermanent = typeof event.cardId === 'string'
  if (putting.on === 'permanent' && !onPermanent) return false
  if (putting.on === 'player' && (onPermanent || !Number.isSafeInteger(event.seatId))) return false
  const putter = counterPutterSeatId(event)
  if (putting.by === 'you' && putter !== definition.controllerSeatId) return false
  if (putting.by === 'opponent' && (!Number.isSafeInteger(putter) || putter === definition.controllerSeatId)) return false
  // Only the first report of the putting triggers.
  const same = samePutting(definition, event, events)
  return same.length === 0 || same[0] === event
}

// "That many": all the counters of the putting (of the trigger's kind).
export function countersPutTotal(definition, event, events, matchesObjectFilter) {
  return Math.min(999, batchPutting(definition, event, events, matchesObjectFilter).reduce((total, other) => total + other.amount, 0))
}

// "The same number and kind of counters", "one of each of those kinds": the
// putting's counters by kind, as binding entries [{ value: kind, amount }].
export function countersPutByKind(definition, event, events, matchesObjectFilter) {
  const byKind = new Map()
  for (const other of batchPutting(definition, event, events, matchesObjectFilter)) {
    if (typeof other.counterType !== 'string') continue
    const key = [...byKind.keys()].find((kind) => kind.toLocaleLowerCase('en') === other.counterType.toLocaleLowerCase('en'))
      ?? other.counterType
    byKind.set(key, Math.min(999, (byKind.get(key) ?? 0) + other.amount))
  }
  return [...byKind].slice(0, 20).map(([value, amount]) => ({ value, amount }))
}
