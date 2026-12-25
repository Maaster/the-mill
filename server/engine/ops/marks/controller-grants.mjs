// Controller grant marks (ctx, step) recording temporary permissions or turn modifiers.

import { counterAddedEvent } from '../../counter-helpers.mjs'
import { addPlayerEffect } from '../../../rules-state/player-effects.mjs'
import { deriveCardCharacteristics } from '../../../rules-characteristics.mjs'
import { adjustPermanentCounter, getCounterAmount } from '../../../rules-state/rules-counters.mjs'
import { isBattlefieldEntryProhibitedFromZone } from '../../../card-rules.mjs'
import { activatedAbility, triggeredAbility } from '../../ability-builders.mjs'
import { evaluateQuantity } from '../../quantities.mjs'
import { string } from '../../schema.mjs'
import { LAND_CARD, turn, sourceId } from './shared.mjs'
import { sameGraveyardObject } from '../../source-object.mjs'

export const CONTROLLER_GRANTS = {
  nextSpellFlash: (ctx, step) => {
    ctx.turnState.nextSpellFlashPermissions ??= []
    ctx.turnState.nextSpellFlashPermissions.push({
      controllerSeatId: ctx.stackObject.controllerSeatId,
      sourceCardId: sourceId(ctx) ?? '',
      creatureType: step.value,
      grantedAtTurnNumber: turn(ctx),
    })
  },
  artifactSpellCostReduction: (ctx, step) => {
    ctx.turnState.artifactSpellCostReductionsThisTurn ??= []
    ctx.turnState.artifactSpellCostReductionsThisTurn.push({
      controllerSeatId: ctx.stackObject.controllerSeatId,
      sourceCardId: sourceId(ctx) ?? '',
      amount: evaluateQuantity(ctx, step.amount),
      grantedAtTurnNumber: turn(ctx),
    })
  },
  nextFaceDownCreatureSpellCostReduction: (ctx, step) => {
    ctx.turnState.nextFaceDownCreatureSpellCostReductions ??= {}
    ctx.turnState.nextFaceDownCreatureSpellCostReductions[ctx.stackObject.controllerSeatId] = {
      amount: evaluateQuantity(ctx, step.amount), turnNumber: turn(ctx), sourceCardId: sourceId(ctx),
    }
  },
  // Quicksilver Fountain: if every land is an Island, remove all flood
  // counters from lands.
  removeFloodCountersIfAllIslands: (ctx) => {
    const characteristics = (card) =>
      deriveCardCharacteristics(card, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState)
    const lands = ctx.seats.flatMap((seat) => (seat.battlefieldCards ?? []).map((card) => ({ seat, card })))
      .filter(({ card }) => LAND_CARD.test(characteristics(card).typeLine))
    if (lands.length === 0 || lands.some(({ card }) =>
      !/\bIsland\b/i.test(characteristics(card).typeLine.split(/\s+[—-]\s+/, 2)[1] ?? ''))) return
    for (const { seat, card } of lands) {
      const counters = getCounterAmount(card, 'flood')
      if (counters <= 0) continue
      adjustPermanentCounter(card, 'flood', -counters)
      ctx.events.push({ type: 'counter-removed', cardId: card.id, seatId: seat.id, counterType: 'flood', amount: counters })
    }
  },
  // Tap every other artifact; they don't untap while the source is tapped.
  freezeOtherArtifacts: (ctx) => {
    for (const seat of ctx.seats) {
      for (const permanent of seat.battlefieldCards ?? []) {
        if (permanent.id === sourceId(ctx) || !/\bArtifact\b/i.test(deriveCardCharacteristics(
          permanent, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState,
        ).typeLine.split(/\s+[—-]\s+/, 1)[0])) continue
        if (permanent.rotation !== 90) {
          permanent.rotation = 90
          ctx.events.push({ type: 'permanent-became-tapped', cardId: permanent.id, seatId: seat.id,
            name: permanent.name, sourceCardId: sourceId(ctx) })
        }
        permanent.doesNotUntapWhileSourceTappedCardIds = [...new Set([
          ...(permanent.doesNotUntapWhileSourceTappedCardIds ?? []), sourceId(ctx),
        ])]
      }
    }
  },
  // Ward: the targeting spell or ability's controller is asked to pay
  // (data: targetStackObjectId, payerSeatId, amount).
  wardPaymentRequested: (ctx, step) => {
    const target = (ctx.turnState.stack ?? []).find((item) => item.id === step.data?.targetStackObjectId
      && ['spell', 'activatedAbility', 'triggeredAbility'].includes(item.kind))
    if (!target) return
    ctx.turnState.pendingWardPayment = { targetStackObjectId: target.id, payerSeatId: step.data.payerSeatId,
      amount: step.data.amount }
    ctx.events.push({ type: 'ward-payment-requested', targetStackObjectId: target.id,
      payerSeatId: step.data.payerSeatId, amount: step.data.amount })
  },
  // The source and the sacrificed cards (data.cardIds) are exiled from
  // graveyards (Sword of the Ages).
  graveyardCardsExiled: (ctx, step) => {
    const exileIds = new Set([sourceId(ctx), ...(step.data?.cardIds ?? [])])
    for (const owner of ctx.seats) {
      for (const id of exileIds) {
        const index = owner.graveyardCards?.findIndex((card) => card.id === id) ?? -1
        if (index < 0) continue
        const [card] = owner.graveyardCards.splice(index, 1)
        owner.graveyardCount = owner.graveyardCards.length
        owner.exileCards ??= []
        owner.exileCards.push(card)
        owner.exileCount = owner.exileCards.length
        ctx.events.push({ type: 'card-exiled', seatId: owner.id, cardId: card.id })
      }
    }
  },
  // Cards the controller owns that were exiled with the source may be played
  // this turn.
  linkedExilePlayPermission: (ctx) => {
    const controllerSeatId = ctx.stackObject.controllerSeatId
    for (const exileSeat of ctx.seats) {
      for (const exiledCard of exileSeat.exileCards ?? []) {
        if (exiledCard.exiledWithCardId !== sourceId(ctx) || (exiledCard.ownerSeatId ?? exileSeat.id) !== controllerSeatId) {
          continue
        }
        exiledCard.landImpulsePermission = { controllerSeatId, sourceCardId: sourceId(ctx), kind: 'play',
          duration: 'endOfCurrentTurn', grantedAtTurnNumber: turn(ctx) }
      }
    }
  },
  // The source returns from its owner's graveyard to the battlefield with a
  // finality counter.
  sourceReturnsWithFinality: (ctx) => {
    const owner = ctx.seats.find((seat) => seat.graveyardCards?.some((card) => card.id === sourceId(ctx)))
    const cardIndex = owner?.graveyardCards?.findIndex((card) => card.id === sourceId(ctx)) ?? -1
    const candidate = cardIndex >= 0 ? owner.graveyardCards[cardIndex] : null
    if (!owner || !candidate || !sameGraveyardObject(ctx) || isBattlefieldEntryProhibitedFromZone(ctx.seats, candidate, 'graveyard')) return
    const [card] = owner.graveyardCards.splice(cardIndex, 1)
    owner.graveyardCount = owner.graveyardCards.length
    card.rotation = 0
    card.finalityCounters = 1
    card.enteredTurnNumber = turn(ctx)
    card.ownerSeatId = Number.isSafeInteger(card.ownerSeatId) ? card.ownerSeatId : owner.id
    owner.battlefieldCards ??= []
    owner.battlefieldCards.push(card)
    owner.battlefieldCount = owner.battlefieldCards.length
    ctx.events.push({ type: 'permanent-entered', cardId: card.id, seatId: owner.id, cardName: card.name,
      scryfallUri: card.scryfall_uri }, counterAddedEvent({ cardId: card.id, seatId: owner.id,
      counterType: 'finality', amount: 1, remaining: 1 }, owner.id))
  },
  // The turn order reverses (or reverses back).
  turnOrderReversed: (ctx) => {
    ctx.turnState.turnOrderReversed = ctx.turnState.turnOrderReversed !== true
    ctx.events.push({
      type: 'turn-order-reversed',
      seatId: ctx.stackObject.controllerSeatId,
      reversed: ctx.turnState.turnOrderReversed,
    })
  },
  topGraveyardSpellPermission: (ctx) => {
    addPlayerEffect(ctx.turnState, { kind: 'mayCastTopGraveyardSpell', seatId: ctx.stackObject.controllerSeatId,
      expires: 'endOfTurn', ...(typeof sourceId(ctx) === 'string' ? { sourceCardId: sourceId(ctx) } : {}) },
    { unique: true })
  },
}
