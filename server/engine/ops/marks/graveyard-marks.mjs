// Unearth, jump-start, escape, and graveyard return/exile marks.

import { getCardRuleDefinition, isBattlefieldEntryProhibitedFromZone, isHistoricCard } from '../../../card-rules.mjs'
import {
  deriveCardCharacteristics,
  findBattlefieldCard,
  hasKeyword,
  isCreature,
  restoreAwakenedLandCharacteristics,
} from '../../../rules-characteristics.mjs'
import {
  applyEntryBloodthirst,
  bloodthirstCounterAmount,
  findAvailableBattlefieldPosition,
} from '../../../rules-permanents.mjs'
import {
  clearCardAttachments,
  countBattlefieldExit,
  markCardDiscardedThisTurn,
  sacrificePermanentForRules,
} from '../../../rules-state.mjs'
import { initializeKeywordCounters } from '../../../rules-state/rules-graveyard-returns.mjs'
import {
  moveCardToBattlefield,
  moveCardToExile,
  moveCardToGraveyard,
  moveCardToHand,
} from '../../../table/card-movement.mjs'
import { loseGameProgram } from '../../common-programs.mjs'
import { opponentsProhibitDiscardOrSacrifice } from '../../domains/planeswalkers-and-loyalty.mjs'
import { resolvePlayer } from '../../refs.mjs'
import { string } from '../../schema.mjs'
import { sameGraveyardObject } from '../../source-object.mjs'
import { CREATURE_CARD, INSTANT_OR_SORCERY, sourceId, turn } from './shared.mjs'

export const GRAVEYARD_ZONE_MARKS = {
  // Unearth: the creature card named by `card` returns from its graveyard
  // under the controller's control with haste; it is exiled at end of turn.
  unearthed: (ctx, step) => {
    const { seats, turnState, stackObject } = ctx
    const owner = seats.find((seat) => seat.graveyardCards?.some((card) => card.id === step.card))
    const controller = seats.find((seat) => seat.id === stackObject.controllerSeatId && !seat.isEliminated)
    const card = owner?.graveyardCards.find((item) => item.id === step.card)
    // V5H: any permanent card ("each artifact card in your graveyard has unearth"), not only a creature card.
    if (!owner || !controller || !card || !/\b(Creature|Artifact|Enchantment|Land|Planeswalker|Battle)\b/i.test(String(card.type_line ?? '').split('//', 1)[0])
      || isBattlefieldEntryProhibitedFromZone(seats, card, 'graveyard')) return undefined
    const keywordCounterError = initializeKeywordCounters(card)
    if (keywordCounterError) return keywordCounterError
    owner.graveyardCards.splice(owner.graveyardCards.indexOf(card), 1)
    owner.graveyardCount = owner.graveyardCards.length
    card.ownerSeatId = Number.isSafeInteger(card.ownerSeatId) ? card.ownerSeatId : owner.id
    card.rotation = 0
    card.enteredTurnNumber = turnState.turnNumber
    card.unearthThisTurn = true
    card.unearthControllerSeatId = controller.id
    card.unearthTurnNumber = turnState.turnNumber
    const characteristics = () => deriveCardCharacteristics(card, turnState.continuousEffects ?? [], seats, turnState)
    if (!hasKeyword(characteristics(), 'Haste')) {
      card.keywords = [...(card.keywords ?? []), 'Haste']
      card.unearthGrantedHaste = true
    }
    if (hasKeyword(characteristics(), 'Echo')) card.echoDue = true
    const position = findAvailableBattlefieldPosition(controller)
    delete card.powerUpUsed
    controller.battlefieldCards.push({ ...card, ...position, rotation: 0 })
    ctx.events.push({ type: 'permanent-entered', cardId: card.id, seatId: controller.id, cardName: card.name,
      scryfallUri: card.scryfall_uri })
    return undefined
  },
  // Unearth's end-of-turn exile of the permanent named by `card`.
  unearthedExiled: (ctx, step) => {
    const { seats } = ctx
    const target = findBattlefieldCard(seats, step.card)
    if (!target || target.card.unearthThisTurn !== true) return undefined
    restoreAwakenedLandCharacteristics(target.card)
    clearCardAttachments(seats, target.card.id)
    target.seat.battlefieldCards.splice(target.seat.battlefieldCards.indexOf(target.card), 1)
    countBattlefieldExit(target.card)
    const ownerSeatId = Number.isSafeInteger(target.card.ownerSeatId) ? target.card.ownerSeatId : target.seat.id
    const owner = seats.find((seat) => seat.id === ownerSeatId) ?? target.seat
    if (target.card.unearthGrantedHaste) {
      target.card.keywords = target.card.keywords.filter((keyword) => keyword.toLocaleLowerCase('en') !== 'haste')
    }
    for (const field of ['unearthGrantedHaste', 'unearthThisTurn', 'unearthControllerSeatId', 'unearthTurnNumber',
      'blitzDeathDraw', 'blitzSacrificeTurnNumber', 'blitzHasteUntilTurnEnd', 'dashHasteUntilTurnEnd',
      'dashReturnTurnNumber', 'riotHasteUntilTurnEnd']) delete target.card[field]
    owner.exileCards ??= []
    owner.exileCards.push(target.card)
    owner.exileCount = owner.exileCards.length
    return undefined
  },
  // The nontoken nonland card named by `card` in the controller's graveyard
  // is exiled with two time counters and gains suspend.
  graveyardCardSuspendedWithTwoTimeCounters: (ctx, step) => {
    const graveyard = ctx.seats.find((seat) => seat.id === ctx.stackObject.controllerSeatId
      && seat.graveyardCards?.some((card) => card.id === step.card))
    const card = graveyard?.graveyardCards.find((item) => item.id === step.card)
    if (!graveyard || !card || card.isToken === true || /\bLand\b/i.test(card.type_line ?? '')) return undefined
    graveyard.graveyardCards.splice(graveyard.graveyardCards.indexOf(card), 1)
    graveyard.graveyardCount = graveyard.graveyardCards.length
    graveyard.exileCards ??= []
    card.timeCounters = 2
    card.suspendInExile = true
    card.suspendControllerSeatId = ctx.stackObject.controllerSeatId
    card.suspendReadyToCast = false
    card.suspendGrantedInExile = !(card.keywords ?? []).some((keyword) =>
      typeof keyword === 'string' && keyword.toLocaleLowerCase('en') === 'suspend')
    graveyard.exileCards.push(card)
    ctx.events.push({ type: 'card-exiled', cardId: card.id, seatId: graveyard.id, sourceCardId: sourceId(ctx) },
      { type: 'suspend-applied', cardId: card.id, seatId: graveyard.id, timeCounters: 2 })
    return undefined
  },
  // The graveyard card named by `card` goes on top of its graveyard
  // owner's library (Lodestone Bauble).
  graveyardCardPutOnLibraryTop: (ctx, step) => {
    const seat = ctx.seats.find((item) => item.graveyardCards?.some((card) => card.id === step.card))
    if (!seat) return undefined
    const card = seat.graveyardCards.find((item) => item.id === step.card)
    seat.graveyardCards.splice(seat.graveyardCards.indexOf(card), 1)
    seat.graveyardCount = seat.graveyardCards.length
    seat.mainDeck ??= []
    seat.mainDeck.push(card)
    seat.deckCount = seat.mainDeck.length
    return undefined
  },
  // Undying and persist: the nontoken creature card named by `card` returns
  // from its graveyard to the battlefield under its owner's control with a
  // +1/+1 or -1/-1 counter (data.counterType: 'plusOne' or 'minusOne').
  returnedWithCounter: (ctx, step) => {
    const { seats, turnState } = ctx
    const counterType = step.data?.counterType
    const graveyard = seats.find((seat) => seat.graveyardCards?.some((card) => card.id === step.card))
    const card = graveyard?.graveyardCards.find((item) => item.id === step.card)
    if (!graveyard || !card || card.isToken === true || !CREATURE_CARD.test(card.type_line ?? '')
      || isBattlefieldEntryProhibitedFromZone(seats, card, 'graveyard')) return undefined
    const ownerSeatId = Number.isSafeInteger(card.ownerSeatId) ? card.ownerSeatId : graveyard.id
    const owner = seats.find((seat) => seat.id === ownerSeatId && !seat.isEliminated)
    if (!owner) return undefined
    const bloodthirst = bloodthirstCounterAmount(card, owner.id, seats, turnState)
    if (!bloodthirst.ok) return bloodthirst.error
    graveyard.graveyardCards.splice(graveyard.graveyardCards.indexOf(card), 1)
    graveyard.graveyardCount = graveyard.graveyardCards.length
    owner.battlefieldCards ??= []
    const position = findAvailableBattlefieldPosition(owner)
    const returnedCard = {
      ...card, powerUpUsed: false, ownerSeatId, isFlipped: false, isTransformed: false, rotation: 0,
      x: position.x, y: position.y, enteredTurnNumber: turnState.turnNumber, damageMarked: 0,
      deathtouchDamageMarked: false,
      plusOneCounters: counterType === 'plusOne' ? 1 : 0,
      minusOneCounters: counterType === 'minusOne' ? 1 : 0,
      showPlusOneCounters: counterType === 'plusOne',
      isRenowned: false,
    }
    const keywordCounterError = initializeKeywordCounters(returnedCard)
    if (keywordCounterError) return keywordCounterError
    applyEntryBloodthirst(returnedCard, bloodthirst.amount, owner, ctx.events, ctx.seats, ctx.turnState)
    owner.battlefieldCards.push(returnedCard)
    ctx.events.push({ type: 'permanent-entered', cardId: returnedCard.id, seatId: owner.id, cardName: returnedCard.name,
      scryfallUri: returnedCard.scryfall_uri })
    ctx.events.push({ type: 'creature-returned', cardId: returnedCard.id, seatId: owner.id,
      counterType: counterType === 'plusOne' ? '+1/+1' : '-1/-1' })
    return undefined
  },
  // The creature card named by `card` in any graveyard enters the battlefield
  // under the controller's control; when it dies, its owner loses the game
  // (The Deck of Many Things).
  graveyardCreatureStolenOwnerLosesOnDeath: (ctx, step) => {
    const chooser = ctx.seats.find((seat) => seat.id === ctx.stackObject.controllerSeatId && !seat.isEliminated)
    const owner = ctx.seats.find((seat) => seat.graveyardCards?.some((card) => card.id === step.card))
    const card = owner?.graveyardCards?.find((item) => item.id === step.card)
    if (!chooser || !card || !isCreature(card, deriveCardCharacteristics(
      card, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState))
      || isBattlefieldEntryProhibitedFromZone(ctx.seats, card, 'graveyard')) {
      return 'That creature card cannot enter the battlefield from its graveyard.'
    }
    card.ownerSeatId ??= owner.id
    card.copiedTriggeredAbilities = [...(card.copiedTriggeredAbilities ?? []), {
      eventType: 'creature-died', triggerFromGraveyard: true,
      filterCardId: 'sourceCard', instructions: [loseGameProgram(owner.id)],
    }]
    const moved = moveCardToBattlefield(ctx.seats, { id: card.id, targetSeatId: chooser.id, sourceZone: 'graveyard',
      x: card.x ?? 0, y: card.y ?? 0 })
    if (!moved.ok) return moved.error
    ctx.events.push({ type: 'card-moved', cardId: card.id, cardName: card.name, fromZone: 'graveyard',
      toZone: 'battlefield', fromSeatId: owner.id, seatId: chooser.id, sourceCardId: sourceId(ctx) })
    return undefined
  },
  // The card named by `card` is discarded if it is in a hand, or
  // sacrificed if it is a permanent (Possessed Portal).
  discardedOrSacrificed: (ctx, step) => {
    const hand = ctx.seats.find((seat) => seat.handCards?.some((entry) => entry.id === step.card))
    const handCard = hand?.handCards.find((entry) => entry.id === step.card)
    if (handCard) {
      if (opponentsProhibitDiscardOrSacrifice(ctx.seats, ctx.turnState, hand.id, ctx.stackObject.controllerSeatId, getCardRuleDefinition)) {
        return undefined
      }
      const owner = ctx.seats.find((seat) => seat.id === handCard.ownerSeatId) ?? hand
      const moved = moveCardToGraveyard(ctx.seats, { id: handCard.id, targetSeatId: owner.id, sourceZone: 'hand' }, { turnState: ctx.turnState })
      if (!moved.ok) return moved.error ?? 'The card could not be discarded.'
      markCardDiscardedThisTurn(ctx.turnState, handCard.id)
      ctx.events.push({ type: 'card-discarded', seatId: hand.id, cardId: handCard.id, cardName: handCard.name,
        typeLine: handCard.type_line, causedByOpponent: hand.id !== ctx.stackObject.controllerSeatId })
      return undefined
    }
    const bfEntry = findBattlefieldCard(ctx.seats, step.card)
    if (!bfEntry) return undefined
    if (opponentsProhibitDiscardOrSacrifice(ctx.seats, ctx.turnState, bfEntry.seat.id, ctx.stackObject.controllerSeatId, getCardRuleDefinition)) {
      return undefined
    }
    const sacrificed = sacrificePermanentForRules(ctx.seats, ctx.turnState, step.card)
    if (sacrificed) ctx.events.push(sacrificed.event)
    return undefined
  },
  // The graveyard card named by `card` (any graveyard).
  jumpStart: (ctx, step) => {
    const card = ctx.seats.flatMap((seat) => seat.graveyardCards ?? []).find((entry) => entry.id === step.card)
    if (!card || step.value === 'instantOrSorcery' && !INSTANT_OR_SORCERY.test(card.type_line ?? '')) return undefined
    card.jumpStartUntilTurnNumber = turn(ctx)
    ctx.events.push({ type: 'jump-start-granted', cardId: card.id, cardName: card.name })
    return undefined
  },
  // The graveyard card named by `card` returns to its owner's hand (Soulshift).
  returnedToHand: (ctx, step) => {
    const graveyard = ctx.seats.find((seat) => seat.graveyardCards?.some((entry) => entry.id === step.card))
    if (!graveyard) return undefined
    const moved = moveCardToHand(ctx.seats, { id: step.card, targetSeatId: graveyard.id })
    return moved.ok ? undefined : moved.error ?? 'The card could not be returned to hand.'
  },
  // The graveyard card named by `card` is exiled by its owner (Recover,
  // Scrabbling Claws).
  exiledFromGraveyard: (ctx, step) => {
    const graveyard = ctx.seats.find((seat) => seat.graveyardCards?.some((entry) => entry.id === step.card))
    const card = graveyard?.graveyardCards.find((entry) => entry.id === step.card)
    if (!card) return undefined
    const moved = moveCardToExile(ctx.seats, { id: card.id, sourceZone: 'graveyard', sourceSeatId: graveyard.id,
      targetSeatId: graveyard.id })
    if (!moved.ok) return moved.error ?? 'The card could not be exiled.'
    ctx.events.push({ type: 'card-exiled', seatId: graveyard.id, cardId: card.id, cardName: card.name,
      sourceCardId: sourceId(ctx) })
    return undefined
  },
  // The nontoken creature card named by `card` is exiled from its owner's
  // graveyard (reported as creature-exiled).
  graveyardCreatureExiled: (ctx, step) => {
    const owner = ctx.seats.find((seat) => seat.graveyardCards?.some((entry) => entry.id === step.card))
    const card = owner?.graveyardCards.find((entry) => entry.id === step.card)
    if (!card || card.isToken === true || !CREATURE_CARD.test(card.type_line ?? '')) return undefined
    const moved = moveCardToExile(ctx.seats, { id: card.id, sourceZone: 'graveyard', sourceSeatId: owner.id,
      targetSeatId: owner.id })
    if (!moved.ok) return moved.error
    ctx.events.push({ type: 'creature-exiled', cardId: card.id, cardName: card.name, seatId: owner.id,
      ownerSeatId: owner.id, sourceCardId: sourceId(ctx) })
    return undefined
  },
  // Urza's Tome: the chosen card is a card in your hand (discarded) or a
  // historic card in your graveyard (exiled).
  discardOrExileHistoric: (ctx, step) => {
    const chooser = ctx.seats.find((seat) => seat.id === ctx.stackObject.controllerSeatId && !seat.isEliminated)
    if (!chooser) return undefined
    const graveyardCard = chooser.graveyardCards?.find((card) => card.id === step.card)
    if (graveyardCard) {
      if (!isHistoricCard(graveyardCard)) return 'Only a historic card in your graveyard can be exiled this way.'
      const moved = moveCardToExile(ctx.seats, { id: graveyardCard.id, sourceZone: 'graveyard', sourceSeatId: chooser.id,
        targetSeatId: chooser.id })
      if (!moved.ok) return moved.error
      ctx.events.push({ type: 'card-exiled', seatId: chooser.id, cardId: graveyardCard.id, cardName: graveyardCard.name,
        sourceCardId: sourceId(ctx), reason: 'Urza’s Tome' })
      return undefined
    }
    const handCard = chooser.handCards?.find((card) => card.id === step.card)
    if (!handCard) return undefined
    const owner = ctx.seats.find((seat) => seat.id === handCard.ownerSeatId) ?? chooser
    const moved = moveCardToGraveyard(ctx.seats, { id: handCard.id, targetSeatId: owner.id, sourceZone: 'hand' }, { turnState: ctx.turnState })
    if (!moved.ok) return moved.error
    markCardDiscardedThisTurn(ctx.turnState, handCard.id)
    ctx.events.push({ type: 'card-discarded', seatId: chooser.id, cardId: handCard.id, cardName: handCard.name,
      typeLine: handCard.type_line, sourceCardId: sourceId(ctx) })
    return undefined
  },
  // The nontoken creature card named by `card` in the controller's graveyard
  // returns to the battlefield under its owner's control (The Falcon).
  graveyardCreatureReturned: (ctx, step) => {
    const graveyard = ctx.seats.find((seat) => seat.id === ctx.stackObject.controllerSeatId && !seat.isEliminated)
    const card = graveyard?.graveyardCards?.find((entry) => entry.id === step.card)
    if (!card || card.isToken === true || !CREATURE_CARD.test(card.type_line ?? '')
      || isBattlefieldEntryProhibitedFromZone(ctx.seats, card, 'graveyard')) {
      return 'Choose a creature card still in your graveyard.'
    }
    const owner = ctx.seats.find((seat) => seat.id === card.ownerSeatId) ?? graveyard
    graveyard.graveyardCards.splice(graveyard.graveyardCards.indexOf(card), 1)
    graveyard.graveyardCount = graveyard.graveyardCards.length
    owner.battlefieldCards ??= []
    owner.battlefieldCards.push(card)
    owner.battlefieldCount = owner.battlefieldCards.length
    ctx.events.push({ type: 'permanent-entered', cardId: card.id, seatId: owner.id, ownerSeatId: owner.id,
      cardName: card.name, typeLine: card.type_line, sourceZone: 'graveyard' })
    return undefined
  },
  // The graveyard card named by `card` returns to its owner's hand.
  // The named card, or with value 'source' the ability's source card.
  graveyardCardToHand: (ctx, step) => {
    const cardId = step.value === 'source' ? sourceId(ctx) : step.card
    if (step.value === 'source' && !sameGraveyardObject(ctx)) return undefined
    const owner = ctx.seats.find((seat) => (seat.graveyardCards ?? []).some((entry) => entry.id === cardId))
    if (!owner) return undefined
    const returned = owner.graveyardCards.find((entry) => entry.id === cardId)
    const moved = moveCardToHand(ctx.seats, { id: cardId, targetSeatId: owner.id })
    if (!moved.ok) return moved.error
    ctx.events.push({ type: 'card-moved', cardId: returned.id, cardName: returned.name,
      ownerSeatId: owner.id, from: 'graveyard', to: 'hand' })
    return undefined
  },
  // Confession Dial: a nontoken legendary creature card in the controller's
  // graveyard gains escape.
  confessionDialEscape: (ctx, step) => {
    const controller = ctx.seats.find((seat) => seat.id === ctx.stackObject.controllerSeatId && !seat.isEliminated)
    const card = controller?.graveyardCards?.find((candidate) => candidate.id === step.card && candidate.isToken !== true)
    if (!card || !/\bLegendary\b/i.test(card.type_line ?? '') || !CREATURE_CARD.test(card.type_line ?? '')) {
      return step.error ?? 'Confession Dial needs a legendary creature card to grant Escape.'
    }
    card.confessionDialEscapePermission = true
    card.confessionDialEscapeGrantedTurnNumber = turn(ctx)
    return undefined
  },
  // Each nontoken creature card in the player's graveyard.
  grimCaptainEscape: (ctx, step) => {
    const seat = resolvePlayer(ctx, step.player ?? 'you')
    if (!seat) return step.error ?? 'That player is no longer in the game.'
    for (const card of seat.graveyardCards ?? []) {
      if (card.isToken === true || !CREATURE_CARD.test(card.type_line ?? '')) continue
      card.grimCaptainEscapePermission = true
      card.grimCaptainEscapeGrantedTurnNumber = turn(ctx)
    }
    return undefined
  },
}
