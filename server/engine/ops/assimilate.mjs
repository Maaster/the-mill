// Assimilate (CR 701.72 — Star Trek TRK/TRC):
//   701.72a: On the battlefield -> gain control of it, put a +1/+1 counter on it,
//            and it becomes a Borg artifact creature (losing all other creature types).
//   701.72b: In another zone (graveyard, exile, library, hand) -> put it onto the
//            battlefield under your control with a +1/+1 counter on it, and it's a
//            Borg artifact creature (losing all other creature types).
//   701.72c: Linked ability tracking via `assimilatedWithCardId` / `assimilatedWithSourceExits`
//            so `{ assimilatedWithSource: true }` matches permanents assimilated with the source.

import { randomUUID } from 'node:crypto'
import { isBattlefieldEntryProhibitedFromZone } from '../../card-rules.mjs'
import { noteLastingControl } from '../../rules-state/control-effects.mjs'
import { replacedCounterAmount } from '../../rules-state/counter-replacements.mjs'
import { deriveCardCharacteristics, findBattlefieldCard } from '../../rules-characteristics.mjs'
import { putPermanentCardOntoBattlefield } from '../../rules-permanents.mjs'
import { adjustPermanentCounterForRules, getRuntimeArray } from '../../rules-state.mjs'
import { removePermanentFromCombat } from '../combat-restrictions.mjs'
import { counterAddedEvent } from '../counter-helpers.mjs'
import { notePlusOneCounterPutThisTurn } from '../domains/turn-event-tracking.mjs'
import { BINDING_NAME, OBJECT_SET, liveSourceEntry, resolveObjects, resolvePlayer } from '../refs.mjs'
import { optional, string } from '../schema.mjs'
import { defineOp } from './define.mjs'

function pushAssimilateTypeEffects(ctx, cardId, controllerSeatId) {
  const effects = getRuntimeArray(ctx.turnState, 'continuousEffects')
  const ops = [
    { type: 'addCardType', cardType: 'Artifact' },
    { type: 'addCardType', cardType: 'Creature' },
    { type: 'removeCreatureTypes' },
    { type: 'addSubtype', subtype: 'Borg' },
  ]
  for (const operation of ops) {
    effects.push({
      id: randomUUID(),
      sourceCardId: ctx.stackObject?.sourceCardId,
      controllerSeatId,
      targetCardId: cardId,
      layer: 'type',
      duration: 'permanent',
      timestamp: ctx.turnState.nextEffectTimestamp ?? 1,
      operation,
    })
    ctx.turnState.nextEffectTimestamp = (ctx.turnState.nextEffectTimestamp ?? 1) + 1
  }
}

function addOnePlusOneCounter(ctx, seat, card, putterSeatId) {
  const { amount } = replacedCounterAmount(ctx.seats, ctx.turnState, seat, card, '+1/+1', 1, { putterSeatId })
  if (amount <= 0) return
  const added = adjustPermanentCounterForRules(seat, card, '+1/+1', amount, ctx.events)
  if (added > 0) {
    notePlusOneCounterPutThisTurn(ctx.turnState, card.id, seat.id, added)
    const last = ctx.events.at(-1)
    if (last?.type === 'counter-added' && last.cardId === card.id) {
      Object.assign(last, counterAddedEvent(card, seat.id, '+1/+1', added, putterSeatId))
    }
  }
}

function findCardInNonBattlefieldZone(seats, cardId) {
  for (const seat of seats) {
    for (const [field, zone] of [
      ['graveyardCards', 'graveyard'],
      ['exileCards', 'exile'],
      ['mainDeck', 'library'],
      ['handCards', 'hand'],
    ]) {
      const list = seat[field]
      if (!Array.isArray(list)) continue
      const index = list.findIndex((card) => card?.id === cardId)
      if (index >= 0) return { seat, field, zone, index, card: list[index] }
    }
  }
  return null
}

function updateZoneCount(seat, field) {
  if (field === 'graveyardCards') seat.graveyardCount = seat.graveyardCards.length
  else if (field === 'exileCards') seat.exileCount = seat.exileCards.length
  else if (field === 'mainDeck') seat.deckCount = seat.mainDeck.length
  else if (field === 'handCards') seat.handCount = seat.handCards.length
}

function stampAssimilatedLink(ctx, card) {
  if (typeof ctx.stackObject?.sourceCardId !== 'string') return
  const source = liveSourceEntry(ctx)
  const exits = source?.card?.battlefieldExits ?? ctx.stackObject?.cardSnapshot?.battlefieldExits ?? 0
  card.assimilatedWithCardId = ctx.stackObject.sourceCardId
  card.assimilatedWithSourceExits = exits
}

function assimilateOneCard(ctx, cardId, controller) {
  const { seats, turnState, events } = ctx
  // CR 701.72a: Permanent already on the battlefield.
  const bf = findBattlefieldCard(seats, cardId)
  if (bf) {
    const { card, seat } = bf
    let currentSeat = seat
    if (seat.id !== controller.id) {
      const chars = deriveCardCharacteristics(card, turnState.continuousEffects ?? [], seats, turnState)
      if (chars.cantChangeControl !== true) {
        noteLastingControl(card, seat.id, controller.id)
        const idx = seat.battlefieldCards.indexOf(card)
        if (idx >= 0) seat.battlefieldCards.splice(idx, 1)
        seat.battlefieldCount = seat.battlefieldCards.length
        controller.battlefieldCards ??= []
        controller.battlefieldCards.push(card)
        controller.battlefieldCount = controller.battlefieldCards.length
        currentSeat = controller
        removePermanentFromCombat(turnState, card.id)
        events.push({ type: 'permanent-control-changed', cardId: card.id, previousSeatId: seat.id, seatId: controller.id })
      }
    }
    pushAssimilateTypeEffects(ctx, card.id, controller.id)
    addOnePlusOneCounter(ctx, currentSeat, card, controller.id)
    stampAssimilatedLink(ctx, card)
    return { cardId: card.id, seatId: currentSeat.id }
  }

  // CR 701.72b: Permanent card in a non-battlefield zone (graveyard, exile, library, hand).
  const found = findCardInNonBattlefieldZone(seats, cardId)
  if (!found) return null
  const { seat: ownerSeat, field, zone, index, card } = found
  // Only permanent cards can enter the battlefield (CR 304.4 / 307.4 / 701.72b); split '//' first for DFCs/adventures.
  const frontFaceTypeLine = String(card.card_faces?.[0]?.type_line ?? card.type_line ?? '').split('//', 1)[0]
  const head = frontFaceTypeLine.split(/\s+[—-]\s+/, 1)[0]
  if (/\b(?:Instant|Sorcery)\b/i.test(head)) return null
  if (isBattlefieldEntryProhibitedFromZone(seats, card, zone, turnState)) return null

  const prevExiledWithCardId = card.exiledWithCardId
  const prevExiledWithSourceExits = card.exiledWithSourceExits
  ownerSeat[field].splice(index, 1)
  updateZoneCount(ownerSeat, field)
  card.ownerSeatId = Number.isSafeInteger(card.ownerSeatId) ? card.ownerSeatId : ownerSeat.id
  delete card.exiledWithCardId
  delete card.exiledWithSourceExits

  // Place onto the battlefield under controller's control, then apply the +1/+1 counter
  // and permanent Borg artifact creature type-changing effects.
  const result = putPermanentCardOntoBattlefield(seats, turnState, controller, card, events, zone)
  if (!result?.ok || result.entered === false) {
    if (!findBattlefieldCard(seats, card.id) && !findCardInNonBattlefieldZone(seats, card.id)) {
      if (prevExiledWithCardId !== undefined) card.exiledWithCardId = prevExiledWithCardId
      if (prevExiledWithSourceExits !== undefined) card.exiledWithSourceExits = prevExiledWithSourceExits
      ownerSeat[field].splice(Math.min(index, ownerSeat[field].length), 0, card)
      updateZoneCount(ownerSeat, field)
    }
    return null
  }
  const entered = result?.card ?? card
  const enteredBf = findBattlefieldCard(seats, entered.id)
  if (entered && enteredBf) {
    pushAssimilateTypeEffects(ctx, entered.id, enteredBf.seat.id)
    addOnePlusOneCounter(ctx, enteredBf.seat, entered, controller.id)
    stampAssimilatedLink(ctx, entered)
    return { cardId: entered.id, seatId: enteredBf.seat.id }
  }
  return null
}

export const assimilate = defineOp({
  op: 'assimilate',
  fields: {
    card: optional(string({ maxLength: 64 })),
    cardFrom: optional(BINDING_NAME),
    objects: optional(OBJECT_SET),
    bind: optional(BINDING_NAME),
  },
  execute(ctx, step) {
    const controller = resolvePlayer(ctx, 'you')
    if (!controller) return undefined

    const cardIds = []
    if (typeof step.card === 'string' && step.card.length > 0) {
      cardIds.push(step.card)
    }
    if (step.cardFrom !== undefined) {
      const bound = ctx.bindings?.[step.cardFrom]
      for (const entry of Array.isArray(bound) ? bound : bound ? [bound] : []) {
        const id = typeof entry === 'string' ? entry : entry?.cardId ?? entry?.value
        if (typeof id === 'string' && id.length > 0) cardIds.push(id)
      }
    }
    if (step.objects !== undefined) {
      for (const { card } of resolveObjects(ctx, step.objects)) {
        if (typeof card?.id === 'string') cardIds.push(card.id)
      }
    }

    const assimilated = []
    const seen = new Set()
    for (const id of cardIds) {
      if (seen.has(id)) continue
      seen.add(id)
      const placed = assimilateOneCard(ctx, id, controller)
      if (placed) assimilated.push(placed)
    }
    if (step.bind !== undefined) ctx.bindings[step.bind] = assimilated
    return undefined
  },
  describe: () => 'assimilate permanent or permanent card',
})
