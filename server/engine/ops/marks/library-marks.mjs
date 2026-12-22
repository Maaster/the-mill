// Library inspection, manifest dread, and Memory Jar marks.

import { getCardRuleDefinition, getCardTriggers, isBattlefieldEntryProhibitedFromZone } from '../../../card-rules.mjs'
import { findBattlefieldCard } from '../../../rules-characteristics.mjs'
import { putFaceDownCardOntoBattlefield } from '../../../rules-permanents.mjs'
import { changeLifeTotalForRules, getRuntimeArray, markCardDiscardedThisTurn } from '../../../rules-state.mjs'
import { putCardIntoGraveyard, putCardsIntoGraveyard } from '../../../rules-state/graveyard-moves.mjs'
import { moveCardToBattlefield, moveCardToExile, moveCardToHand } from '../../../table/card-movement.mjs'
import { shuffleCards } from '../../../table/library-actions.mjs'
import { amass } from '../../divided-and-entry-counters.mjs'
import { opponentsProhibitDiscardOrSacrifice } from '../../domains/planeswalkers-and-loyalty.mjs'
import { linkExiledCard } from '../../exile-and-escape-helpers.mjs'
import { string } from '../../schema.mjs'
import { libraryCardOntoBattlefield, sourceId } from './shared.mjs'
import { randomUUID } from 'node:crypto'

export const LIBRARY_MARKS = {
  // Look at the top cards: the inspected cards (data.cardIds) of player
  // data.seatId leave the library; the chosen card (data.selectedCardIds) goes
  // back on top (data.placeSelectedOnTop) or into the hand, and the rest are
  // exiled (data.exileUnselected) or put on the bottom, shuffled unless
  // data.shuffleRemainder is false.
  lookAtTopCardsResolved: (ctx, step) => {
    const { seats, stackObject } = ctx
    const firstId = step.data?.cardIds?.[0]
    const seat = seats.find((item) => !item.isEliminated && (step.data?.seatId !== undefined
      ? item.id === step.data.seatId : (item.mainDeck ?? []).some((card) => card.id === firstId)))
    const library = seat?.mainDeck
    if (!seat || !Array.isArray(library)) return 'The library is unavailable.'
    const inspectedIds = new Set(step.data?.cardIds ?? [])
    const topCards = library.filter((card) => inspectedIds.has(card.id))
    const selectedId = step.data?.selectedCardIds?.[0]
    const selectedIndex = topCards.findIndex((card) => card.id === selectedId)
    const [selected] = selectedIndex < 0 ? [null] : topCards.splice(selectedIndex, 1)
    if (step.data?.placeSelectedOnTop === true && !selected) return 'Choose a card to put on top of the library.'
    seat.mainDeck = library.filter((card) => !inspectedIds.has(card.id))
    const exile = (withTypeLine) => {
      seat.exileCards ??= []
      for (const card of topCards) {
        card.ownerSeatId = Number.isSafeInteger(card.ownerSeatId) ? card.ownerSeatId : seat.id
        seat.exileCards.push(card)
        ctx.events.push({ type: 'card-exiled', cardId: card.id, seatId: seat.id, sourceCardId: stackObject.sourceCardId,
          ...(withTypeLine ? { typeLine: card.type_line } : {}) })
      }
      seat.exileCount = seat.exileCards.length
    }
    if (step.data?.placeSelectedOnTop === true) {
      seat.mainDeck.push(selected)
      exile(false)
    } else if (step.data?.exileUnselected === true) {
      exile(true)
    } else {
      if (step.data?.shuffleRemainder !== false) shuffleCards(topCards)
      seat.mainDeck.unshift(...topCards)
    }
    seat.deckCount = seat.mainDeck.length
    if (selected && step.data?.placeSelectedOnTop !== true) {
      seat.handCards ??= []
      seat.handCards.push(selected)
      seat.handCount = seat.handCards.length
      ctx.events.push({ type: 'card-revealed-into-hand', seatId: seat.id, cardId: selected.id, cardName: selected.name,
        sourceCardId: stackObject.sourceCardId })
    }
    return undefined
  },
  // Library selection: the chosen library cards (data.selectedCardIds) of
  // player data.seatId (default: the controller) go to data.destination ('hand', 'exile', or
  // 'libraryTop', where they stay) and are revealed.
  librarySelectedCardsMoved: (ctx, step) => {
    const seatId = step.data?.seatId ?? ctx.stackObject.controllerSeatId
    const seat = ctx.seats.find((item) => item.id === seatId && !item.isEliminated)
    if (!seat) return undefined
    const destination = step.data?.destination ?? 'hand'
    for (const cardId of step.data?.selectedCardIds ?? []) {
      const card = seat.mainDeck?.find((item) => item.id === cardId)
      if (!card) continue
      if (destination === 'exile') {
        if (step.data?.freeCastPermission === true) {
          card.landImpulsePermission = { controllerSeatId: seat.id, sourceCardId: ctx.stackObject.sourceCardId ?? '',
            kind: 'play', duration: 'endOfCurrentTurn', grantedAtTurnNumber: ctx.turnState.turnNumber, free: true }
        }
        const moved = moveCardToExile(ctx.seats, { id: card.id, sourceZone: 'library', sourceSeatId: seat.id, targetSeatId: seat.id })
        if (!moved.ok) return moved.error
      } else if (destination === 'hand') {
        const moved = moveCardToHand(ctx.seats, { id: card.id, targetSeatId: seat.id })
        if (!moved.ok) return moved.error
      }
      ctx.events.push({ type: 'card-revealed', seatId: seat.id, cardName: card.name, destination })
    }
    return undefined
  },
  // Library selection: the inspected cards (data.cardIds) still in player
  // data.seatId's (default: the controller's) library, other than the cards bound to data.keep, go to the
  // graveyard (data.remainingDestination) or the bottom of the library: in
  // the chosen order (data.selectedCardIds, bottom first) when data.ordered,
  // otherwise in a random order.
  libraryInspectedRemainder: (ctx, step) => {
    const seatId = step.data?.seatId ?? ctx.stackObject.controllerSeatId
    const seat = ctx.seats.find((item) => item.id === seatId && !item.isEliminated)
    if (!seat || !Array.isArray(seat.mainDeck)) return undefined
    const kept = ctx.bindings?.[step.data?.keep]
    const keptIds = new Set((Array.isArray(kept) ? kept : kept ? [kept] : []).map((entry) => entry?.cardId))
    const inspected = new Set((step.data?.cardIds ?? []).filter((id) => !keptIds.has(id)))
    const remaining = seat.mainDeck.filter((card) => inspected.has(card.id))
    if (remaining.length === 0) return undefined
    seat.mainDeck = seat.mainDeck.filter((card) => !inspected.has(card.id))
    if (step.data?.remainingDestination === 'graveyard') {
      putCardsIntoGraveyard(seat, remaining, { from: 'library', seats: ctx.seats, turnState: ctx.turnState })
    } else if (step.data?.ordered === true) {
      const order = step.data?.selectedCardIds ?? []
      const ordered = [...order.map((id) => remaining.find((card) => card.id === id)).filter(Boolean),
        ...remaining.filter((card) => !order.includes(card.id))]
      seat.mainDeck.unshift(...ordered)
    } else {
      shuffleCards(remaining)
      seat.mainDeck.unshift(...remaining)
    }
    seat.deckCount = seat.mainDeck.length
    return undefined
  },
  // The library card named by `card` (player data.seatId's library) enters the
  // battlefield tapped under that player's control.
  // The library is data.seatId's, or else the one holding the card.
  libraryCardOntoBattlefieldTapped: (ctx, step) => {
    const seat = ctx.seats.find((item) => !item.isEliminated && (step.data?.seatId !== undefined ? item.id === step.data.seatId
      : (item.mainDeck ?? []).some((card) => card.id === step.card)))
    return libraryCardOntoBattlefield(ctx, seat, step.card, { tapped: true })
  },
  // The top card of player data.librarySeatId's library is exiled under the
  // controller (Mishra's Research Desk).
  libraryTopExiledToController: (ctx, step) => {
    const { seats, stackObject } = ctx
    // data.librarySeatId: a seat id, or 'controller' (the resolving object's controller).
    const librarySeatId = step.data?.librarySeatId === 'controller' ? stackObject.controllerSeatId : step.data?.librarySeatId
    const libraryOwner = seats.find((seat) => seat.id === librarySeatId && !seat.isEliminated)
    const card = libraryOwner?.mainDeck?.at(-1)
    if (!card) return undefined
    card.ownerSeatId ??= libraryOwner.id
    const moved = moveCardToExile(seats, { id: card.id, sourceZone: 'library', sourceSeatId: libraryOwner.id,
      targetSeatId: stackObject.controllerSeatId })
    if (!moved.ok) return moved.error
    ctx.events.push({ type: 'card-exiled', seatId: stackObject.controllerSeatId, cardId: card.id, cardName: card.name,
      sourceCardId: stackObject.sourceCardId })
    return undefined
  },
  // The controller may play the exiled card named by `card` until the end of
  // their next turn.
  playableUntilEndOfNextTurn: (ctx, step) => {
    const card = ctx.seats.flatMap((seat) => seat.exileCards ?? []).find((item) => item.id === step.card)
    if (!card) return undefined
    card.landImpulsePermission = { controllerSeatId: ctx.stackObject.controllerSeatId,
      sourceCardId: ctx.stackObject.sourceCardId ?? '', kind: 'play', duration: 'endOfNextTurn',
      grantedAtTurnNumber: ctx.turnState.turnNumber }
    return undefined
  },
  // Pact Weapon: reveal the drawn card named by `card`; the creature
  // data.targetCardId gets +X/+X until end of turn and the controller loses X
  // life, where X is the card's mana value.
  drawnCardRevealedForPump: (ctx, step) => {
    const { seats, turnState, stackObject } = ctx
    const seat = seats.find((item) => item.id === stackObject.controllerSeatId && !item.isEliminated)
    const card = seat?.handCards?.find((item) => item.id === step.card)
    if (!card) return undefined
    const amount = Number.isSafeInteger(card.cmc) && card.cmc > 0 ? card.cmc : 0
    ctx.events.push({ type: 'card-revealed', cardId: card.id, seatId: seat.id, name: card.name, reason: 'Pact Weapon' })
    if (amount === 0) return undefined
    getRuntimeArray(turnState, 'continuousEffects').push({ id: randomUUID(), targetCardId: step.data?.targetCardId,
      duration: 'untilEndOfTurn', layer: 'powerToughnessModify',
      operation: { type: 'modifyPowerToughness', power: amount, toughness: amount },
      timestamp: turnState.nextEffectTimestamp ?? 1 })
    turnState.nextEffectTimestamp = (turnState.nextEffectTimestamp ?? 1) + 1
    changeLifeTotalForRules(seats, turnState, seat.id, -amount, ctx.events, { reason: 'Pact Weapon' })
    return undefined
  },
  // Manifest dread: of this player's (data.seatId, or else the player whose
  // library holds `card`) top two library cards, the one named by `card` is
  // manifested and the other goes to the graveyard.
  manifestDreaded: (ctx, step) => {
    const seat = ctx.seats.find((item) => !item.isEliminated && (step.data?.seatId !== undefined
      ? item.id === step.data.seatId : (item.mainDeck ?? []).slice(-2).some((card) => card.id === step.card)))
    if (!seat || !Array.isArray(seat.mainDeck) || seat.mainDeck.length === 0) return undefined
    const topCards = seat.mainDeck.slice(-2)
    const selectedCard = topCards.find((card) => card.id === step.card)
    if (!selectedCard) return undefined
    const entryProhibited = isBattlefieldEntryProhibitedFromZone(ctx.seats, selectedCard, 'library')
    const graveyardCardIds = []
    for (const card of topCards) {
      if (card.id === selectedCard.id && entryProhibited) continue
      seat.mainDeck.splice(seat.mainDeck.indexOf(card), 1)
      if (card.id !== selectedCard.id) {
        const res = putCardIntoGraveyard(seat, card, { from: 'library', seats: ctx.seats, turnState: ctx.turnState })
        if (res?.destination === 'graveyard') graveyardCardIds.push(card.id)
      }
    }
    seat.deckCount = seat.mainDeck.length
    seat.graveyardCount = seat.graveyardCards?.length ?? 0
    if (entryProhibited) return undefined
    const permanent = putFaceDownCardOntoBattlefield(seat, selectedCard, 'manifest', ctx.turnState)
    ctx.events.push({ type: 'permanent-entered', cardId: permanent.id, seatId: seat.id, cardName: 'Face-down creature',
      typeLine: 'Creature' })
    const watchesManifestDread = ctx.seats.some((s) => (s.battlefieldCards ?? []).some((c) =>
      getCardTriggers(c).some((t) => t.event?.type === 'manifest-dread')))
    if (watchesManifestDread) {
      ctx.events.push({ type: 'manifest-dread', seatId: seat.id, cardId: permanent.id,
        ...(graveyardCardIds.length > 0 ? { graveyardCardIds, targetCardId: graveyardCardIds[0] } : {}) })
    }
    if (typeof step.data?.bind === 'string') {
      const entry = { cardId: permanent.id, seatId: seat.id }
      ctx.bindings[step.data.bind] = step.data.append === true
        ? [...(Array.isArray(ctx.bindings[step.data.bind]) ? ctx.bindings[step.data.bind] : []), entry]
        : [entry]
    }
    return undefined
  },
  // The controller's graveyard card named by `card` returns to their hand
  // (Leyline Dowser).
  ownGraveyardCardReturnedToHand: (ctx, step) => {
    const controller = ctx.seats.find((seat) => seat.id === ctx.stackObject.controllerSeatId && !seat.isEliminated)
    if (!controller?.graveyardCards?.some((card) => card.id === step.card)) return undefined
    const moved = moveCardToHand(ctx.seats, { id: step.card, targetSeatId: controller.id })
    if (!moved.ok) return moved.error
    ctx.events.push({ type: 'card-returned-to-hand', cardId: step.card, seatId: controller.id, sourceCardId: sourceId(ctx) })
    return undefined
  },
  // Realmbreaker: the land card named by `card` in a graveyard enters
  // tapped under the controller's control; it is exiled when it would leave.
  graveyardLandTakenTapped: (ctx, step) => {
    const { seats, stackObject } = ctx
    const target = seats.find((seat) => seat.graveyardCards?.some((card) => card.id === step.card) && !seat.isEliminated)
    const controller = seats.find((seat) => seat.id === stackObject.controllerSeatId && !seat.isEliminated)
    const land = target?.graveyardCards.find((card) => card.id === step.card)
    if (!target || !controller || !land || !/\bLand\b/i.test((land.type_line ?? '').split('//', 1)[0])
      || isBattlefieldEntryProhibitedFromZone(seats, land, 'graveyard')) return undefined
    land.ownerSeatId ??= target.id
    land.rotation = 90
    land.realmbreakerLeaveExile = true
    const moved = moveCardToBattlefield(seats, { id: land.id, targetSeatId: controller.id, sourceZone: 'graveyard',
      x: land.x ?? 0, y: land.y ?? 0 })
    if (!moved.ok) return moved.error
    ctx.events.push({ type: 'card-moved', cardId: land.id, cardName: land.name, seatId: controller.id, fromZone: 'graveyard',
      toZone: 'battlefield', sourceSeatId: target.id, sourceCardId: stackObject.sourceCardId, tapped: true })
    ctx.events.push({ type: 'permanent-entered', cardId: land.id, seatId: controller.id, ownerSeatId: land.ownerSeatId,
      cardName: land.name, typeLine: land.type_line, sourceZone: 'graveyard', keywords: land.keywords ?? [] })
    return undefined
  },
  // Amass (engine/amass.mjs): data.amount +1/+1 counters on the Army named by `card`, or on a new Army token.
  amassed: amass,
  // The nontoken graveyard card named by `card` is exiled. data:
  // exileAllSameNameIfCreature, exiledWithCardId (the linking card),
  // fromSource (the instruction named the source), imprint (record it on the
  // source), linkExiledCard.
  // `data.exiledWithCardId`: a card id, or 'source'.
  graveyardCardExiledByChoice: (ctx, step) => {
    const { seats } = ctx
    const data = step.data?.exiledWithCardId === 'source'
      ? { ...step.data, exiledWithCardId: ctx.stackObject.sourceCardId } : step.data ?? {}
    const owner = seats.find((seat) => seat.graveyardCards?.some((item) => item.id === step.card))
    const card = owner?.graveyardCards.find((item) => item.id === step.card)
    if (!owner || !card || card.isToken === true) return undefined
    const moved = moveCardToExile(seats, { id: card.id, sourceZone: 'graveyard', sourceSeatId: owner.id, targetSeatId: owner.id })
    if (!moved.ok) return moved.error
    if (data.exileAllSameNameIfCreature === true && /\bCreature\b/i.test(card.type_line ?? '')) {
      for (const matchingCard of owner.graveyardCards.filter((item) => item.name === card.name && item.isToken !== true)) {
        const matchingMove = moveCardToExile(seats, { id: matchingCard.id, sourceZone: 'graveyard', sourceSeatId: owner.id,
          targetSeatId: owner.id })
        if (!matchingMove.ok) return matchingMove.error
        ctx.events.push({ type: 'card-exiled', seatId: owner.id, cardId: matchingCard.id })
      }
    }
    if (typeof data.exiledWithCardId === 'string') {
      const source = findBattlefieldCard(seats, data.exiledWithCardId)?.card
      if (source && (data.fromSource === true || data.imprint === true)) source.imprintedCardId = card.id
      if (!source || data.linkExiledCard === true || data.fromSource !== true) card.exiledWithCardId = data.exiledWithCardId
    }
    ctx.events.push({ type: 'card-exiled', seatId: owner.id, cardId: card.id })
    return undefined
  },
  // Memory Jar's delayed trigger: each player discards their hand, then each
  // card exiled with data.sourceCardId returns to its owner's hand.
  memoryJarResolved: (ctx, step) => {
    const { seats, turnState, stackObject } = ctx
    const sourceCardId = step.data?.sourceCardId
    for (const seat of seats.filter((item) => !item.isEliminated)) {
      if (opponentsProhibitDiscardOrSacrifice(seats, turnState, seat.id, stackObject.controllerSeatId, getCardRuleDefinition)) {
        continue
      }
      const discarded = seat.handCards?.splice(0) ?? []
      seat.handCount = seat.handCards?.length ?? 0
      putCardsIntoGraveyard(seat, discarded, { from: 'hand', seats, turnState })
      for (const card of discarded) {
        markCardDiscardedThisTurn(turnState, card.id)
        ctx.events.push({ type: 'card-discarded', seatId: seat.id, cardId: card.id, cardName: card.name,
          causedByOpponent: stackObject.controllerSeatId !== seat.id })
      }
    }
    for (const exileSeat of seats) {
      const due = (exileSeat.exileCards ?? []).filter((card) => card.memoryJarReturnAtNextEndStep === true
        && card.memoryJarSourceCardId === sourceCardId)
      for (const card of due) {
        const owner = seats.find((seat) => seat.id === (Number.isSafeInteger(card.ownerSeatId) ? card.ownerSeatId : exileSeat.id))
        if (!owner) continue
        const moved = moveCardToHand(seats, { id: card.id, sourceZone: 'exile', sourceSeatId: exileSeat.id, targetSeatId: owner.id })
        if (!moved.ok) return moved.error
        for (const field of ['exiledWithCardId', 'memoryJarSourceCardId', 'memoryJarControllerSeatId', 'memoryJarSourceName',
          'memoryJarReturnAtNextEndStep', 'faceDown']) delete card[field]
      }
    }
    return undefined
  },
}
