import { matchesObject } from './filters.mjs'
import { replacedCounterAmount } from '../rules-state/counter-replacements.mjs'
import { adjustPermanentCounter, getCounterAmount, getPermanentCounterTypes } from '../rules-state/rules-counters.mjs'
import { deriveCardCharacteristics, findBattlefieldCard, hasCreatureSubtype, isCreature, evaluateSourceQuantity } from '../rules-characteristics.mjs'
import { attachEquipmentToTarget, findAvailableBattlefieldPosition } from '../rules-permanents.mjs'
import { printedManaCost } from './object-characteristics.mjs'
import { adjustPermanentCounterForRules } from '../rules-state.mjs'
import { cardHasRule } from '../card-rules.mjs'
import { isStunCounterRemovalProhibited } from './domains/layers-and-text.mjs'

// B13: Shared counter helpers — turn-scoped entry-counter grants ("This turn, each creature
// you control enters with an additional +1/+1 counter on it", "When you next cast a creature
// spell [of that type] this turn, that creature enters with an additional +1/+1 counter on it"),
// source-kind copying entry counters (Blue, Loyal Raptor), and remove-all-counters-on-entry
// (Thief of Blood).
//
// Turn-scoped grants live on an enumerable Symbol property on `turnState` so serialized
// turnState snapshots are never perturbed.
const ENTRY_COUNTER_GRANTS = Symbol('b13EntryCounterGrants')
const STACK_ENTRY_COUNTERS = Symbol('b13StackEntryCounters')

function grantList(turnState) {
  if (!turnState || typeof turnState !== 'object') return []
  if (!Array.isArray(turnState[ENTRY_COUNTER_GRANTS])) {
    Object.defineProperty(turnState, ENTRY_COUNTER_GRANTS, {
      value: [],
      writable: true,
      enumerable: true,
      configurable: true,
    })
  }
  return turnState[ENTRY_COUNTER_GRANTS]
}

// Record a turn-scoped entry-counter grant:
//   { kind: 'thisTurn' | 'nextCreatureSpell', controllerSeatId, filter?, counterType, amount }
export function addTurnEntryCounterGrant(turnState, grant) {
  if (!turnState || !grant) return
  const list = grantList(turnState)
  list.push({
    kind: grant.kind,
    controllerSeatId: grant.controllerSeatId,
    ...(grant.filter ? { filter: structuredClone(grant.filter) } : {}),
    counterType: grant.counterType,
    amount: grant.amount,
    turnNumber: turnState.turnNumber ?? 1,
    used: false,
  })
}

// When a player casts a creature spell, consume any matching `nextCreatureSpell` grants
// for this turn and attach them to the spell's stackObject (CR 614.12 / 603.7).
export function consumeNextCreatureSpellEntryGrants(seats, turnState, seatId, card, stackObject) {
  if (!turnState || !card || !stackObject) return
  const list = turnState[ENTRY_COUNTER_GRANTS]
  if (!Array.isArray(list) || list.length === 0) return
  const seat = seats.find((candidate) => candidate.id === seatId)
  if (!seat) return
  const turn = turnState.turnNumber ?? 1
  const ctx = { seats, turnState, stackObject: { controllerSeatId: seatId, sourceCardId: card.id }, bindings: {}, subject: null }
  const matched = []
  for (const grant of list) {
    if (grant.kind !== 'nextCreatureSpell' || grant.used === true || grant.turnNumber !== turn
      || grant.controllerSeatId !== seatId) continue
    const filter = grant.filter ?? { types: ['Creature'] }
    if (!matchesObject(ctx, card, seat, filter)) continue
    grant.used = true
    matched.push({ counterType: grant.counterType, amount: grant.amount })
  }
  if (matched.length > 0) {
    const existing = Array.isArray(stackObject[STACK_ENTRY_COUNTERS]) ? stackObject[STACK_ENTRY_COUNTERS] : []
    Object.defineProperty(stackObject, STACK_ENTRY_COUNTERS, {
      value: [...existing, ...matched],
      writable: true,
      enumerable: true,
      configurable: true,
    })
  }
}

// Apply active `thisTurn` entry-counter grants and any `nextCreatureSpell` grants attached
// to `stackObject` as `card` enters under `controller`'s control.
export function applyTurnEntryCounterGrants(seats, turnState, controller, card, stackObject = null) {
  if (!turnState || !controller || !card) return []
  const events = []
  const turn = turnState.turnNumber ?? 1
  const pending = []

  // 1. Grants attached when the spell was cast ("When you next cast a creature spell this turn...").
  const fromStack = stackObject?.[STACK_ENTRY_COUNTERS]
  if (Array.isArray(fromStack)) pending.push(...fromStack)

  // 2. Active `thisTurn` and `untilYourNextTurn` grants ("This turn / Until your next turn, each creature you control enters with...").
  const list = turnState[ENTRY_COUNTER_GRANTS]
  if (Array.isArray(list) && list.length > 0) {
    const ctx = { seats, turnState, stackObject: { controllerSeatId: controller.id, sourceCardId: card.id }, bindings: {}, subject: null }
    for (const grant of list) {
      const activeThisTurn = grant.kind === 'thisTurn' && grant.turnNumber === turn
      const activeUntilNext = grant.kind === 'untilYourNextTurn' && grant.expired !== true
      const activeNextBatch = grant.kind === 'nextMatchingEntryBatch' && grant.turnNumber === turn
        && (grant.used !== true || (grant.batchMarker !== undefined && grant.batchMarker === turnState.currentEntryBatchMarker))
      if ((!activeThisTurn && !activeUntilNext && !activeNextBatch) || grant.controllerSeatId !== controller.id) continue
      if (grant.filter && !matchesObject(ctx, card, controller, grant.filter)) continue
      if (activeNextBatch) {
        grant.used = true
        if (turnState.currentEntryBatchMarker !== undefined) grant.batchMarker = turnState.currentEntryBatchMarker
      }
      pending.push({ counterType: grant.counterType, amount: grant.amount })
    }
  }

  for (const entry of pending) {
    if (!Number.isSafeInteger(entry.amount) || entry.amount <= 0) continue
    const { amount } = replacedCounterAmount(seats, turnState, controller, card, entry.counterType, entry.amount)
    if (amount <= 0) continue
    const added = adjustPermanentCounter(card, entry.counterType, amount)
    if (added > 0) {
      events.push(counterAddedEvent({ cardId: card.id, seatId: controller.id, counterType: entry.counterType, amount: added }, controller.id))
    }
  }
  return events
}

// Expire `untilYourNextTurn` entry-counter grants when their controller's next turn begins.
export function expireTurnEntryCounterGrants(turnState, nextSeatId) {
  const list = turnState?.[ENTRY_COUNTER_GRANTS]
  if (!Array.isArray(list) || list.length === 0) return
  for (const grant of list) {
    if (grant.kind === 'untilYourNextTurn' && grant.controllerSeatId === nextSeatId) grant.expired = true
  }
}

// "For each kind of counter on <source>, each other <filter> you control enters with a counter
// of that kind on it" (Blue, Loyal Raptor).
export function applySourceCopyEntryCounters(seats, turnState, controller, card, sourceCard) {
  if (!controller || !card || !sourceCard) return []
  const events = []
  for (const counterType of getPermanentCounterTypes(sourceCard)) {
    if (counterType === 'loyalty') continue
    const { amount } = replacedCounterAmount(seats, turnState, controller, card, counterType, 1)
    if (amount <= 0) continue
    const added = adjustPermanentCounter(card, counterType, amount)
    if (added > 0) {
      events.push(counterAddedEvent({ cardId: card.id, seatId: controller.id, counterType, amount: added }, controller.id))
    }
  }
  return events
}

// "As this creature enters, remove all counters from all permanents. This creature enters with
// a <counterType> counter on it for each counter removed this way" (Thief of Blood).
export function applyRemoveAllBattlefieldCountersOnEntry(seats, turnState, controller, card, counterType = '+1/+1', enteringIds = null) {
  if (!controller || !card) return []
  const skipIds = new Set([card.id, ...(enteringIds ?? [])])
  const events = []
  let totalRemoved = 0
  for (const seat of seats) {
    for (const permanent of seat.battlefieldCards ?? []) {
      if (skipIds.has(permanent.id)) continue
      for (const kind of getPermanentCounterTypes(permanent)) {
        const count = getCounterAmount(permanent, kind)
        if (count <= 0) continue
        if (kind === 'loyalty') {
          permanent.numberCounter = 0
          totalRemoved += count
          const evt = { type: 'counter-removed', cardId: permanent.id, seatId: seat.id, counterType: 'loyalty', amount: count, remaining: 0 }
          noteCounterRemover(evt, controller.id)
          events.push(evt)
        } else {
          const removed = Math.abs(adjustPermanentCounter(permanent, kind, -count))
          if (removed > 0) {
            totalRemoved += removed
            const remaining = getCounterAmount(permanent, kind)
            const evt = { type: 'counter-removed', cardId: permanent.id, seatId: seat.id, counterType: kind, amount: removed, remaining }
            noteCounterRemover(evt, controller.id)
            events.push(evt)
          }
        }
      }
    }
  }
  if (totalRemoved > 0) {
    const { amount } = replacedCounterAmount(seats, turnState, controller, card, counterType, totalRemoved, { enteringWithIds: skipIds })
    if (amount > 0) {
      const added = adjustPermanentCounter(card, counterType, amount)
      if (added > 0) {
        events.push(counterAddedEvent({ cardId: card.id, seatId: controller.id, counterType, amount: added }, controller.id))
      }
    }
  }
  return events
}

// --- Merged from counter-and-chroma-counts.mjs ---
// B30 (round 46): additive engine pieces of the high-score open sweep (quantities.mjs uses it).
// The kinds of counters a player can have (122.1: poison, energy, experience, rad and ticket counters are kept on the seat).
const PLAYER_COUNTER_FIELDS = ['poisonCounters', 'energyCounters', 'experienceCounters', 'radCounters', 'ticketCounters']

// "Each counter among players and permanents" (Lumbering Megasloth): every counter of every kind on every player still in the
// game and on every permanent. `permanentCounters(card)` counts one permanent's counters (rules-counters, passed in).
export function countersAmongPlayersAndPermanents(seats, permanentCounters) {
  let total = 0
  for (const seat of seats ?? []) {
    if (seat?.isEliminated) continue
    for (const field of PLAYER_COUNTER_FIELDS) if (Number.isSafeInteger(seat[field]) && seat[field] > 0) total += seat[field]
    for (const card of seat.battlefieldCards ?? []) total += permanentCounters(card)
  }
  return total
}

// Chroma (702.? / the Chroma ability word): the mana symbols of one color in the mana costs of these cards. A hybrid or Phyrexian
// symbol with that color counts (it is a mana symbol of that color, 107.4e / 107.4f); {X} and generic symbols don't. Which
// cost a card with two faces has: printed-mana-cost.mjs.
export function coloredManaSymbolsOf(cards, color) {
  let total = 0
  for (const card of cards ?? []) {
    for (const [, symbol] of printedManaCost(card).matchAll(/\{([^}]+)\}/g)) {
      if (symbol.toUpperCase().split('/').includes(color)) total += 1
    }
  }
  return total
}

// --- Merged from counter-moves.mjs ---
// RV46R (122.5): moving a counter is removing it from one permanent and putting it on another. What one effect moves is one removal
// and one placement for each kind, so the placement gets the counter-placement replacements once ("that many plus one", 614.5),
// and the order of two of them may be asked. If a kind can't be put on the receiver, or a counter isn't there, none is moved.
// Whether counters of the kind can be put on the permanent ("counters can't be put on creatures"): a probe with many counters,
// so that a replacement that only lowers the number doesn't count as "can't".
export const canReceiveCounters = (ctx, { card, seat }, kind) =>
  replacedCounterAmount(ctx.seats, ctx.turnState, seat, card, kind, 998, { putterSeatId: ctx.stackObject?.controllerSeatId }).amount > 0

// The counters chosen one at a time (`[{ cardId, seatId, kind }]`), still on the permanents until the choice is done.
export const chosenOf = (picks, cardId, kind) => picks.filter((pick) => pick.kind === kind && (cardId === null || pick.cardId === cardId)).length

// Remove the counters (`removals`: `[{ cardId, kind, amount }]`) and report what was really removed, per kind.
export function takeCounters(ctx, removals) {
  const taken = new Map()
  for (const { cardId, kind, amount } of removals) {
    const from = findBattlefieldCard(ctx.seats, cardId)
    if (from && String(kind ?? '').trim().toLowerCase() === 'stun'
      && isStunCounterRemovalProhibited(ctx.seats, ctx.turnState, from.seat.id, cardHasRule)) {
      continue
    }
    const removed = from ? Math.abs(adjustPermanentCounterForRules(from.seat, from.card, kind, -Math.min(amount, getCounterAmount(from.card, kind)), ctx.events)) : 0
    if (removed > 0) taken.set(kind, (taken.get(kind) ?? 0) + removed)
  }
  return [...taken].map(([kind, amount]) => ({ kind, amount }))
}

// One removal per permanent and kind for the counters chosen.
export function removalsOf(picks) {
  const removals = []
  for (const { cardId, kind } of picks) {
    const entry = removals.find((item) => item.cardId === cardId && item.kind === kind)
    if (entry) entry.amount += 1
    else removals.push({ cardId, kind, amount: 1 })
  }
  return removals
}

// Put the counters on the receiver, one placement per kind, as `addCounters` (passed in) does. A replacement order to choose
// suspends with `{ decision, state: { placing } }`; `resume` is that state's answer. Undefined once all are placed.
export function placeCounters(ctx, addCounters, cardId, placements, resume) {
  const placing = resume?.state?.placing
  const target = placing?.cardId ?? cardId
  const left = placing?.placements ?? placements
  for (const [index, { kind, amount }] of left.entries()) {
    const inner = index === 0 && placing ? { state: placing.inner, answer: resume.answer } : {}
    const asked = addCounters.execute(ctx, { op: 'addCounters', objects: { card: target }, counterType: kind, amount }, inner)
    if (asked && typeof asked === 'object') {
      return { decision: asked.decision, state: { placing: { cardId: target, placements: left.slice(index), inner: asked.state } } }
    }
    if (asked !== undefined) return asked
  }
  return undefined
}

// --- Merged from counter-putters.mjs ---
// RW1: who put the counters of a `counter-added` event: the controller of the
// effect that put them (the interpreter notes it); beside the event, so events keep their shape.
// DF3: a module of its own, so the damage code can note it too.
// CN1: the shared helper every place that puts counters uses: `counterAddedEvent`
// builds the event (`cardId` and `seatId`, the permanent and its controller, or
// only `seatId` for a player's counters; `counterType`; `amount`) and notes who
// put them. A permanent that enters with counters: its controller put them, or
// the player the effect names (122.6, 122.6a). Counters put while a spell or
// ability resolves: its controller (`noteCounterPutters`, after the resolution;
// a note made earlier stays). Otherwise the event's player (`seatId`): the one
// who activated an ability whose cost puts them, or who controls the permanent.
export const COUNTER_PUTTERS = new WeakMap()
export function noteCounterPutter(event, seatId) {
  if (event?.type === 'counter-added' && Number.isSafeInteger(seatId) && !COUNTER_PUTTERS.has(event)) COUNTER_PUTTERS.set(event, seatId)
}

export function noteCounterPutters(events, seatId) {
  if (!Array.isArray(events)) return
  for (const event of events) noteCounterPutter(event, seatId)
}

// The event for counters put on a permanent (`cardId`) or a player, with the
// player who put them (`putterSeatId`, the event's `seatId` when not given).
export function counterAddedEvent({ cardId, seatId, counterType, amount, ...details }, putterSeatId = seatId) {
  const event = { type: 'counter-added', ...(typeof cardId === 'string' ? { cardId } : {}), seatId, counterType, amount, ...details }
  noteCounterPutter(event, putterSeatId)
  return event
}

// The player who put the counters of a `counter-added` event.
export function counterPutterSeatId(event) {
  if (event?.type !== 'counter-added') return null
  if (COUNTER_PUTTERS.has(event)) return COUNTER_PUTTERS.get(event)
  return Number.isSafeInteger(event.seatId) ? event.seatId : null
}

// --- Merged from regeneration-counts-and-amass.mjs ---
// A15: additive pieces of round 46 (A15).

// ---- Regenerations this turn (701.19): how many times each object regenerated, kept under an enumerable Symbol key of turnState (kept
// across step changes, not in snapshots). An object is its card id and how often that card had left the battlefield (400.7).
const REGENERATIONS = Symbol.for('a15.regenerationsThisTurn')
const objectKey = (card) => `${card.id}:${card.battlefieldExits ?? 0}`

export function noteRegenerated(turnState, card) {
  if (!turnState || !card?.id) return
  const tracker = turnState[REGENERATIONS]?.turnNumber === turnState.turnNumber ? turnState[REGENERATIONS] : { turnNumber: turnState.turnNumber, counts: {} }
  tracker.counts[objectKey(card)] = (tracker.counts[objectKey(card)] ?? 0) + 1
  turnState[REGENERATIONS] = tracker
}

// How many times this object regenerated this turn.
export function timesRegeneratedThisTurn(turnState, card) {
  const tracker = turnState?.[REGENERATIONS]
  return card?.id && tracker?.turnNumber === turnState.turnNumber ? tracker.counts[objectKey(card)] ?? 0 : 0
}

// ---- Amass (701.47a): the Army that gets the counters is also the amass subtype ("It's also a Goblin"): a type-changing effect of
// no end on that object, for an Army that doesn't have the subtype.
export function amassArmySubtypeEffect(turnState, army, subtype, sourceCardId, hasSubtype) {
  if (!army || typeof subtype !== 'string' || hasSubtype) return
  const effects = Array.isArray(turnState.continuousEffects) ? turnState.continuousEffects : (turnState.continuousEffects = [])
  effects.push({ targetCardId: army.id, targetExits: army.battlefieldExits ?? 0, ...(typeof sourceCardId === 'string' ? { sourceCardId } : {}),
    duration: 'permanent', layer: 'type', operation: { type: 'addSubtype', subtype }, id: `amass-${army.id}-${effects.length}-${turnState.nextEffectTimestamp ?? 1}`,
    timestamp: turnState.nextEffectTimestamp ?? 1 })
  turnState.nextEffectTimestamp = (turnState.nextEffectTimestamp ?? 1) + 1
}

// A11R: values noted on a source permanent for the current battlefield object only (CR 400.7).
export function notedOnSource(card) {
  const noted = card?.notedValues
  return noted && noted.exits === (card.battlefieldExits ?? 0) && Array.isArray(noted.values) ? noted.values : []
}

// A11F: who removed the counters of a `counter-removed` event ("When you remove the last ... counter").
const COUNTER_REMOVERS = new WeakMap()
export function noteCounterRemover(event, seatId) {
  if (event && typeof event === 'object' && Number.isSafeInteger(seatId)) COUNTER_REMOVERS.set(event, seatId)
}
export function counterRemoverSeatId(event) {
  return event && typeof event === 'object' ? COUNTER_REMOVERS.get(event) : undefined
}
