// SU1: time counters put on or removed from a card in exile ("remove a time
// counter from this card", "put a time counter on this card" of a suspended
// card; permanents use addCounters / removeCounters). Each counter is reported
// as its own `counter-added` / `counter-removed` event (counterType 'time',
// seatId the card's owner), so "whenever a time counter is removed from this
// card while it's exiled" triggers once per counter. When the last counter
// comes off a suspended card, `suspend-last-counter-removed` follows: its
// owner may cast it (the suspend trigger, card-rules).

import { QUANTITY, evaluateQuantity } from '../quantities.mjs'
import { BINDING_NAME } from '../refs.mjs'
import { literal, optional, string } from '../schema.mjs'
import { putTimeCountersOnExiledCard } from '../exile-and-escape-helpers.mjs'
import { defineOp } from './define.mjs'

// The card in some player's exile: the ability's source, or the first card of a binding.
function exiledCard(ctx, step) {
  const bound = step.cardFrom === undefined ? undefined : [ctx.bindings?.[step.cardFrom]].flat()[0]
  const cardId = step.source === true ? ctx.stackObject.sourceCardId : step.card ?? bound?.cardId ?? bound?.value
  if (typeof cardId !== 'string') return null
  for (const seat of ctx.seats) {
    const card = (seat.exileCards ?? []).find((item) => item.id === cardId)
    if (card) return { card, seat }
  }
  return null
}

export function changeExiledCardTimeCounters(ctx, card, ownerSeatId, change, amount) {
  let changed = 0
  for (let index = 0; index < amount; index += 1) {
    const current = Number.isSafeInteger(card.timeCounters) ? card.timeCounters : 0
    if (change === 'remove' && current <= 0) break
    if (change === 'add' && current >= 999) break
    card.timeCounters = current + (change === 'add' ? 1 : -1)
    changed += 1
    ctx.events.push({ type: change === 'add' ? 'counter-added' : 'counter-removed', cardId: card.id, seatId: ownerSeatId,
      counterType: 'time', amount: 1, remaining: card.timeCounters, inExile: true,
      removedBySeatId: ctx.stackObject.controllerSeatId })
    if (change === 'remove' && card.timeCounters === 0 && card.suspendInExile === true) {
      card.suspendReadyToCast = true
      ctx.events.push({ type: 'suspend-last-counter-removed', cardId: card.id, seatId: card.suspendControllerSeatId,
        name: card.name, typeLine: card.type_line, scryfallUri: card.scryfall_uri, keywords: card.keywords ?? [],
        timeCounters: 0, suspendInExile: true, suspendControllerSeatId: card.suspendControllerSeatId })
    }
  }
  return changed
}

export const changeExiledTimeCounters = defineOp({
  op: 'changeExiledTimeCounters',
  fields: {
    // The ability's own card ("this card"), or a card bound by an earlier step.
    source: optional(literal(true)),
    cardFrom: optional(BINDING_NAME),
    change: literal('add', 'remove'),
    amount: QUANTITY,
  },
  execute(ctx, step) {
    if ((step.source === true) === (step.cardFrom !== undefined)) return step.error ?? 'Name the card: the source or a binding.'
    const found = exiledCard(ctx, step)
    if (!found) return undefined
    const amount = evaluateQuantity(ctx, step.amount)
    if (!Number.isSafeInteger(amount) || amount <= 0) return undefined
    changeExiledCardTimeCounters(ctx, found.card, found.card.ownerSeatId ?? found.seat.id, step.change, Math.min(amount, 999))
    return undefined
  },
  describe: (step) => `${step.change} time counters on a card in exile`,
})

// "Exile <it> ... Put N time counters on it. If it doesn't have suspend, it
// gains suspend" (Suspend, Delay, Kang Prime): the card, already in exile (a
// `card` id, or the first card of `cardFrom`), gets the counters and is
// suspended; its owner removes them at their upkeeps (702.62b). A token that
// was exiled has ceased to exist; nothing happens.
export const suspendExiledCard = defineOp({
  op: 'suspendExiledCard',
  fields: {
    card: optional(string({ maxLength: 64 })),
    cardFrom: optional(BINDING_NAME),
    amount: QUANTITY,
  },
  execute(ctx, step) {
    if ((step.card !== undefined) === (step.cardFrom !== undefined)) return step.error ?? 'Name the exiled card.'
    const found = exiledCard(ctx, step)
    if (!found || found.card.isToken === true) return undefined
    const amount = evaluateQuantity(ctx, step.amount)
    if (!Number.isSafeInteger(amount) || amount <= 0) return undefined
    putTimeCountersOnExiledCard(found.card, found.card.ownerSeatId ?? found.seat.id, Math.min(amount, 999), { gainsSuspend: true })
    ctx.events.push({ type: 'suspend-applied', cardId: found.card.id, seatId: found.card.ownerSeatId ?? found.seat.id,
      timeCounters: found.card.timeCounters })
    return undefined
  },
  describe: () => 'put time counters on an exiled card; it gains suspend',
})
