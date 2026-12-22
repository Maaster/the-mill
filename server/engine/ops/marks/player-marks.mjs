// Player-scoped marks (ctx, seat, step) applied to `player` (default: you).

import { cardHasRule, getMillReplacementBonus, isBattlefieldEntryProhibitedFromZone } from '../../../card-rules.mjs'
import { deriveCardCharacteristics, findBattlefieldCard, isCreature } from '../../../rules-characteristics.mjs'
import { getLandManaOptionsForGame, getManaPayment, spendManaPayment } from '../../../rules-mana.mjs'
import {
  applyEntryBloodthirst,
  bloodthirstCounterAmount,
  findAvailableBattlefieldPosition,
  putFaceDownCardOntoBattlefield,
  putPermanentCardOntoBattlefield,
} from '../../../rules-permanents.mjs'
import {
  applyShelteredValleyEntryReplacement,
  changeLifeTotalForRules,
  markCardDiscardedThisTurn,
  markEnergyPaidOrLostThisTurn,
  sacrificePermanentForRules,
  wouldAbandonedSarcophagusExileCard,
} from '../../../rules-state.mjs'
import { putCardIntoGraveyard, putCardsIntoGraveyard } from '../../../rules-state/graveyard-moves.mjs'
import { addPlayerEffect } from '../../../rules-state/player-effects.mjs'
import { getCounterAmount } from '../../../rules-state/rules-counters.mjs'
import { moveCardToExile, moveCardToGraveyard, moveCardToHand, moveCardToLibrary } from '../../../table/card-movement.mjs'
import { beginCascade, beginRipple, matchesCyclingSearch, shuffleCards, shuffleLibraryForEffect } from '../../../table/library-actions.mjs'
import { counterAddedEvent } from '../../counter-helpers.mjs'
import { controlsAvernaCascadeLand } from '../../domains/casting-and-spells.mjs'
import { linkExiledCard } from '../../exile-and-escape-helpers.mjs'
import { evaluateQuantity } from '../../quantities.mjs'
import { randomInt } from '../../random.mjs'
import { resolvePlayer } from '../../refs.mjs'
import { PLAYER_TURN_MARKS } from './player-turn-marks.mjs'
import { sourceId } from './shared.mjs'
import { randomUUID } from 'node:crypto'

export const PLAYER_MARKS = {
  // The looked-at cards (data.cardIds) still in this player's library go to
  // its bottom in a random order.
  lookedAtCardsToBottom: (ctx, seat, step) => {
    if (!Array.isArray(seat.mainDeck)) return undefined
    // The card ids, or the cards bound to the step's `cardsFrom`.
    const ids = new Set(Array.isArray(step.data?.cardIds) ? step.data.cardIds
      : Array.isArray(step.data?.selectedCardIds) ? step.data.selectedCardIds : [])
    // Top card first, as they were looked at.
    const looked = seat.mainDeck.filter((card) => ids.has(card.id)).reverse()
    seat.mainDeck = seat.mainDeck.filter((card) => !ids.has(card.id))
    shuffleCards(looked)
    seat.mainDeck.unshift(...looked)
    seat.deckCount = seat.mainDeck.length
    return undefined
  },
  // This player can't cast additional spells this turn.
  castNoMoreSpellsThisTurn: (ctx, seat) => {
    addPlayerEffect(ctx.turnState, { kind: 'cantCastSpells', seatId: seat.id, expires: 'endOfTurn' }, { unique: true })
  },
  // This player pays X (data.amount) energy (data.kind 'energy') or generic
  // mana ('mana'), and X is recorded for the rest of the resolution.
  xPaid: (ctx, seat, step) => {
    const amount = Number.isSafeInteger(step.data?.amount) ? step.data.amount : 0
    if (step.data?.kind === 'energy') {
      const energy = Number.isSafeInteger(seat.energyCounters) ? seat.energyCounters : 0
      if (amount > energy) return 'Choose a valid amount of energy to pay, or decline.'
      seat.energyCounters = energy - amount
      markEnergyPaidOrLostThisTurn(ctx.turnState, seat.id, amount)
    } else {
      const payment = getManaPayment(seat, { generic: amount }, undefined, false, false, ctx.seats)
      if (!payment) return 'Choose a valid generic mana amount to pay, or decline.'
      spendManaPayment(seat, payment)
    }
    ctx.stackObject.eventXValue = amount
    return undefined
  },
  // Temporal Aperture: this player reveals the top card of their library and
  // may cast it this turn (the permission is recorded on the player).
  topCardRevealedCastableThisTurn: (ctx, seat) => {
    const top = seat.mainDeck?.at(-1)
    seat.deckCount = seat.mainDeck?.length ?? 0
    if (!top) {
      delete seat.temporalAperturePermission
      return undefined
    }
    seat.temporalAperturePermission = { cardId: top.id, turnNumber: ctx.turnState.turnNumber }
    ctx.events.push({ type: 'card-revealed', seatId: seat.id, cardId: top.id, name: top.name, reason: 'Temporal Aperture' })
    return undefined
  },
  // Palantír of Orthanc: the controller mills cards equal to the source's
  // influence counters, and this player (the opponent) loses life equal to
  // their total mana value.
  influenceMillLifeLoss: (ctx, opponent) => {
    const { seats, turnState, stackObject } = ctx
    const controller = seats.find((item) => item.id === stackObject.controllerSeatId && !item.isEliminated)
    if (!controller) return undefined
    const source = findBattlefieldCard(seats, stackObject.sourceCardId)?.card
    const requested = getCounterAmount(source, 'influence')
    const millCount = requested > 0 ? requested + getMillReplacementBonus(seats, controller.id) : 0
    let totalManaValue = 0
    const milled = []
    for (let index = 0; index < millCount && controller.mainDeck?.length > 0; index += 1) {
      const card = controller.mainDeck.pop()
      const owner = seats.find((item) => item.id === card.ownerSeatId) ?? controller
      putCardIntoGraveyard(owner, card, { from: 'library', seats, turnState })
      totalManaValue += Number.isSafeInteger(card.cmc) && card.cmc > 0 ? card.cmc : 0
      milled.push(card)
    }
    controller.deckCount = controller.mainDeck?.length ?? 0
    if (milled.length > 0) {
      ctx.events.push({ type: 'cards-milled', seatId: controller.id, cardIds: milled.map((card) => card.id),
        count: milled.length, sourceCardId: stackObject.sourceCardId })
      ctx.events.push(...milled.map((card) => ({ type: 'card-moved', seatId: card.ownerSeatId ?? controller.id,
        cardId: card.id, fromZone: 'library', toZone: 'graveyard', sourceCardId: stackObject.sourceCardId })))
    }
    if (totalManaValue > 0) changeLifeTotalForRules(seats, turnState, opponent.id, -totalManaValue, ctx.events, { reason: 'Palantír of Orthanc' })
    return undefined
  },
  // This player privately looks at the top data.count cards of their library.
  topCardsLookedAt: (ctx, seat, step) => {
    const count = Math.min(step.data?.count ?? 1, seat.mainDeck?.length ?? 0)
    for (const card of count > 0 ? seat.mainDeck.slice(-count).reverse() : []) {
      ctx.events.push({ type: 'card-looked-at', cardId: card.id, cardName: card.name, seatId: seat.id,
        viewerSeatId: seat.id, privateToSeatId: seat.id, reason: step.data?.reason })
    }
    return undefined
  },
  // This player loses data.amount life (reason data.reason).
  lifeLostWithReason: (ctx, seat, step) => {
    const amount = Number.isSafeInteger(step.data?.amount) ? step.data.amount : 0
    if (amount > 0) changeLifeTotalForRules(ctx.seats, ctx.turnState, seat.id, -amount, ctx.events, { reason: step.data?.reason })
    return undefined
  },
  // This player reveals the top data.count cards of their library (reason
  // data.reason).
  topCardsRevealed: (ctx, seat, step) => {
    const count = Math.min(step.data?.count ?? 1, seat.mainDeck?.length ?? 0)
    const top = count > 0 ? seat.mainDeck.slice(-count).reverse() : []
    for (const card of top) {
      ctx.events.push({ type: 'card-revealed', seatId: seat.id, cardId: card.id, name: card.name, reason: step.data?.reason })
    }
    return undefined
  },
  // Mana Web: this player taps each untapped land they control that could
  // produce a color in data.manaColors.
  landsTappedForManaColors: (ctx, seat, step) => {
    const { seats, turnState } = ctx
    const manaColors = new Set(step.data?.manaColors ?? [])
    if (manaColors.size === 0) return undefined
    for (const land of seat.battlefieldCards ?? []) {
      if (!/\bLand\b/i.test(deriveCardCharacteristics(land, turnState.continuousEffects ?? [], seats, turnState).typeLine)
        || land.rotation === 90) continue
      if (!getLandManaOptionsForGame(land, seats, turnState).some((color) => manaColors.has(color))) continue
      land.rotation = 90
      ctx.events.push({ type: 'permanent-became-tapped', cardId: land.id, seatId: seat.id,
        ownerSeatId: land.ownerSeatId ?? seat.id, name: land.name, typeLine: land.type_line, reason: 'Mana Web' })
    }
    return undefined
  },
  // Temporal Anchor: the bottom data.count cards of this player's library are
  // exiled with data.sourceCardId, and the controller may play them on their
  // own turns for as long as they remain exiled.
  libraryBottomExiledPlayable: (ctx, seat, step) => {
    if (!Array.isArray(seat.mainDeck)) return 'The Temporal Anchor library is unavailable.'
    const sourceCardId = step.data?.sourceCardId === 'source' ? ctx.stackObject.sourceCardId : step.data?.sourceCardId
    const exiled = seat.mainDeck.splice(0, Math.max(0, step.data?.count ?? 0))
    seat.exileCards ??= []
    for (const card of exiled) {
      card.ownerSeatId ??= seat.id
      card.exiledWithCardId = sourceCardId
      card.landImpulsePermission = { kind: 'play', free: false, duration: 'game',
        controllerSeatId: ctx.stackObject.controllerSeatId, allowNormalMana: true, ownTurnOnly: true, sourceCardId }
      seat.exileCards.push(card)
      ctx.events.push({ type: 'card-moved', cardId: card.id, fromZone: 'library', toZone: 'exile', seatId: seat.id, sourceCardId })
    }
    seat.deckCount = seat.mainDeck.length
    seat.exileCount = seat.exileCards.length
    return undefined
  },
  // This player reveals cards from the top of their library until a land
  // card, puts it onto the battlefield tapped, and puts the rest on the
  // bottom in a random order.
  revealedUntilLandEntersTapped: (ctx, seat) => {
    const { seats, turnState } = ctx
    if (!Array.isArray(seat.mainDeck)) return 'The library is unavailable.'
    const revealed = []
    let land = null
    while (seat.mainDeck.length > 0) {
      const card = seat.mainDeck.pop()
      if (/\bLand\b/i.test((card.type_line ?? '').split('—', 1)[0])) {
        land = card
        break
      }
      revealed.push(card)
    }
    shuffleCards(revealed)
    seat.mainDeck.unshift(...revealed)
    seat.deckCount = seat.mainDeck.length
    if (!land) return undefined
    land.ownerSeatId ??= seat.id
    land.isFlipped = false
    land.isTransformed = false
    const replacement = applyShelteredValleyEntryReplacement(seats, turnState, seat.id, land)
    if (!replacement.ok) return replacement.error
    ctx.events.push(...replacement.sacrifices.map((sacrifice) => sacrifice.event))
    land.rotation = 90
    land.enteredTurnNumber = turnState.turnNumber
    const position = findAvailableBattlefieldPosition(seat)
    land.x = position.x
    land.y = position.y
    seat.battlefieldCards ??= []
    seat.battlefieldCards.push(land)
    seat.battlefieldCount = seat.battlefieldCards.length
    ctx.events.push({ type: 'permanent-entered', cardId: land.id, seatId: seat.id, ownerSeatId: land.ownerSeatId,
      name: land.name, scryfallUri: land.scryfall_uri, typeLine: land.type_line, enteredTapped: true,
      keywords: land.keywords ?? [], tokens: land.tokens ?? [] })
    return undefined
  },
  // The top data.count cards of this player's library enter the battlefield
  // face down as 2/2 Cybermen under the controller's control.
  topCardsEnterAsFaceDownCybermen: (ctx, libraryOwner, step) => {
    const { seats, turnState } = ctx
    const controller = seats.find((seat) => seat.id === ctx.stackObject.controllerSeatId && !seat.isEliminated)
    if (!controller) return 'The damaged player or Vehicle controller is no longer in the game.'
    const library = libraryOwner.mainDeck ?? []
    for (let count = 0; count < (step.data?.count ?? 0) && library.length > 0; count += 1) {
      if (isBattlefieldEntryProhibitedFromZone(seats, library.at(-1), 'library')) break
      const [card] = library.splice(library.length - 1, 1)
      libraryOwner.deckCount = library.length
      card.ownerSeatId = Number.isSafeInteger(card.ownerSeatId) ? card.ownerSeatId : libraryOwner.id
      card.isMorphedFaceDown = true
      card.isCybershipCybermanFaceDown = true
      card.rotation = 0
      card.damageMarked = 0
      card.deathtouchDamageMarked = false
      card.enteredTurnNumber = turnState.turnNumber
      const position = findAvailableBattlefieldPosition(controller)
      card.x = position.x
      card.y = position.y
      controller.battlefieldCards ??= []
      controller.battlefieldCards.push(card)
      controller.battlefieldCount = controller.battlefieldCards.length
      ctx.events.push({ type: 'permanent-entered', cardId: card.id, seatId: controller.id, ownerSeatId: card.ownerSeatId,
        cardName: 'Face-down Cyberman', typeLine: 'Artifact Creature — Cyberman', power: 2, toughness: 2, sourceZone: 'library' })
    }
    return undefined
  },
  // Ripple: this player reveals the top data.amount cards of their library
  // and may cast copies named data.cardName (the cascade-style choice).
  rippleBegun: (ctx, seat, step) => {
    const response = beginRipple(seat, step.data?.amount, step.data?.cardName)
    if (!response.ok) return response.error
    if (response.found && seat.pendingCascade) {
      ctx.events.push({ type: 'ripple-choice-created', seatId: seat.id, cardName: step.data?.cardName,
        exiledCount: response.pendingCascade.exiledCount })
    }
    return undefined
  },
  // This player's top library card goes to the bottom of their library.
  libraryTopToBottom: (ctx, seat) => {
    const top = seat.mainDeck?.pop()
    if (!top) return undefined
    seat.mainDeck.unshift(top)
    seat.deckCount = seat.mainDeck.length
    return undefined
  },
  // Kyren Archive: this player's top library card is exiled face down, linked
  // to the source.
  libraryTopExiledFaceDownWithSource: (ctx, seat) => {
    const card = seat.mainDeck?.at(-1)
    if (!card) return undefined
    linkExiledCard(card, ctx.stackObject)
    card.faceDown = true
    const moved = moveCardToExile(ctx.seats, { id: card.id, sourceZone: 'library', sourceSeatId: seat.id, targetSeatId: seat.id })
    if (!moved.ok) return moved.error
    ctx.events.push({ type: 'card-exiled', seatId: seat.id, cardId: card.id, cardName: card.name,
      sourceCardId: ctx.stackObject.sourceCardId, faceDown: true })
    return undefined
  },
  // Mirror of Fate: this player exiles their library, then puts the chosen
  // exiled cards (data.selectedCardIds) on top of it.
  libraryExiledForChosenExiledCards: (ctx, seat, step) => {
    const { seats, stackObject } = ctx
    if (!Array.isArray(seat.mainDeck)) return undefined
    const chosen = (step.data?.selectedCardIds ?? []).map((id) => {
      const zone = seats.find((item) => item.exileCards?.some((card) => card.id === id))
      return zone ? { zone, card: zone.exileCards.find((item) => item.id === id) } : null
    }).filter(Boolean)
    for (const card of [...seat.mainDeck]) {
      card.ownerSeatId ??= seat.id
      const moved = moveCardToExile(seats, { id: card.id, sourceZone: 'library', sourceSeatId: seat.id, targetSeatId: seat.id })
      if (!moved.ok) return moved.error
      ctx.events.push({ type: 'card-exiled', seatId: seat.id, cardId: card.id, cardName: card.name,
        sourceCardId: stackObject.sourceCardId })
    }
    for (const entry of chosen) {
      delete entry.card.exiledWithCardId
      delete entry.card.landImpulsePermission
      const moved = moveCardToLibrary(seats, { id: entry.card.id, sourceZone: 'exile', sourceSeatId: entry.zone.id,
        targetSeatId: seat.id, position: 'top' })
      if (!moved.ok) return moved.error
    }
    return undefined
  },
  // This player's top library card goes to their hand.
  libraryTopToHand: (ctx, seat) => {
    const top = seat.mainDeck?.at(-1)
    if (!top) return undefined
    const moved = moveCardToHand(ctx.seats, { id: top.id, targetSeatId: seat.id })
    return moved.ok ? undefined : moved.error
  },
  // This player's top library card goes to their graveyard.
  // With data.milled, the move is reported as a milled card.
  libraryTopToGraveyard: (ctx, seat, step) => {
    const top = seat.mainDeck?.pop()
    if (!top) return undefined
    seat.deckCount = seat.mainDeck.length
    putCardIntoGraveyard(seat, top, { from: 'library', seats: ctx.seats, turnState: ctx.turnState })
    if (step?.data?.milled === true) ctx.events.push({ type: 'card-milled', seatId: seat.id, cardId: top.id, cardName: top.name })
    return undefined
  },
  // B27: a gift was given to this player (the Gift recipient): reported for "whenever you give a gift" (the giver is the controller).
  giftGiven: (ctx, recipient) => {
    ctx.events.push({ type: 'gift-given', seatId: ctx.stackObject.controllerSeatId, recipientSeatId: recipient.id, cardId: ctx.stackObject.sourceCardId })
    return undefined
  },
  // Gift a token: this player (the Gift recipient) creates the source card's
  // token named data.tokenName (tapped with data.tapped).
  giftTokenCreated: (ctx, recipient, step) => {
    const { seats, turnState, stackObject } = ctx
    const data = step.data ?? {}
    const token = stackObject.cardSnapshot?.tokens?.find((item) => item.name === data.tokenName)
    if (!token || typeof token.scryfall_uri !== 'string' || typeof token.type_line !== 'string') {
      return `This card has no matching ${data.tokenName} Gift token.`
    }
    recipient.battlefieldCards ??= []
    const position = findAvailableBattlefieldPosition(recipient)
    const createdToken = { id: randomUUID(), ownerSeatId: recipient.id, name: token.name, type_line: token.type_line,
      scryfall_uri: token.scryfall_uri, imageUrl: token.imageUrl ?? '/card-back.webp', power: token.power,
      toughness: token.toughness,
      ...(Number.isSafeInteger(data.crewPowerBonus) ? { crewPowerBonus: data.crewPowerBonus } : {}),
      keywords: [...new Set([...(token.keywords ?? []),
        ...(typeof token.oracle_text === 'string' && /\b(?:this creature|this token) can't block\./i.test(token.oracle_text)
          ? ["Can't block"] : [])])],
      keywordValues: token.keywordValues, keywordCosts: token.keywordCosts, colors: token.colors ?? [], isToken: true,
      isRenowned: false, isMonstrous: false,
      rotation: data.tapped === true || /\bCreature\b/i.test(token.type_line ?? '')
        && seats.some((owner) => (owner.battlefieldCards ?? []).some((permanent) =>
          cardHasRule(permanent, 'creaturesEnterTapped') === true)) ? 90 : 0,
      x: position.x, y: position.y, enteredTurnNumber: turnState.turnNumber,
      ...(Number.isSafeInteger(token.plusOneCounters) && token.plusOneCounters > 0
        ? { plusOneCounters: token.plusOneCounters, showPlusOneCounters: true } : {}) }
    if (createdToken.plusOneCounters > 0) {
      ctx.events.push(counterAddedEvent({ cardId: createdToken.id, seatId: recipient.id, counterType: '+1/+1',
        amount: createdToken.plusOneCounters }, recipient.id))
    }
    const bloodthirst = bloodthirstCounterAmount(createdToken, recipient.id, seats, turnState)
    if (!bloodthirst.ok) return bloodthirst.error
    applyEntryBloodthirst(createdToken, bloodthirst.amount, recipient, ctx.events, ctx.seats, ctx.turnState)
    recipient.battlefieldCards.push(createdToken)
    ctx.events.push({ type: 'permanent-entered', cardId: createdToken.id, seatId: recipient.id, cardName: createdToken.name,
      scryfallUri: createdToken.scryfall_uri }, { type: 'token-created', seatId: recipient.id, cardId: createdToken.id,
      cardName: createdToken.name })
    return undefined
  },
  // Cloak: this player's top library card enters as a face-down 2/2 with ward 2.
  topCardCloaked: (ctx, seat) => {
    if (isBattlefieldEntryProhibitedFromZone(ctx.seats, seat.mainDeck?.at(-1), 'library')) return undefined
    const card = seat.mainDeck?.pop()
    if (!card) return undefined
    seat.deckCount = seat.mainDeck.length
    const permanent = putFaceDownCardOntoBattlefield(seat, card, 'cloak', ctx.turnState)
    ctx.events.push({ type: 'permanent-entered', cardId: permanent.id, seatId: seat.id, cardName: 'Face-down creature',
      typeLine: 'Creature' })
    return undefined
  },
  // Cascade: this player exiles cards until a nonland card with lesser mana
  // value (data.manaValue) and may cast it.
  cascadeBegun: (ctx, seat, step) => {
    const manaValue = step.data?.manaValue
    const hasAverna = controlsAvernaCascadeLand(ctx.seats, ctx.turnState, seat.id)
    const response = beginCascade(seat, manaValue, () => randomInt(1_000_000) / 1_000_000, { holdExiledIfEmpty: hasAverna })
    if (!response.ok) return response.error
    if (response.found && seat.pendingCascade) {
      seat.pendingCascade.keywordCascade = true
      ctx.events.push({ type: 'cascade-choice-created', seatId: seat.id, manaValue,
        exiledCount: response.pendingCascade.exiledCount })
    }
    return undefined
  },
  // Each planeswalker this player controls may activate one more loyalty
  // ability this turn.
  loyaltyAbilityExtraActivationGranted: (ctx, seat) => {
    const { seats, turnState } = ctx
    if (!Number.isSafeInteger(turnState.turnNumber)) return 'The planeswalker controller or current turn is unavailable.'
    for (const card of seat.battlefieldCards ?? []) {
      const characteristics = deriveCardCharacteristics(card, turnState.continuousEffects ?? [], seats, turnState)
      if (!/\bPlaneswalker\b/i.test(characteristics.typeLine)) continue
      if (card.loyaltyAbilityExtraActivationTurnNumber !== turnState.turnNumber) {
        card.loyaltyAbilityExtraActivationTurnNumber = turnState.turnNumber
        card.loyaltyAbilityExtraActivationsThisTurn = 0
      }
      card.loyaltyAbilityExtraActivationsThisTurn = (Number.isSafeInteger(card.loyaltyAbilityExtraActivationsThisTurn)
        ? card.loyaltyAbilityExtraActivationsThisTurn : 0) + 1
    }
    return undefined
  },
  // This player's commanders return to their hand from the graveyard (or the
  // command zone), then their graveyard is shuffled into their library.
  commandersReturnedAndGraveyardShuffled: (ctx, seat) => {
    const { seats } = ctx
    if (!Array.isArray(seat.mainDeck)) return 'The ability controller cannot return commanders and shuffle their graveyard.'
    seat.handCards ??= []
    seat.graveyardCards ??= []
    const commanders = [seat.commanderCard, seat.partnerCommanderCard].filter((card) => card && typeof card.id === 'string')
    const commanderIds = new Set(commanders.map((card) => card.id))
    for (const commander of commanders) {
      const graveyardCard = seat.graveyardCards.find((card) => card.id === commander.id)
      if (graveyardCard) {
        seat.graveyardCards.splice(seat.graveyardCards.indexOf(graveyardCard), 1)
        seat.handCards.push(graveyardCard)
        continue
      }
      const existsElsewhere = seats.some((candidate) =>
        [candidate.handCards, candidate.battlefieldCards, candidate.exileCards, candidate.mainDeck]
          .some((zone) => zone?.some((card) => card.id === commander.id)))
      if (!existsElsewhere) {
        seat.handCards.push(commander)
        if (seat.commanderCard?.id === commander.id) seat.commanderCard = null
        if (seat.partnerCommanderCard?.id === commander.id) seat.partnerCommanderCard = null
      }
    }
    seat.mainDeck.push(...seat.graveyardCards.filter((card) => !commanderIds.has(card.id)))
    seat.graveyardCards = []
    seat.handCount = seat.handCards.length
    seat.graveyardCount = 0
    shuffleLibraryForEffect(seat, ctx.events)
    seat.deckCount = seat.mainDeck.length
    return undefined
  },
  // This player reveals the top card of their library.
  topCardRevealed: (ctx, seat, step) => {
    const top = seat.mainDeck?.at(-1)
    if (!top) return undefined
    ctx.events.push({ type: 'card-revealed', seatId: seat.id, cardId: top.id, cardName: top.name,
      typeLine: top.type_line, ...(typeof step?.data?.reason === 'string' ? { reason: step.data.reason } : {}) })
    return undefined
  },
  // This player reveals cards from the top of their library until a creature
  // card, puts it onto the battlefield, and puts the rest on the bottom (in
  // revealed order; a later orderObjects may reorder them). Proteus Staff.
  revealedUntilCreatureOntoBattlefield: (ctx, seat) => {
    const { seats, turnState } = ctx
    if (!Array.isArray(seat.mainDeck)) return 'The targeted creature’s controller library is unavailable.'
    const revealed = []
    let foundCreature = null
    let preventedCreature = null
    while (seat.mainDeck.length > 0) {
      const card = seat.mainDeck.pop()
      revealed.push(card)
      if (!isCreature(card, deriveCardCharacteristics(card, turnState.continuousEffects ?? [], seats, turnState))) continue
      if (isBattlefieldEntryProhibitedFromZone(seats, card, 'library')) preventedCreature = card
      else foundCreature = card
      break
    }
    ctx.events.push({ type: 'cards-revealed', seatId: seat.id, sourceCardId: sourceId(ctx),
      cardIds: revealed.map((card) => card.id), cardNames: revealed.map((card) => card.name) })
    seat.mainDeck.unshift(...revealed.filter((card) => card !== foundCreature && card !== preventedCreature))
    if (preventedCreature) seat.mainDeck.push(preventedCreature)
    seat.deckCount = seat.mainDeck.length
    if (!foundCreature) return undefined
    const result = putPermanentCardOntoBattlefield(seats, turnState, seat, foundCreature, ctx.events, 'library')
    if (!result.ok || !result.entered) {
      seat.mainDeck.push(foundCreature)
      seat.deckCount = seat.mainDeck.length
      return result.ok ? undefined : result.error
    }
    return undefined
  },
  // This player reveals cards from the top of their library until a creature
  // card sharing a creature type with data.typeLine, puts it into their hand,
  // and puts the rest on the bottom in a random order (Heirloom Blade).
  revealedUntilCreatureSharingTypeToHand: (ctx, seat, step) => {
    if (!Array.isArray(seat.mainDeck) || !Array.isArray(seat.handCards)) {
      return 'The library or hand for this trigger is unavailable.'
    }
    const typeLine = step.data?.typeLine ?? ''
    const sharedTypes = new Set((typeLine.split(/\s+[—-]\s+/, 2)[1] ?? '')
      .split(/\s+/).filter(Boolean).map((subtype) => subtype.toLocaleLowerCase('en')))
    const revealed = []
    let found
    while (seat.mainDeck.length > 0) {
      const card = seat.mainDeck.pop()
      if (!card) break
      revealed.push(card)
      const cardTypes = (card.type_line ?? '').split(/\s+[—-]\s+/, 2)
      const cardSubtypes = (cardTypes[1] ?? '').split(/\s+/).map((subtype) => subtype.toLocaleLowerCase('en'))
      if (/\bCreature\b/i.test(cardTypes[0]) && cardSubtypes.some((subtype) => sharedTypes.has(subtype))) {
        found = card
        revealed.pop()
        break
      }
    }
    seat.deckCount = seat.mainDeck.length
    if (found) {
      seat.handCards.push(found)
      seat.handCount = seat.handCards.length
    }
    for (let index = revealed.length - 1; index > 0; index -= 1) {
      const swapIndex = randomInt(index + 1)
      ;[revealed[index], revealed[swapIndex]] = [revealed[swapIndex], revealed[index]]
    }
    seat.mainDeck.unshift(...revealed)
    for (const card of [...revealed, ...(found ? [found] : [])]) {
      ctx.events.push({ type: 'library-card-revealed', seatId: seat.id, cardId: card.id, cardName: card.name,
        sourceCardId: sourceId(ctx) })
    }
    return undefined
  },
  // This player mills data.count cards from the bottom of their library
  // (Cellar Door).
  // `data.count` cards, or one card plus the mill replacement bonus.
  libraryBottomMilled: (ctx, seat, step) => {
    if (!Array.isArray(seat.mainDeck) || seat.mainDeck.length === 0) return undefined
    const count = step.data?.count ?? 1 + getMillReplacementBonus(ctx.seats, seat.id)
    const milled = seat.mainDeck.splice(0, Math.min(seat.mainDeck.length, count))
    putCardsIntoGraveyard(seat, milled, { from: 'library', seats: ctx.seats, turnState: ctx.turnState })
    seat.deckCount = seat.mainDeck.length
    ctx.events.push({ type: 'cards-milled', seatId: seat.id,
      cardIds: milled.map((card) => card.id).filter((cardId) => typeof cardId === 'string') })
    return undefined
  },
  // This player mills until a creature card or data.amount cards. A creature
  // card milled this way goes onto the battlefield under the controller's
  // control, and the source is sacrificed (Helm of Obedience).
  milledUntilCreatureToController: (ctx, seat, step) => {
    const { seats, turnState, stackObject } = ctx
    const amount = step.amount !== undefined ? evaluateQuantity(ctx, step.amount) : step.data?.amount
    const controller = seats.find((item) => item.id === stackObject.controllerSeatId && !item.isEliminated)
    if (!controller || !Array.isArray(seat.mainDeck) || !Array.isArray(seat.graveyardCards)) {
      return 'The target player library or graveyard is unavailable.'
    }
    const milledCards = []
    let foundCreature
    const millLimit = amount + getMillReplacementBonus(seats, seat.id)
    while (milledCards.length < millLimit && seat.mainDeck.length > 0) {
      const card = seat.mainDeck.pop()
      milledCards.push(card)
      putCardIntoGraveyard(seat, card, { from: 'library', seats, turnState })
      if (isCreature(card, deriveCardCharacteristics(card, turnState.continuousEffects ?? [], seats, turnState))) {
        foundCreature = card
        break
      }
    }
    seat.deckCount = seat.mainDeck.length
    if (milledCards.length > 0) {
      seat.graveyardCount = seat.graveyardCards.length
      ctx.events.push({ type: 'cards-milled', seatId: seat.id,
        cardIds: milledCards.map((card) => card.id).filter((id) => typeof id === 'string') })
    }
    if (!foundCreature) return undefined
    const helm = findBattlefieldCard(seats, stackObject.sourceCardId)
    if (helm) {
      const sacrifice = sacrificePermanentForRules(seats, turnState, helm.card.id)
      if (sacrifice) ctx.events.push(sacrifice.event)
    }
    if (isBattlefieldEntryProhibitedFromZone(seats, foundCreature, 'graveyard')) return undefined
    const graveyardIndex = seat.graveyardCards.findIndex((card) => card.id === foundCreature.id)
    if (graveyardIndex >= 0) seat.graveyardCards.splice(graveyardIndex, 1)
    seat.graveyardCount = seat.graveyardCards.length
    controller.battlefieldCards ??= []
    controller.battlefieldCards.push(foundCreature)
    controller.battlefieldCount = controller.battlefieldCards.length
    ctx.events.push({ type: 'permanent-entered', cardId: foundCreature.id, seatId: controller.id,
      ownerSeatId: Number.isSafeInteger(foundCreature.ownerSeatId) ? foundCreature.ownerSeatId : seat.id,
      name: foundCreature.name, typeLine: foundCreature.type_line,
      scryfallUri: foundCreature.scryfall_uri, keywords: foundCreature.keywords ?? [] })
    return undefined
  },
  // This player reveals cards from the top of their library until a creature
  // card with mana value data.manaValue, puts it onto the battlefield, and
  // puts the rest on the bottom in a random order (Bag of Tricks).
  revealedUntilCreatureWithManaValue: (ctx, seat, step) => {
    const { seats, turnState } = ctx
    if (!Array.isArray(seat.mainDeck)) return 'The library is unavailable.'
    // The mana value: the step's `amount` (a quantity), or data.manaValue.
    const manaValue = step.amount !== undefined ? evaluateQuantity(ctx, step.amount) : step.data?.manaValue
    const revealed = []
    let foundCreature = null
    let preventedCreature = null
    while (seat.mainDeck.length > 0) {
      const card = seat.mainDeck.pop()
      revealed.push(card)
      const characteristics = deriveCardCharacteristics(card, turnState.continuousEffects ?? [], seats, turnState)
      if (!isCreature(card, characteristics) || Number(card.cmc) !== manaValue) continue
      if (isBattlefieldEntryProhibitedFromZone(seats, card, 'library')) preventedCreature = card
      else foundCreature = card
      break
    }
    ctx.events.push({ type: 'cards-revealed', seatId: seat.id, sourceCardId: sourceId(ctx),
      cardIds: revealed.map((card) => card.id), cardNames: revealed.map((card) => card.name) })
    const remaining = revealed.filter((card) => card !== foundCreature && card !== preventedCreature)
    shuffleCards(remaining)
    seat.mainDeck.unshift(...remaining)
    if (preventedCreature) seat.mainDeck.push(preventedCreature)
    seat.deckCount = seat.mainDeck.length
    if (foundCreature) {
      const result = putPermanentCardOntoBattlefield(seats, turnState, seat, foundCreature, ctx.events, 'library')
      if (!result.ok || !result.entered) {
        seat.mainDeck.push(foundCreature)
        seat.deckCount = seat.mainDeck.length
        return result.ok ? undefined : result.error
      }
    }
    return undefined
  },
  // This player may (data.optionalSearch) search their library for a land
  // (data.searchKind/searchValue, labeled data.searchLabel) to put onto
  // data.destination; data.followupSearchSeatId searches next. Opens the
  // library search even when nothing matches (Ghost Quarter, Field of Ruin).
  landSearchOffered: (ctx, seat, step) => {
    if (!Array.isArray(seat.mainDeck) || !Array.isArray(seat.handCards)) return undefined
    const anyClaimed = (ctx.seats ?? []).some((s) => Boolean(s?.resumeToken))
    if (anyClaimed && !seat.resumeToken) return undefined
    const data = step.data ?? {}
    const seenIds = new Set()
    for (const card of seat.mainDeck) {
      if (typeof card.id !== 'string' || !card.id || seenIds.has(card.id)) card.id = randomUUID()
      seenIds.add(card.id)
    }
    seat.pendingLandcycling = {
      landType: data.searchLabel, keyword: 'land ability', searchKind: data.searchKind, searchValue: data.searchValue,
      destination: data.destination, sourceCardName: ctx.stackObject.cardSnapshot?.name ?? 'Land ability',
      optionalSearch: data.optionalSearch ?? true,
      ...(Number.isSafeInteger(data.followupSearchSeatId)
        ? { followupSearchSeatId: data.followupSearchSeatId }
        : data.followupSearchSeatId === 'controller' && Number.isSafeInteger(ctx.stackObject?.controllerSeatId)
          ? { followupSearchSeatId: ctx.stackObject.controllerSeatId }
          : {}),
      candidateCardIds: seat.mainDeck.filter((card) => matchesCyclingSearch(card, data.searchKind, data.searchValue, ctx.seats))
        .map((card) => card.id),
    }
    ctx.events.push({ type: 'landcycling-choice-created', seatId: seat.id, landType: data.searchLabel })
    return undefined
  },
  // This player discards their hand, each card to its owner's graveyard (or
  // exile, for Abandoned Sarcophagus).
  handDiscardedToOwners: (ctx, seat) => {
    for (const card of [...(seat.handCards ?? [])]) {
      const owner = ctx.seats.find((entry) => entry.id === card.ownerSeatId) ?? seat
      const exiled = wouldAbandonedSarcophagusExileCard(ctx.seats, card)
      const moved = exiled
        ? moveCardToExile(ctx.seats, { id: card.id, sourceZone: 'hand', sourceSeatId: seat.id, targetSeatId: owner.id })
        : moveCardToGraveyard(ctx.seats, { id: card.id, targetSeatId: owner.id, sourceZone: 'hand' }, { turnState: ctx.turnState })
      if (!moved.ok) return moved.error ?? 'The card could not be discarded.'
      markCardDiscardedThisTurn(ctx.turnState, card.id)
      ctx.events.push({ type: 'card-discarded', seatId: seat.id, cardId: card.id, cardName: card.name,
        typeLine: card.type_line, sourceCardId: sourceId(ctx), destination: exiled ? 'exile' : 'graveyard' })
    }
    return undefined
  },
  // This player's graveyard goes into its cards' owners' libraries; each of
  // those libraries (and data.alsoShuffleSeatIds) is shuffled.
  // `data.alsoShuffleSourceOwner`: the source's owner shuffles too (the source was put into that library).
  graveyardIntoOwnersLibrariesShuffled: (ctx, seat, step) => {
    const owners = new Set(step.data?.alsoShuffleSeatIds ?? [])
    if (step.data?.alsoShuffleSourceOwner === true) {
      const owner = resolvePlayer(ctx, 'sourceOwner')
      if (owner) owners.add(owner.id)
    }
    for (const card of seat.graveyardCards ?? []) {
      const ownerSeatId = Number.isSafeInteger(card.ownerSeatId) ? card.ownerSeatId : seat.id
      const owner = ctx.seats.find((entry) => entry.id === ownerSeatId && !entry.isEliminated)
      if (!owner || !Array.isArray(owner.mainDeck)) return 'A card owner cannot shuffle their cards into a library.'
      owner.mainDeck.push(card)
      owners.add(owner.id)
    }
    seat.graveyardCards = []
    seat.graveyardCount = 0
    for (const ownerSeatId of owners) {
      const owner = ctx.seats.find((entry) => entry.id === ownerSeatId)
      if (!owner || !Array.isArray(owner.mainDeck)) continue
      shuffleLibraryForEffect(owner, ctx.events)
      owner.deckCount = owner.mainDeck.length
    }
    return undefined
  },
  // Grinning Totem: the source card, still exiled by it for this player, is
  // put into its owner's graveyard.
  grinningTotemExileExpired: (ctx, seat) => {
    const exileOwner = ctx.seats.find((entry) => entry.exileCards?.some((card) => card.id === sourceId(ctx)
      && card.grinningTotemControllerSeatId === seat.id))
    const index = exileOwner?.exileCards?.findIndex((card) => card.id === sourceId(ctx)) ?? -1
    if (!exileOwner || index < 0) return
    const [card] = exileOwner.exileCards.splice(index, 1)
    exileOwner.exileCount = exileOwner.exileCards.length
    const ownerId = Number.isSafeInteger(card.ownerSeatId) ? card.ownerSeatId : exileOwner.id
    const owner = ctx.seats.find((entry) => entry.id === ownerId && !entry.isEliminated)
    if (!owner) return
    delete card.grinningTotemControllerSeatId
    delete card.landImpulsePermission
    delete card.exiledWithCardId
    putCardIntoGraveyard(owner, card, { from: 'exile', seats: ctx.seats, turnState: ctx.turnState })
    ctx.events.push({ type: 'card-returned-to-graveyard', seatId: owner.id, cardId: card.id, cardName: card.name,
      reason: 'grinning-totem-expired' })
  },
  // Thought Dissector: reveal cards from the top of this player's library
  // (up to `amount`) until an artifact; that artifact enters under the
  // ability's controller (who sacrifices the source) and the rest are milled.
  thoughtDissectorRevealed: (ctx, seat, step) => {
    const controller = ctx.seats.find((entry) => entry.id === ctx.stackObject.controllerSeatId && !entry.isEliminated)
    if (!controller || !Array.isArray(seat.mainDeck)) return undefined
    const count = Math.min(evaluateQuantity(ctx, step.amount ?? 0), seat.mainDeck.length)
    if (count <= 0) return undefined
    const revealed = seat.mainDeck.slice(-count).reverse()
    const artifactIndex = revealed.findIndex((card) => /\bArtifact\b/i.test(
      deriveCardCharacteristics(card, ctx.turnState.continuousEffects ?? [], ctx.seats, ctx.turnState).typeLine))
    const revealedCount = artifactIndex >= 0 ? artifactIndex + 1 : revealed.length
    const moved = seat.mainDeck.splice(seat.mainDeck.length - revealedCount, revealedCount)
    const extraMilled = seat.mainDeck.splice(Math.max(0, seat.mainDeck.length
      - (moved.length > 0 ? getMillReplacementBonus(ctx.seats, seat.id) : 0)))
    seat.deckCount = seat.mainDeck.length
    const stolen = artifactIndex >= 0 ? revealed[artifactIndex] : null
    const milled = [...moved, ...extraMilled]
    putCardsIntoGraveyard(seat, milled, { from: 'library', seats: ctx.seats, turnState: ctx.turnState })
    for (const card of milled) ctx.events.push({ type: 'card-milled', seatId: seat.id, cardId: card.id })
    if (!stolen) return undefined
    const source = findBattlefieldCard(ctx.seats, sourceId(ctx))
    const sacrificed = source ? sacrificePermanentForRules(ctx.seats, ctx.turnState, source.card.id) : null
    if (sacrificed?.event) ctx.events.push(sacrificed.event)
    if (isBattlefieldEntryProhibitedFromZone(ctx.seats, stolen, 'graveyard')) return undefined
    const index = seat.graveyardCards.findIndex((card) => card.id === stolen.id)
    if (index >= 0) seat.graveyardCards.splice(index, 1)
    seat.graveyardCount = seat.graveyardCards.length
    controller.battlefieldCards ??= []
    controller.battlefieldCards.push(stolen)
    controller.battlefieldCount = controller.battlefieldCards.length
    ctx.events.push({ type: 'permanent-entered', cardId: stolen.id, seatId: controller.id,
      ownerSeatId: stolen.ownerSeatId ?? seat.id, name: stolen.name, typeLine: stolen.type_line })
    return undefined
  },
  ...PLAYER_TURN_MARKS,
}
