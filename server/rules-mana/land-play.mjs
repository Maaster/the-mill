import { putCardIntoGraveyard } from '../rules-state/graveyard-moves.mjs'
import { payableLife } from '../engine/spell-cast-helpers.mjs'
import { deriveCardCharacteristics, getBasicLandManaColor } from '../rules-characteristics.mjs'
import { normalizeLand } from '../engine/card-definition.mjs'
import { notePlayedLand } from '../engine/damage-history.mjs'
import { findPlayerEffects } from '../rules-state/player-effects.mjs'
import { getBlockingPendingInteractionError, hasPendingInteraction } from '../rules-state/pending-interaction.mjs'
import { needsLandEquilibriumSacrifice } from '../engine/domains/mana-rules.mjs'
import { removeSeatSideboardCard } from '../engine/sideboard.mjs'
import { matchesObject } from '../engine/filters.mjs'
import { normalizeCreatureType } from './mana-restrictions.mjs'
import { markSeatLostLifeThisTurn, startSeatEngines } from '../rules-state.mjs'
import { getCounterAmount } from '../rules-state/rules-counters.mjs'
import { replacedCounterAmount } from '../rules-state/counter-replacements.mjs'
import { doesOrbOfDreamsApply, entersTappedByStatic, getCardSpell, getPlayerStatics } from '../card-rules.mjs'
import { enteringPermanentLostEntryAbilities } from '../engine/entering-characteristics.mjs'
import { entersTappedByPlayerEffect, entersUntappedByStatic } from '../engine/land-entries.mjs'
import { placePrintedEntryCounters } from '../engine/entry-counters.mjs'
import { getLandManaOptionsForGame } from './mana-payment.mjs'
import {
  applyLandCopyCharacteristics,
  applyLandEntryCounters,
  getLandEntryTapped,
  resolveLandEntrySacrifices,
} from './land-entry-rules.mjs'
import {
  ALLOWED_LAND_SOURCE_ZONES,
  LAND_PLAY_ORIGINS,
  consumeLandPlaySourcePermissions,
  isValidLandPlayPosition,
  resolveLandPlaySourceAndPermissions,
} from './land-play-permissions.mjs'

export { applyLandCopyCharacteristics, getLandEntryTapped }

export function markLandPlayedThisTurn(turnState, seatId) {
  const landPlaysThisTurn = Number.isSafeInteger(turnState.landPlaysThisTurn)
    ? turnState.landPlaysThisTurn
    : turnState.landPlayUsedThisTurn === true ? 1 : 0
  turnState.landPlaysThisTurn = landPlaysThisTurn + 1
  turnState.landPlayUsedThisTurn = true
  turnState.landPlayedSeatIdsThisTurn ??= []
  if (!turnState.landPlayedSeatIdsThisTurn.includes(seatId)) {
    turnState.landPlayedSeatIdsThisTurn.push(seatId)
  }
}

export function hasUsedAllLandPlays(turnState, seats = [], actorSeatId) {
  const landPlaysThisTurn = Number.isSafeInteger(turnState.landPlaysThisTurn)
    ? turnState.landPlaysThisTurn
    : turnState.landPlayUsedThisTurn === true ? 1 : 0
  const grantedPlays = Number.isSafeInteger(turnState.additionalLandPlaysThisTurn)
    ? turnState.additionalLandPlaysThisTurn
    : 0
  const staticPlays = seats.reduce((total, seat) =>
    total + (seat.battlefieldCards ?? []).reduce((seatTotal, card) => {
      const definition = getCardSpell(card)
      const threshold = definition?.statics.additionalLandPlaysAtCounterThreshold
      return seatTotal + (definition?.statics.additionalLandPlays ?? 0)
        + (seat.id === actorSeatId && threshold
          && getCounterAmount(card, threshold.counterType) >= threshold.amount
          ? threshold.landPlays
          : 0)
    }, 0), 0)
  const playerStatics = getPlayerStatics(seats, turnState, actorSeatId)
  if (playerStatics.unlimitedLandPlays === true) return false
  const additionalPlays = grantedPlays + staticPlays + playerStatics.additionalLandPlays
  return landPlaysThisTurn >= 1 + additionalPlays
}

import { resetMandatoryLoopTracker } from '../engine/mandatory-loop-detector.mjs'
export function playBasicLand(seats, turnState, actorSeatId, cardId, position = {}) {
  const paymentBlockError = getBlockingPendingInteractionError(turnState, null, 'playing a land', {
    onlyKinds: ['wardPayment', 'rhysticCavePayment'],
  })
  if (paymentBlockError) return { ok: false, error: paymentBlockError }
  if (!turnState.rulesEnabled || turnState.gameOver) {
    return { ok: false, error: 'Land plays are unavailable while the rules engine is disabled.' }
  }
  const sourceZone = position?.sourceZone ?? 'hand'
  if (!ALLOWED_LAND_SOURCE_ZONES.includes(sourceZone)) {
    return { ok: false, error: 'That land cannot be played from the selected zone.' }
  }
  const beginWithLuckCounter = position?.beginWithLuckCounter === true
  if (sourceZone !== 'hand' && beginWithLuckCounter) {
    return { ok: false, error: 'A land played outside your hand cannot use an opening-hand action.' }
  }
  if (turnState.prioritySeatId !== actorSeatId && !beginWithLuckCounter) {
    return { ok: false, error: 'Only the player with priority can play a land.' }
  }
  if ((turnState.activeSeatId !== actorSeatId
    || !['precombatMain', 'postcombatMain'].includes(turnState.step)
    || (turnState.stack ?? []).length > 0) && !beginWithLuckCounter) {
    return { ok: false, error: 'Lands can only be played during your main phase with priority and an empty stack.' }
  }
  if (beginWithLuckCounter
    && (turnState.turnNumber !== 1
      || turnState.gemstoneCavernsOpeningWindowOpen !== true
      || turnState.activeSeatId === actorSeatId
      || (turnState.stack ?? []).length > 0)) {
    return { ok: false, error: 'Gemstone Caverns can only use its opening-hand action before the starting player begins their first turn.' }
  }
  if (findPlayerEffects(turnState, 'cantPlayLands', actorSeatId).some((effect) => !effect.spells)
    || getPlayerStatics(seats, turnState, actorSeatId).cantPlayLands) {
    return { ok: false, error: "You can't play lands this turn." }
  }
  if (hasUsedAllLandPlays(turnState, seats, actorSeatId) && !beginWithLuckCounter) {
    return { ok: false, error: 'You have already played a land this turn.' }
  }
  const seat = seats.find((item) => item.id === actorSeatId && item.resumeToken && !item.isEliminated)
  if (!seat) return { ok: false, error: 'Only a player still in the game can play a land.' }
  const discoverError = getBlockingPendingInteractionError(turnState, seats, 'playing a land', {
    onlyKinds: ['discover'],
  })
  if (discoverError) return { ok: false, error: discoverError }
  if (hasPendingInteraction(null, [seat], { onlyKinds: ['inspection', 'discover', 'cascade', 'landcycling'] })) {
    return { ok: false, error: 'Resolve your current library choice before playing a land.' }
  }
  if (typeof cardId !== 'string' || !cardId) {
    return {
      ok: false,
      error: sourceZone === 'graveyard'
        ? 'Choose a land from your graveyard.'
        : 'Choose a land from your hand.',
    }
  }
  if (!isValidLandPlayPosition(position)) {
    return { ok: false, error: 'The land placement is invalid.' }
  }

  const resolved = resolveLandPlaySourceAndPermissions(seats, turnState, seat, actorSeatId, cardId, sourceZone, position)
  if (!resolved.ok) return resolved
  const {
    sourceCards,
    sourceIndex,
    card,
    landDefinition: rawLandDefinition,
    topOfLibraryLandGrant,
    staticGraveyardLandGrant,
    cardGraveyardLandEntersTapped,
    landImpulseEntersTapped,
  } = resolved
  const entryAbilitiesLost = !beginWithLuckCounter
    && enteringPermanentLostEntryAbilities(seats, turnState, card, actorSeatId)
  const landDefinition = entryAbilitiesLost && rawLandDefinition
    ? { ...rawLandDefinition, entry: { kind: 'untapped' }, onEntry: {} }
    : rawLandDefinition

  const manaOptions = getLandManaOptionsForGame(card, seats)
  if (landDefinition?.onEntry.chooseColor === true
    ? !['white', 'blue', 'black', 'red', 'green'].includes(position.chosenManaColor)
      || position.chosenManaColor === landDefinition.onEntry.chooseColorExcluding
    : position.chosenManaColor !== undefined) {
    return { ok: false, error: `Choose a color for ${card.name} as it enters.` }
  }
  if (landDefinition?.onEntry.chooseBasicLandType === true
    ? !['Plains', 'Island', 'Swamp', 'Mountain', 'Forest'].includes(position.chosenBasicLandType)
    : position.chosenBasicLandType !== undefined) {
    return { ok: false, error: `Choose a basic land type for ${card.name} as it enters.` }
  }
  const chosenCreatureTypeOptions = landDefinition?.onEntry.chooseCreatureTypeOptions
  const chosenCreatureType = typeof position.chosenCreatureType === 'string'
    ? chosenCreatureTypeOptions?.find((type) =>
      normalizeCreatureType(type) === normalizeCreatureType(position.chosenCreatureType))
      ?? position.chosenCreatureType.trim().replace(/\s+/g, ' ')
    : undefined
  if (landDefinition?.onEntry.chooseCreatureType === true
    ? !chosenCreatureType
      || Array.isArray(chosenCreatureTypeOptions)
        && !chosenCreatureTypeOptions.some((type) =>
          normalizeCreatureType(type) === normalizeCreatureType(position.chosenCreatureType))
    : position.chosenCreatureType !== undefined) {
    return { ok: false, error: `Choose a valid creature type for ${card.name} as it enters.` }
  }
  if (beginWithLuckCounter) {
    if (landDefinition?.onEntry.openingHandLuckCounter !== true) {
      return { ok: false, error: 'That land has no supported opening-hand action.' }
    }
    const exileIndex = seat.handCards.findIndex((item) =>
      item.id === position.exileCardId && item.id !== card.id)
    if (exileIndex < 0) {
      return { ok: false, error: 'Choose another card in your hand to exile for Gemstone Caverns.' }
    }
    const [playedCard] = seat.handCards.splice(sourceIndex, 1)
    const adjustedExileIndex = exileIndex > sourceIndex ? exileIndex - 1 : exileIndex
    const [exiledCard] = seat.handCards.splice(adjustedExileIndex, 1)
    seat.handCount = seat.handCards.length
    seat.exileCards ??= []
    seat.exileCards.push(exiledCard)
    seat.exileCount = seat.exileCards.length
    const luckAmount = replacedCounterAmount(seats, turnState, seat, playedCard, 'luck', 1).amount
    const enteredCard = {
      ...playedCard,
      ...(luckAmount > 0 ? { luckCounters: luckAmount } : {}),
      isFlipped: false,
      rotation: 0,
      x: Math.max(0, Math.min(100, position.x ?? 50)),
      y: Math.max(0, Math.min(100, position.y ?? 50)),
    }
    if (landDefinition?.onEntry.chooseColor === true) enteredCard.chosenManaColor = position.chosenManaColor
    if (landDefinition?.onEntry.chooseCreatureType === true) enteredCard.chosenCreatureType = chosenCreatureType
    if (landDefinition?.onEntry.chooseBasicLandType === true) {
      enteredCard.chosenBasicLandType = position.chosenBasicLandType
      const [types, subtypeLine = ''] = enteredCard.type_line.split(/\s+[—-]\s+/, 2)
      enteredCard.type_line = `${types} — ${[...new Set([
        ...subtypeLine.split(/\s+/).filter(Boolean),
        position.chosenBasicLandType,
      ])].join(' ')}`
    }
    placePrintedEntryCounters(seats, turnState, seat, enteredCard)
    const entryTs = Number.isSafeInteger(turnState.nextEffectTimestamp) ? turnState.nextEffectTimestamp : 1
    enteredCard.battlefieldTimestamp = entryTs
    turnState.nextEffectTimestamp = entryTs + 1
    delete enteredCard.sagaGrantedLandAbilities
    seat.battlefieldCards.push(enteredCard)
    notePlayedLand(enteredCard)
    if (landDefinition?.onEntry.startsEngines === true) startSeatEngines(seat)
    turnState.gemstoneCavernsOpeningWindowOpen = false
    turnState.passedPrioritySeatIds = []
    return {
      ok: true,
      cardName: card.name,
      cardId: card.id,
      enteredWithLuckCounter: luckAmount > 0,
      exiledCardName: exiledCard.name,
    }
  }
  if (turnState.activeSeatId !== actorSeatId
    || !['precombatMain', 'postcombatMain'].includes(turnState.step)
    || (turnState.stack ?? []).length > 0) {
    return { ok: false, error: 'Lands can only be played during your main phase with priority and an empty stack.' }
  }
  if (findPlayerEffects(turnState, 'cantPlayLands', actorSeatId).some((effect) => !effect.spells
    || matchesObject({ seats, turnState, bindings: {}, subject: null,
      stackObject: { controllerSeatId: effect.controllerSeatId ?? actorSeatId, sourceCardId: effect.sourceCardId } },
      card, seat, effect.spells))
    || getPlayerStatics(seats, turnState, actorSeatId).cantPlayLands) {
    return { ok: false, error: "You can't play that land." }
  }
  if (hasUsedAllLandPlays(turnState, seats, actorSeatId)) {
    return { ok: false, error: 'You have already played a land this turn.' }
  }
  const hasSupportedRule = Boolean(rawLandDefinition || getBasicLandManaColor(card))
  const revealCardId = position.revealCardId
  const landEntryTapped = getLandEntryTapped(
    seats,
    actorSeatId,
    card,
    position.payLifeForUntapped,
    revealCardId,
    position.beholdControlledSubtype,
    position.copyLandCardId,
    position.enterTappedForRadCounters,
    turnState,
  )
  const tapped = landEntryTapped === null
    ? null
    : landEntryTapped || doesOrbOfDreamsApply(seats, card.id)
  if (position.enterTappedForRadCounters !== undefined
    && landDefinition?.entry?.kind !== 'mayEnterTappedForRadCounters') {
    return { ok: false, error: 'That land has no rad-counter entry choice.' }
  }
  const copyLandEntry = ['copyLandFromGraveyard', 'copyLandFromBattlefield']
    .includes(landDefinition?.entry?.kind)
  const explicitlyNoManaAbility = landDefinition?.productions?.length === 0
  if (!hasSupportedRule
    || (manaOptions.length === 0
      && !landDefinition?.activatedAbilities?.length
      && !explicitlyNoManaAbility
      && !landDefinition?.onEntry.chooseBasicLandType
      && !copyLandEntry)
    || tapped === null) {
    return { ok: false, error: 'That land does not have a fully supported land rule definition.' }
  }
  if (landDefinition?.entry?.kind === 'mayEnterTappedForRadCounters'
    && position.enterTappedForRadCounters === undefined) {
    return { ok: false, error: `Choose whether ${card.name} enters tapped for rad counters.` }
  }
  const hasModular = card.keywords?.some((keyword) =>
    typeof keyword === 'string' && keyword.toLocaleLowerCase('en') === 'modular')
  const modularCounters = hasModular ? card.keywordValues?.Modular : 0
  if (hasModular
    && (!Number.isSafeInteger(modularCounters) || modularCounters < 1 || modularCounters > 999)) {
    return { ok: false, error: `${card.name} needs a structured Modular value to enter the battlefield.` }
  }
  const lifePaid = landDefinition?.entry?.kind === 'payLifeOrTapped'
    && position.payLifeForUntapped === true
    ? landDefinition.entry.amount
    : 0
  if (lifePaid > 0 && payableLife(seats, turnState, seat) < lifePaid) {
    return { ok: false, error: `You need at least ${lifePaid} life to have that land enter untapped.` }
  }

  const landEqTriggered = needsLandEquilibriumSacrifice(seats, turnState, actorSeatId, card, deriveCardCharacteristics)
  const sacrificeCheck = resolveLandEntrySacrifices(
    seats, turnState, seat, actorSeatId, card, landDefinition, position.sacrificeLandCardIds,
  )
  if (!sacrificeCheck.ok) return sacrificeCheck
  const { replacementSacrifices, replacementSendsLandToGraveyard } = sacrificeCheck

  const removedCard = sourceZone === 'sideboard'
    ? removeSeatSideboardCard(seat, cardId)
    : sourceCards.splice(sourceIndex, 1)[0]
  if (!removedCard) return { ok: false, error: 'That land is no longer available to play.' }
  const playedCard = position.faceIndex === undefined
    ? removedCard
    : { ...removedCard, isTransformed: position.faceIndex === 1 }
  consumeLandPlaySourcePermissions(seats, turnState, seat, actorSeatId, sourceZone, playedCard, card, resolved)

  if (replacementSendsLandToGraveyard) {
    const ownerSeatId = Number.isSafeInteger(playedCard.ownerSeatId) ? playedCard.ownerSeatId : seat.id
    const owner = seats.find((item) => item.id === ownerSeatId)
    if (!owner) return { ok: false, error: `${card.name}'s owner is no longer in the game.` }
    putCardIntoGraveyard(owner, playedCard, { from: LAND_PLAY_ORIGINS[sourceZone] ?? 'hand', seats, turnState })
    markLandPlayedThisTurn(turnState, actorSeatId)
    turnState.passedPrioritySeatIds = []
    return {
      ok: true,
      cardName: card.name,
      destination: 'graveyard',
      sourceZone,
      sacrificedCards: replacementSacrifices.map((result) => result.event.name),
      ...(replacementSacrifices.length > 0
        ? { events: replacementSacrifices.map((result) => result.event) }
        : {}),
    }
  }

  const enteredCard = {
    ...playedCard,
    isFlipped: false,
    rotation: tapped ? 90 : 0,
    enteredTurnNumber: turnState.turnNumber,
    ...(Number.isSafeInteger(staticGraveyardLandGrant?.grantDiesExileAndGainLife) && staticGraveyardLandGrant.grantDiesExileAndGainLife > 0
      ? { diesExileAndGainLife: staticGraveyardLandGrant.grantDiesExileAndGainLife } : {}),
    battlefieldTimestamp: (() => {
      const ts = Number.isSafeInteger(turnState.nextEffectTimestamp) ? turnState.nextEffectTimestamp : 1
      turnState.nextEffectTimestamp = ts + 1
      return ts
    })(),
    x: Math.max(0, Math.min(100, position.x ?? 50)),
    y: Math.max(0, Math.min(100, position.y ?? 50)),
  }
  if (landDefinition?.onEntry.chooseColor === true) enteredCard.chosenManaColor = position.chosenManaColor
  if (landDefinition?.onEntry.chooseCreatureType === true) enteredCard.chosenCreatureType = chosenCreatureType
  if (landDefinition?.onEntry.chooseBasicLandType === true) {
    enteredCard.chosenBasicLandType = position.chosenBasicLandType
    const [types, subtypeLine = ''] = enteredCard.type_line.split(/\s+[—-]\s+/, 2)
    enteredCard.type_line = `${types} — ${[...new Set([
      ...subtypeLine.split(/\s+/).filter(Boolean),
      position.chosenBasicLandType,
    ])].join(' ')}`
  }
  delete enteredCard.sagaGrantedLandAbilities
  const copyLandZone = landDefinition?.entry?.kind === 'copyLandFromBattlefield'
    ? 'battlefieldCards'
    : landDefinition?.entry?.kind === 'copyLandFromGraveyard'
      ? 'graveyardCards'
      : null
  const copyLandCard = copyLandZone && typeof position.copyLandCardId === 'string'
    ? seats.flatMap((item) => item[copyLandZone] ?? [])
      .find((candidate) => candidate.id === position.copyLandCardId)
    : undefined
  if (copyLandCard) {
    applyLandCopyCharacteristics(enteredCard, copyLandCard, landDefinition?.entry?.kind === 'copyLandFromGraveyard')
  }
  const entryCounterEvents = []
  placePrintedEntryCounters(seats, turnState, seat, enteredCard, entryCounterEvents)
  if (sourceZone === 'landImpulse' || sourceZone === 'ubaMask') {
    entryCounterEvents.push({
      type: 'land-played',
      seatId: actorSeatId,
      cardId: enteredCard.id,
      originZone: 'exile',
    })
  }
  if (sourceZone === 'libraryTop' && topOfLibraryLandGrant?.sourceCardId) {
    entryCounterEvents.push({
      type: 'top-of-library-played',
      cardId: topOfLibraryLandGrant.sourceCardId,
      sourceCardId: topOfLibraryLandGrant.sourceCardId,
      seatId: actorSeatId,
    })
  }
  applyLandEntryCounters(seats, turnState, seat, actorSeatId, enteredCard, landDefinition, position, modularCounters, entryCounterEvents)

  seat.battlefieldCards.push(enteredCard)
  notePlayedLand(enteredCard)
  if (landEqTriggered) entryCounterEvents.push({ type: 'land-equilibrium-sacrifice', seatId: actorSeatId })
  const voluntarilyTappedForRad = landDefinition?.entry?.kind === 'mayEnterTappedForRadCounters'
    && position.enterTappedForRadCounters === true
  if (!voluntarilyTappedForRad && entersUntappedByStatic(seats, turnState, enteredCard)) {
    enteredCard.rotation = 0
  } else if (enteredCard.rotation !== 90 && (entersTappedByStatic(seats, turnState, enteredCard)
    || entersTappedByPlayerEffect(seats, turnState, enteredCard) || landImpulseEntersTapped || cardGraveyardLandEntersTapped)) {
    enteredCard.rotation = 90
  }
  const effectiveNormalizedLand = entryAbilitiesLost
    ? null
    : normalizeLand(enteredCard.landRulesDefinition ?? landDefinition)
  if (effectiveNormalizedLand?.onEntry.startsEngines === true) {
    startSeatEngines(seat)
  }
  if (lifePaid > 0) {
    seat.lifeTotal -= lifePaid
    markSeatLostLifeThisTurn(turnState, actorSeatId, seats, lifePaid)
  }
  const revealedCard = typeof revealCardId === 'string'
    ? seat.handCards.find((handCard) => handCard.id === revealCardId)
    : undefined
  markLandPlayedThisTurn(turnState, actorSeatId)
  resetMandatoryLoopTracker(turnState)
  turnState.passedPrioritySeatIds = []
  return {
    ok: true,
    cardName: card.name,
    cardId: card.id,
    sourceZone,
    entersTapped: enteredCard.rotation === 90,
    ...(lifePaid > 0 ? { lifePaid } : {}),
    ...(revealedCard ? { revealedCardName: revealedCard.name } : {}),
    ...(manaOptions.length === 1 ? { manaColor: manaOptions[0] } : {}),
    ...(replacementSacrifices.length > 0
      ? { sacrificedCards: replacementSacrifices.map((result) => result.event.name) }
      : {}),
    ...(replacementSacrifices.length > 0 || entryCounterEvents.length > 0
      ? { events: [...replacementSacrifices.map((result) => result.event), ...entryCounterEvents] }
      : {}),
  }
}
