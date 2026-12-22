// Putting cards from hand onto the battlefield, manifesting/cloaking top cards, face-down casting, and moving hand cards.

import { randomUUID } from 'node:crypto'
import { isBattlefieldEntryProhibitedFromZone } from '../../card-rules.mjs'
import {
  applyEntryBloodthirst,
  canAuraEnchantCreature,
  putFaceDownCardOntoBattlefield,
  putPermanentCardOntoBattlefield,
  putSourceFromHandOntoBattlefieldForRules,
} from '../../rules-permanents.mjs'
import { adjustPermanentCounterForRules } from '../../rules-state.mjs'
import { replacedCounterAmount } from '../../rules-state/counter-replacements.mjs'
import { moveCardToExile, moveCardToLibrary } from '../../table/card-movement.mjs'
import { linkExiledCard } from '../exile-and-escape-helpers.mjs'
import { OBJECT_FILTER, matchesObject } from '../filters.mjs'
import { QUANTITY, evaluateQuantity } from '../quantities.mjs'
import { BINDING_NAME, OBJECT_SET, PLAYER_REF, bindEnteredPermanent, resolveObjects, resolvePlayer } from '../refs.mjs'
import { arrayOf, boolean, integer, literal, object, optional, string } from '../schema.mjs'
import { defineOp } from './define.mjs'

function runHandHelper(helper, ctx, step, instruction) {
  const error = helper(ctx.seats, ctx.turnState, ctx.stackObject, instruction, ctx.events)
  return error ? step.error ?? error : undefined
}

// battlefield. The card is given (`card`) or comes from a binding (`cardFrom`:
// { value } from chooseOption, or { cardId }); nothing happens if it is no
// longer a creature card in hand.
export const putHandCreatureOntoBattlefield = defineOp({
  op: 'putHandCreatureOntoBattlefield',
  fields: { card: optional(string({ maxLength: 64 })), cardFrom: optional(BINDING_NAME) },
  execute(ctx, step) {
    const bound = step.cardFrom === undefined ? null : ctx.bindings[step.cardFrom]
    const entry = Array.isArray(bound) ? bound[0] : bound
    const cardId = step.card ?? (typeof entry === 'string' ? entry : entry?.cardId ?? entry?.value)
    const controller = ctx.seats.find((seat) => seat.id === ctx.stackObject.controllerSeatId && !seat.isEliminated)
    const handIndex = controller?.handCards?.findIndex((card) => card.id === cardId) ?? -1
    const card = handIndex >= 0 ? controller.handCards[handIndex] : null
    if (!card || card.isToken === true || !/\bCreature\b/i.test((card.type_line ?? '').split('//', 1)[0])
      || isBattlefieldEntryProhibitedFromZone(ctx.seats, card, 'hand', ctx.turnState)) return undefined
    controller.handCards.splice(handIndex, 1)
    controller.handCount = controller.handCards.length
    card.ownerSeatId = Number.isSafeInteger(card.ownerSeatId) ? card.ownerSeatId : controller.id
    const result = putPermanentCardOntoBattlefield(ctx.seats, ctx.turnState, controller, card, ctx.events, 'hand')
    if (!result.ok || !result.entered) {
      controller.handCards.splice(handIndex, 0, card)
      controller.handCount = controller.handCards.length
      return result.ok ? undefined : step.error ?? result.error
    }
    return undefined
  },
  describe: () => 'put a creature card from hand onto the battlefield',
})

// Put a permanent card from the player's hand onto the battlefield (applying
// entry replacements and enter-tapped rules), or face down as a manifest.
// The card is given (`card`) or comes from a binding (`cardFrom`); nothing
// happens if it left the hand or can't enter from there.
const tapEnteredPermanent = (ctx, cardId) => {
  const entered = ctx.seats.flatMap((seat) => seat.battlefieldCards ?? []).find((card) => card.id === cardId)
  if (entered) entered.rotation = 90
}
function putOneHandPermanent(ctx, step, cardId) {
    const seat = resolvePlayer(ctx, step.player)
    const handIndex = seat?.handCards?.findIndex((card) => card.id === cardId) ?? -1
    const card = handIndex >= 0 ? seat.handCards[handIndex] : null
    if (!card || isBattlefieldEntryProhibitedFromZone(ctx.seats, card, 'hand')) return undefined
    seat.handCards.splice(handIndex, 1)
    seat.handCount = seat.handCards.length
    card.ownerSeatId = Number.isSafeInteger(card.ownerSeatId) ? card.ownerSeatId : seat.id
    if (step.manifest || step.cloak) {
      const permanent = putFaceDownCardOntoBattlefield(seat, card, step.cloak ? 'cloak' : 'manifest', ctx.turnState)
      seat.battlefieldCount = seat.battlefieldCards.length
      ctx.events.push({ type: 'permanent-entered', cardId: permanent.id, seatId: seat.id,
        cardName: 'Face-down creature', typeLine: 'Creature' })
      if (step.bind) ctx.bindings[step.bind] = [...(Array.isArray(ctx.bindings[step.bind]) ? ctx.bindings[step.bind] : []), { cardId: permanent.id, seatId: seat.id }]
      return undefined
    }
    // A12: "put an Aura card from your hand onto the battlefield attached to it": the Aura enters attached to the first object of
    // `attachTo` (it isn't cast and doesn't target, 303.4f); if it can't legally enchant that object, or the object is gone, it stays
    // in the hand (303.4g).
    const host = step.attachTo === undefined ? null : resolveObjects(ctx, step.attachTo)[0]
    if (step.attachTo !== undefined && (!host || !canAuraEnchantCreature(card, host, seat.id, ctx.seats, ctx.turnState))) {
      seat.handCards.splice(handIndex, 0, card)
      seat.handCount = seat.handCards.length
      return undefined
    }
    const countedCounters = step.plusOneCountersCount === undefined
      || (step.plusOneCountersIf !== undefined && !matchesObject(ctx, card, seat, step.plusOneCountersIf)) ? 0
      : Math.max(0, Math.min(999, evaluateQuantity(ctx, step.plusOneCountersCount)))
    const plannedExtraCounters = (step.extraCounters ?? []).flatMap((entry) => {
      if (entry.if !== undefined && !matchesObject(ctx, card, seat, entry.if)) return []
      const count = Math.max(0, Math.min(999, evaluateQuantity(ctx, entry.count)))
      return count > 0 ? [{ counterType: entry.counterType, amount: count }] : []
    })
    const controller = step.underYourControl ? resolvePlayer(ctx, 'you') ?? seat : seat
    const result = putPermanentCardOntoBattlefield(ctx.seats, ctx.turnState, controller, card, ctx.events, 'hand')
    if (!result.ok || !result.entered) {
      seat.handCards.splice(handIndex, 0, card)
      seat.handCount = seat.handCards.length
      return result.ok ? undefined : step.error ?? result.error
    }
    if (host) {
      card.attachedToCardId = host.card.id
      ctx.events.push({ type: 'aura-attached', cardId: card.id, seatId: seat.id, targetCardId: host.card.id })
    }
    if (step.tapped) tapEnteredPermanent(ctx, card.id)
    if (Number.isSafeInteger(step.plusOneCounters) && step.plusOneCounters > 0) {
      applyEntryBloodthirst(card, step.plusOneCounters, seat, ctx.events, ctx.seats, ctx.turnState)
    }
    if (countedCounters > 0) applyEntryBloodthirst(card, countedCounters, seat, ctx.events, ctx.seats, ctx.turnState)
    for (const extra of plannedExtraCounters) {
      const { amount } = replacedCounterAmount(ctx.seats, ctx.turnState, controller, card, extra.counterType, extra.amount, { putterSeatId: controller.id })
      if (amount > 0) adjustPermanentCounterForRules(controller, card, extra.counterType, amount, ctx.events, ctx.turnState)
    }
    bindEnteredPermanent(ctx, step.bind, card.id)
    return undefined
  }

export const putHandPermanent = defineOp({
  op: 'putHandPermanent',
  fields: {
    player: PLAYER_REF,
    card: optional(string({ maxLength: 64 })),
    cardFrom: optional(BINDING_NAME),
    manifest: optional(boolean()),
    cloak: optional(boolean()),
    // XR1: it enters tapped.
    tapped: optional(literal(true)),
    // P2D: enters with this many +1/+1 counters on it.
    plusOneCounters: optional(integer({ min: 1, max: 20 })),
    // A11N: a counted number of +1/+1 counters ("it enters with a number of +1/+1 counters on it equal to the number of lands you control").
    plusOneCountersCount: optional(QUANTITY),
    // A11N: only for a card matching this filter as it is put ("if its mana cost contains {X}").
    plusOneCountersIf: optional(OBJECT_FILTER),
    // TRK P02: conditional typed entry counters ("enters with X +1/+1 counters if it's a creature and X charge counters if it's a Spacecraft").
    extraCounters: optional(arrayOf(object({
      counterType: string({ maxLength: 40 }),
      count: QUANTITY,
      if: optional(OBJECT_FILTER),
    }), { min: 1, max: 4 })),
    // RC2: bind the card put onto the battlefield for later steps.
    bind: optional(BINDING_NAME),
    // A12: an Aura card enters attached to this object.
    attachTo: optional(OBJECT_SET),
    // B23: from another player's hand, under the ability controller's control ("put a creature card from it onto the battlefield under your control").
    underYourControl: optional(literal(true)),
  },
  execute(ctx, step) {
    const bound = step.cardFrom === undefined ? null : ctx.bindings[step.cardFrom]
    // V10G: a binding of several chosen cards ("any number of permanent cards from your hand") puts each in turn.
    const ids = step.card !== undefined ? [step.card] : (Array.isArray(bound) ? bound : [bound]).map((entry) => entry?.cardId ?? entry?.value)
    if (step.bind) ctx.bindings[step.bind] = []
    for (const cardId of ids) {
      const error = putOneHandPermanent(ctx, step, cardId)
      if (error) return error
    }
    return undefined
  },
  describe: () => 'put a permanent card from hand onto the battlefield',
})

// LR3: manifest the top N cards of a player's library (701.40a), one at a
// time: each is put onto the battlefield face down as a 2/2 creature. A card
// that can't enter the battlefield from the library stays on top, and no more
// are manifested. `bind` names the manifested permanents for later steps
// ("then put two +1/+1 counters on it").
export const manifestTop = defineOp({
  op: 'manifestTop',
  fields: { player: PLAYER_REF, controller: optional(PLAYER_REF), cloak: optional(literal(true)),
    count: optional(QUANTITY), bind: optional(BINDING_NAME) },
  execute(ctx, step) {
    const seat = resolvePlayer(ctx, step.player)
    const controller = step.controller === undefined ? seat : resolvePlayer(ctx, step.controller)
    const manifested = []
    if (step.bind) ctx.bindings[step.bind] = manifested
    if (!seat || !controller || !Array.isArray(seat.mainDeck) || !Array.isArray(controller.battlefieldCards)) return undefined
    const count = step.count === undefined ? 1 : Math.max(0, Math.min(100, evaluateQuantity(ctx, step.count)))
    for (let index = 0; index < count && seat.mainDeck.length > 0; index += 1) {
      const card = seat.mainDeck.at(-1)
      if (isBattlefieldEntryProhibitedFromZone(ctx.seats, card, 'library')) break
      seat.mainDeck.pop()
      card.ownerSeatId = Number.isSafeInteger(card.ownerSeatId) ? card.ownerSeatId : seat.id
      seat.deckCount = seat.mainDeck.length
      const permanent = putFaceDownCardOntoBattlefield(controller, card, step.cloak === true ? 'cloak' : 'manifest', ctx.turnState)
      controller.battlefieldCount = controller.battlefieldCards.length
      ctx.events.push({ type: 'permanent-entered', cardId: permanent.id, seatId: controller.id,
        cardName: 'Face-down creature', typeLine: 'Creature' })
      manifested.push({ cardId: permanent.id, seatId: controller.id })
    }
    return undefined
  },
  describe: () => 'manifest the top cards of a library',
})

export const castCreatureFaceDown = defineOp({
  op: 'castCreatureFaceDown',
  // No `card` (an optional choice that was skipped): nothing happens.
  fields: { card: optional(string({ maxLength: 64 })), xValue: optional(integer({ min: 0, max: 99 })) },
  execute(ctx, step) {
    const controller = ctx.seats.find((seat) => seat.id === ctx.stackObject.controllerSeatId)
    const hand = controller?.handCards
    const index = hand?.findIndex((item) => item.id === step.card) ?? -1
    const card = index >= 0 ? hand[index] : null
    const xValue = step.xValue ?? ctx.stackObject.xValue
    if (!controller || !card || !/\bCreature\b/i.test((card.type_line ?? '').split('//', 1)[0])
      || !Number.isSafeInteger(xValue) || Number(card.cmc ?? 0) > xValue
      || isBattlefieldEntryProhibitedFromZone(ctx.seats, card, 'hand')) return undefined
    hand.splice(index, 1)
    controller.handCount = hand.length
    const spell = {
      id: randomUUID(), kind: 'spell', controllerSeatId: controller.id,
      ownerSeatId: Number.isSafeInteger(card.ownerSeatId) ? card.ownerSeatId : controller.id,
      sourceCardId: card.id, cardSnapshot: structuredClone(card),
      label: 'Face-down creature spell', permanentType: 'creature',
      morphCast: true, illusionaryMaskCast: true, sourceZone: 'hand',
      targets: [], instructions: [],
    }
    ctx.turnState.stack ??= []
    ctx.turnState.stack.push(spell)
    ctx.events.push({
      type: 'spell-cast', cardId: card.id, cardName: 'Face-down card',
      typeLine: 'Creature', spellType: 'Creature', spellColors: [],
      spellIsColorless: true, seatId: controller.id, sourceZone: 'hand',
      manaValue: 0, stackObjectId: spell.id, stackObjectSnapshot: structuredClone(spell),
      faceDownCast: true,
    })
    return undefined
  },
  describe: () => 'cast a creature face down',
})

// Move the chosen cards (`cards`, a binding) from a player's hand into their
// owner's exile, or onto the top of their owner's library with the binding's
// first card on top (H1: "target opponent exiles a card from their hand",
// "puts two cards from their hand on top of their library in any order").
export const moveHandCards = defineOp({
  op: 'moveHandCards',
  // LR5: 'libraryBottom' too; in either library position the first card ends
  // on top or on the very bottom.
  // S7M: `exiledWith`: the cards exiled are linked to the source ("each player returns the cards they own exiled with it").
  // B6: `libraryDepth`: with 'libraryTop', beneath that many cards of the library ("third from the top": 2).
  fields: { cards: BINDING_NAME, to: literal('exile', 'libraryTop', 'libraryBottom'), exiledWith: optional(literal(true)),
    libraryDepth: optional(integer({ min: 1, max: 99 })) },
  execute(ctx, step) {
    const bound = ctx.bindings[step.cards]
    const ids = (Array.isArray(bound) ? bound : bound ? [bound] : []).map((entry) => entry?.cardId).filter((id) => typeof id === 'string')
    for (const cardId of step.to === 'exile' ? ids : [...ids].reverse()) {
      const holder = ctx.seats.find((seat) => seat.handCards?.some((card) => card.id === cardId))
      const card = holder?.handCards.find((item) => item.id === cardId)
      if (!holder || !card) continue
      const ownerSeatId = Number.isSafeInteger(card.ownerSeatId) ? card.ownerSeatId : holder.id
      const payload = { id: cardId, sourceZone: 'hand', sourceSeatId: holder.id, targetSeatId: ownerSeatId }
      const moved = step.to === 'exile' ? moveCardToExile(ctx.seats, payload)
        : moveCardToLibrary(ctx.seats, { ...payload, position: step.to === 'libraryBottom' ? 'bottom' : 'top' })
      if (!moved.ok) return step.error ?? moved.error
      if (step.libraryDepth !== undefined && step.to === 'libraryTop') {
        const library = ctx.seats.find((seat) => seat.id === ownerSeatId)?.mainDeck ?? []
        const index = library.findIndex((item) => item.id === cardId)
        if (index >= 0) library.splice(Math.max(0, library.length - 1 - step.libraryDepth), 0, ...library.splice(index, 1))
      }
      if (step.exiledWith && step.to === 'exile') {
        const exiled = ctx.seats.find((seat) => seat.id === ownerSeatId)?.exileCards?.find((item) => item.id === cardId)
        if (exiled) linkExiledCard(exiled, ctx.stackObject)
      }
      ctx.events.push(step.to === 'exile'
        ? { type: 'card-exiled', seatId: holder.id, cardId, cardName: card.name }
        : { type: 'card-moved', cardId, cardName: card.name, ownerSeatId, from: 'hand', to: step.to })
    }
    return undefined
  },
  describe: (step) => step.to === 'exile' ? 'exile cards from a hand'
    : `put cards from a hand on the ${step.to === 'libraryBottom' ? 'bottom' : 'top'} of a library`,
})


export const putSourceFromHand = defineOp({
  op: 'putSourceFromHand',
  fields: { tapped: optional(boolean()) },
  execute: (ctx, step) => runHandHelper(putSourceFromHandOntoBattlefieldForRules, ctx, step,
    step.tapped !== undefined ? { tapped: step.tapped } : {}),
  describe: () => 'put the source onto the battlefield',
})
