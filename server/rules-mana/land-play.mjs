import { putCardIntoGraveyard } from '../rules-state/graveyard-moves.mjs'
import { graveyardLandPlayStatic, sideboardPlayStatic, useGraveyardCastStatic, useGraveyardLandPlayStatic } from '../rules-casting/graveyard-cast-statics.mjs'
import { isBlockedFromOwnGraveyardByShamansTrance } from '../engine/domains/zone-and-target-rules.mjs'
import { linkExiledCard, endOneAmongPlayGroup } from '../engine/exile-and-escape-helpers.mjs'
import { libraryTopGrant, payableLife } from '../engine/spell-cast-helpers.mjs'
import { matchingTopOfLibraryPlayPermissions, useTopOfLibraryPlayPermission } from '../rules-casting/library-top-permissions.mjs'
import { deriveCardCharacteristics, evaluateSourceCondition, effectSourceEntry, findBattlefieldCard, getBasicLandManaColor, getLandRulesDefinition, hasLostAllAbilities, isTransformingDoubleFacedCard } from '../rules-characteristics.mjs'
import { landHasRule, normalizeLand } from '../engine/card-definition.mjs'
import { isCorneredMarketProhibited, canPlayFromSenTripletsHand, getNullChamberBlockError } from '../engine/domains/choices-and-players.mjs'
import { isTomikGraveyardLandPlayProhibited } from '../engine/domains/combat-statics.mjs'
import { hasCantPlayLandsOrCastFromHand, hasPlayForestsFromGraveyard } from '../engine/domains/zone-statics-and-locks.mjs'
import { notePlayedLand } from '../engine/damage-history.mjs'
import { consumePlayerEffects, findPlayerEffects, hasPlayerEffect } from '../rules-state/player-effects.mjs'
import { getBlockingPendingInteractionError, hasPendingInteraction } from '../rules-state/pending-interaction.mjs'
import { needsLandEquilibriumSacrifice } from '../engine/domains/mana-rules.mjs'
import { getSeatSideboardCards, removeSeatSideboardCard } from '../engine/sideboard.mjs'
import { matchesObject } from '../engine/filters.mjs'
import { normalizeCreatureType } from './mana-restrictions.mjs'
import { applyShelteredValleyEntryReplacement, markSeatLostLifeThisTurn, sacrificePermanentForRules, startSeatEngines } from '../rules-state.mjs'
import { adjustPermanentCounter, getCounterAmount, getCounterProperty } from '../rules-state/rules-counters.mjs'
import { getAdditionalPlusOneCounters } from '../rules-state/counter-replacements.mjs'
import { cardHasRule, hasBolasCitadelLibraryPermission, hasCrystalSkullHistoricPermission, hasLunarWhaleTopOfLibraryPermission, isHistoricCard, getCardSpell, isOriginallyPrintedInArabianNights, doesOrbOfDreamsApply, entersTappedByStatic, getPlayerStatics } from '../card-rules.mjs'
import { entersTappedByPlayerEffect, entersUntappedByStatic } from '../engine/enter-tapped.mjs'
import { placePrintedEntryCounters } from '../engine/entry-counters.mjs'
import { exilePlayStatic, useExilePlayStatic } from '../engine/exile-play-statics.mjs'
import { isGraveyardCastPermissionActive } from '../engine/domains/multiface-and-rooms.mjs'
import { getActiveCardFace, getCardTypes, isLand, isBasicLand, hasSubtype, controlledLands, getLandManaOptionsForGame } from './mana-payment.mjs'

function getLandCopiableCharacteristics(card) {
  const face = getActiveCardFace(card)
  return face && face !== card
    ? { ...card, ...face, name: face.name ?? card.name }
    : card
}


function hasControlledType(seat, type) {
  return (seat.battlefieldCards ?? []).some((card) => {
    const [types] = getCardTypes(card)
    return !card.isFlipped && new RegExp(`\\b${type}\\b`, 'i').test(types ?? '')
  })
}

function evaluateLandEntryCondition(seats, actorSeatId, condition, turnState) {
  const controller = seats.find((seat) => seat.id === actorSeatId)
  if (!controller || !condition || typeof condition !== 'object') return false
  const lands = controlledLands(controller)
  if (condition.type === 'controlBasicLand') {
    return lands.some(isBasicLand)
  }
  if (condition.type === 'controlLegendaryCreature') {
    return (controller.battlefieldCards ?? []).some((card) => {
      const typeLine = deriveCardCharacteristics(
        card,
        turnState.continuousEffects ?? [],
        seats,
        turnState,
      ).typeLine
      return /\bLegendary\b/i.test(typeLine.split(/\s+[—-]\s+/, 1)[0])
        && /\bCreature\b/i.test(typeLine.split(/\s+[—-]\s+/, 1)[0])
    })
  }
  if (condition.type === 'controlLegendaryGreenCreature') {
    return (controller.battlefieldCards ?? []).some((card) => {
      const characteristics = deriveCardCharacteristics(
        card,
        turnState.continuousEffects ?? [],
        seats,
        turnState,
      )
      const [types] = characteristics.typeLine.split(/\s+[—-]\s+/, 1)
      return /\bLegendary\b/i.test(types)
        && /\bCreature\b/i.test(types)
        && characteristics.colors.includes('G')
    })
  }
  if (condition.type === 'controlLandCount') {
    const count = lands.filter((card) => !condition.basicOnly || isBasicLand(card)).length
    return condition.comparison === 'atMost'
      ? count <= condition.count
      : count >= condition.count
  }
  if (condition.type === 'controlLandSubtypeCount') {
    return lands.filter((card) =>
      hasSubtype(card, condition.subtype, seats, turnState)).length >= condition.count
  }
  if (condition.type === 'gameTurnAtMost') {
    return Number.isSafeInteger(turnState.turnNumber)
      && turnState.turnNumber <= condition.turn
  }
  if (condition.type === 'controlType') {
    return condition.types.some((type) =>
      type === 'Mount'
        ? (controller.battlefieldCards ?? []).some((card) =>
          !card.isFlipped && hasSubtype(card, type, seats, turnState))
        : hasControlledType(controller, type))
  }
  if (condition.type === 'controlSubtype') {
    return condition.subtypes.some((subtype) =>
      (controller.battlefieldCards ?? []).some((card) =>
        !card.isFlipped && hasSubtype(card, subtype, seats, turnState)))
  }
  if (condition.type === 'anyPlayerLifeAtMost') {
    return seats.some((seat) => seat.resumeToken && !seat.isEliminated
      && Number.isSafeInteger(seat.lifeTotal) && seat.lifeTotal <= condition.life)
  }
  const opponents = seats.filter((seat) =>
    seat.id !== actorSeatId && seat.resumeToken && !seat.isEliminated)
  if (condition.type === 'opponentCountAtLeast') return opponents.length >= condition.count
  if (condition.type === 'opponentsLandCountAtLeast') {
    return opponents.reduce((count, seat) => count + controlledLands(seat).length, 0) >= condition.count
  }
  return false
}

export function getLandEntryTapped(
  seats,
  actorSeatId,
  card,
  payLifeForUntapped,
  revealCardId,
  beholdControlledSubtype,
  copyLandCardId,
  enterTappedForRadCounters,
  turnState,
) {
  const definition = getLandRulesDefinition(card)
    ?? (getBasicLandManaColor(card) ? { entry: { kind: 'untapped' } } : null)
  if (!definition || !isLand(card)) return null
  const controller = seats.find((seat) => seat.id === actorSeatId)
  if (hasSubtype(card, 'Gate', seats, turnState)
    && controller?.battlefieldCards?.some((permanent) =>
      landHasRule(getLandRulesDefinition(permanent), 'gatesEnterUntapped'))) {
    return false
  }
  if (turnState && entersUntappedByStatic(seats, turnState, card, new Set([card.id]), actorSeatId)) {
    return false
  }
  const entry = definition.entry
  if (entry?.kind === 'untapped') return false
  if (entry?.kind === 'tapped') return true
  if (entry?.kind === 'mayEnterTappedForRadCounters') {
    return enterTappedForRadCounters === true
      ? true
      : enterTappedForRadCounters === false ? false : null
  }
  if (entry?.kind === 'tappedUnless') {
    return !evaluateLandEntryCondition(seats, actorSeatId, entry.condition, turnState)
  }
  if (entry?.kind === 'payLifeOrTapped') {
    return payLifeForUntapped === true ? false
      : payLifeForUntapped === false ? true
        : null
  }
  if (entry?.kind === 'revealOrTapped') {
    const seat = seats.find((item) => item.id === actorSeatId)
    const controlsSubtype = entry.controlSubtype
      && (seat?.battlefieldCards ?? []).some((permanent) =>
        !permanent.isFlipped && hasSubtype(permanent, entry.controlSubtype, seats, turnState))
    if (entry.optionalBehold === true) {
      const eligibleCards = (seat?.handCards ?? []).filter((handCard) =>
        handCard.id !== card.id && entry.subtypes.some((subtype) =>
          hasSubtype(handCard, subtype, seats, turnState)))
      if (beholdControlledSubtype === true) return controlsSubtype ? false : null
      if (revealCardId === null) return true
      if (typeof revealCardId === 'string') {
        return eligibleCards.some((handCard) => handCard.id === revealCardId) ? false : null
      }
      return eligibleCards.length === 0 ? true : null
    }
    if (controlsSubtype) {
      return false
    }
    const eligibleCards = (seat?.handCards ?? []).filter((handCard) =>
      handCard.id !== card.id && entry.subtypes.some((subtype) =>
        hasSubtype(handCard, subtype, seats, turnState)))
    if (revealCardId === null) return true
    if (typeof revealCardId === 'string') {
      return eligibleCards.some((handCard) => handCard.id === revealCardId) ? false : null
    }
    return eligibleCards.length === 0 ? true : null
  }
  if (entry?.kind === 'copyLandFromGraveyard') {
    const candidates = seats.flatMap((item) => item.graveyardCards ?? [])
      .filter((graveyardCard) => graveyardCard.id !== card.id && isLand(graveyardCard))
    if (copyLandCardId === null) return false
    if (typeof copyLandCardId === 'string') {
      return candidates.some((graveyardCard) => graveyardCard.id === copyLandCardId) ? true : null
    }
    return candidates.length === 0 ? false : null
  }
  if (entry?.kind === 'copyLandFromBattlefield') {
    const candidates = seats.flatMap((item) => item.battlefieldCards ?? [])
      .filter((permanent) => permanent.id !== card.id && isLand(permanent))
    if (copyLandCardId === null) return false
    if (typeof copyLandCardId === 'string') {
      return candidates.some((permanent) => permanent.id === copyLandCardId) ? true : null
    }
    return candidates.length === 0 ? false : null
  }
  return null
}

export function applyLandCopyCharacteristics(enteredCard, copyLandCard, isGraveyardCopy) {
  const copyableLand = getLandCopiableCharacteristics(copyLandCard)
  const originalCharacteristics = {}
  const copiedFields = [
    'name',
    'type_line',
    'mana_cost',
    'oracle_text',
    'produced_mana',
    'keywords',
    'keywordValues',
    'keywordCosts',
    'power',
    'toughness',
    'colors',
    'tokens',
    'cmc',
    'landRulesDefinition',
    'landRulesDefinitions',
  ]
  for (const field of copiedFields) {
    if (enteredCard[field] !== undefined) {
      originalCharacteristics[field] = structuredClone(enteredCard[field])
    }
    if (copyableLand[field] === undefined) delete enteredCard[field]
    else enteredCard[field] = structuredClone(copyableLand[field])
  }
  if (isGraveyardCopy) {
    enteredCard.echoingDeepsOriginalCharacteristics = originalCharacteristics
    const [typeLine, subtypeLine = ''] = (enteredCard.type_line ?? '').split('—', 2)
    const subtypes = subtypeLine.trim().split(/\s+/).filter(Boolean)
    if (!subtypes.some((subtype) => subtype.toLocaleLowerCase('en') === 'cave')) {
      subtypes.push('Cave')
    }
    enteredCard.type_line = `${typeLine.trim()} — ${subtypes.join(' ')}`
  } else {
    enteredCard.vesuvaOriginalCharacteristics = originalCharacteristics
  }
  const copyDefinition = getLandRulesDefinition(copyLandCard)
  if (copyDefinition) enteredCard.landRulesDefinition = structuredClone(copyDefinition)
  else delete enteredCard.landRulesDefinition
  delete enteredCard.landRulesDefinitions
}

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
  // "You may play an additional land on each of your turns" (PS1) / "any number of lands" (P6.1D).
  const playerStatics = getPlayerStatics(seats, turnState, actorSeatId)
  if (playerStatics.unlimitedLandPlays === true) return false
  const additionalPlays = grantedPlays + staticPlays + playerStatics.additionalLandPlays
  return landPlaysThisTurn >= 1 + additionalPlays
}

// GE1: the zone a land is played from, by playBasicLand's sourceZone.
const LAND_PLAY_ORIGINS = { graveyard: 'graveyard', landImpulse: 'exile', ubaMask: 'exile', libraryTop: 'library',
  tabletDiscovery: 'graveyard' }


export function playBasicLand(seats, turnState, actorSeatId, cardId, position = {}) {
  const paymentBlockError = getBlockingPendingInteractionError(turnState, null, 'playing a land', {
    onlyKinds: ['wardPayment', 'rhysticCavePayment'],
  })
  if (paymentBlockError) return { ok: false, error: paymentBlockError }
  if (!turnState.rulesEnabled || turnState.gameOver) {
    return { ok: false, error: 'Land plays are unavailable while the rules engine is disabled.' }
  }
  const sourceZone = position?.sourceZone ?? 'hand'
  if (!['hand', 'graveyard', 'landImpulse', 'ubaMask', 'tabletDiscovery', 'libraryTop', 'sideboard'].includes(sourceZone)) {
    return { ok: false, error: 'That land cannot be played from the selected zone.' }
  }
  const beginWithLuckCounter = position?.beginWithLuckCounter === true
  if (sourceZone !== 'hand' && beginWithLuckCounter) {
    return { ok: false, error: 'A land played outside your hand cannot use an opening-hand action.' }
  }
  if (turnState.prioritySeatId !== actorSeatId && !beginWithLuckCounter) {
    return { ok: false, error: 'Only the player with priority can play a land.' }
  }
  if (turnState.activeSeatId !== actorSeatId
    || !['precombatMain', 'postcombatMain'].includes(turnState.step)
    || (turnState.stack ?? []).length > 0) {
    if (!beginWithLuckCounter) {
      return { ok: false, error: 'Lands can only be played during your main phase with priority and an empty stack.' }
    }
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
  if (!position || typeof position !== 'object' || Array.isArray(position)
    || (position.x !== undefined && !Number.isFinite(position.x))
    || (position.y !== undefined && !Number.isFinite(position.y))
    || (position.payLifeForUntapped !== undefined
      && typeof position.payLifeForUntapped !== 'boolean')
    || (position.enterTappedForRadCounters !== undefined
      && typeof position.enterTappedForRadCounters !== 'boolean')
    || (position.beginWithLuckCounter !== undefined
      && typeof position.beginWithLuckCounter !== 'boolean')
    || (position.exileCardId !== undefined
      && (typeof position.exileCardId !== 'string' || position.exileCardId.length > 64))
    || (position.revealCardId !== undefined
      && position.revealCardId !== null
      && (typeof position.revealCardId !== 'string' || position.revealCardId.length > 64))
    || (position.beholdControlledSubtype !== undefined
      && typeof position.beholdControlledSubtype !== 'boolean')
    || (position.copyLandCardId !== undefined
      && position.copyLandCardId !== null
      && (typeof position.copyLandCardId !== 'string' || position.copyLandCardId.length > 64))
    || (position.chosenManaColor !== undefined
      && !['white', 'blue', 'black', 'red', 'green'].includes(position.chosenManaColor))
    || (position.chosenBasicLandType !== undefined
      && !['Plains', 'Island', 'Swamp', 'Mountain', 'Forest'].includes(position.chosenBasicLandType))
    || (position.chosenCreatureType !== undefined
      && !normalizeCreatureType(position.chosenCreatureType))
    || (position.sourceZone !== undefined
      && !['hand', 'graveyard', 'landImpulse', 'ubaMask', 'tabletDiscovery', 'libraryTop', 'sideboard'].includes(position.sourceZone))
    || (position.faceIndex !== undefined
      && (!Number.isInteger(position.faceIndex) || position.faceIndex < 0 || position.faceIndex > 1))
    || (position.sacrificeLandCardIds !== undefined
      && (!Array.isArray(position.sacrificeLandCardIds)
        || position.sacrificeLandCardIds.length > 2
        || position.sacrificeLandCardIds.some((id) =>
          typeof id !== 'string' || id.length === 0 || id.length > 64)))) {
    return { ok: false, error: 'The land placement is invalid.' }
  }
  const graveyardLandSourceSeat = sourceZone === 'graveyard'
    ? (seat.graveyardCards?.some((item) => item.id === cardId)
      ? seat
      : seats.find((owner) => (owner.graveyardCards ?? []).some((item) => item.id === cardId)))
    : null
  const landImpulseSourceSeat = sourceZone === 'landImpulse'
    ? seats.find((owner) => (owner.exileCards ?? []).some((item) =>
      item.id === cardId
      && (item.landImpulsePermission?.controllerSeatId === actorSeatId
        || exilePlayStatic(seats, turnState, item, actorSeatId, true) !== null)))
    : null
  const opponentLibraryTopLandOwner = sourceZone === 'libraryTop'
    && !(seat.mainDeck?.at(-1)?.id === cardId)
    ? seats.find((opp) => opp.id !== actorSeatId && !opp.isEliminated
      && opp.mainDeck?.at(-1)?.id === cardId
      && findPlayerEffects(turnState, 'playOpponentLibraryTop', actorSeatId).some((e) => e.targetSeatId === opp.id)) ?? null
    : null
  // P6.5D (Sen Triplets): may play lands from target opponent's hand this turn.
  const senTripletsHandLandOwner = sourceZone === 'hand'
    && !seat.handCards.some((c) => c.id === cardId)
    ? seats.find((opp) => opp.id !== actorSeatId && !opp.isEliminated
      && canPlayFromSenTripletsHand(actorSeatId, opp.id, turnState)
      && (opp.handCards ?? []).some((c) => c.id === cardId)) ?? null
    : null
  const sourceCards = sourceZone === 'graveyard'
    ? (graveyardLandSourceSeat?.graveyardCards ?? [])
    : sourceZone === 'tabletDiscovery'
      ? seat.graveyardCards
    : sourceZone === 'landImpulse'
      ? (landImpulseSourceSeat?.exileCards ?? seat.exileCards)
      : sourceZone === 'ubaMask'
        ? seat.exileCards
      : sourceZone === 'libraryTop'
        ? (opponentLibraryTopLandOwner ? opponentLibraryTopLandOwner.mainDeck : seat.mainDeck)
      : sourceZone === 'sideboard'
        ? getSeatSideboardCards(seat)
      : (senTripletsHandLandOwner ? senTripletsHandLandOwner.handCards : seat.handCards)
  const sourceIndex = sourceCards.findIndex((card) => card.id === cardId)
  if (sourceIndex < 0 || sourceZone === 'libraryTop' && sourceIndex !== sourceCards.length - 1) {
    return {
      ok: false,
      error: sourceZone === 'graveyard'
        ? 'That land is not in your graveyard.'
        : sourceZone === 'landImpulse'
          ? 'That land is not in your exile.'
          : sourceZone === 'tabletDiscovery'
            ? 'That land is not in your graveyard.'
            : sourceZone === 'sideboard'
              ? 'That land is not in your sideboard.'
              : 'That land is not in your hand.',
    }
  }
  const sideboardPlayerEffect = sourceZone === 'sideboard' && hasPlayerEffect(turnState, 'playFromOutsideGame', actorSeatId)
  const staticSideboardLandGrant = sourceZone === 'sideboard' && !sideboardPlayerEffect
    ? sideboardPlayStatic(seats, turnState, sourceCards[sourceIndex], actorSeatId, true) : null
  if (sourceZone === 'sideboard' && !sideboardPlayerEffect && !staticSideboardLandGrant) {
    return { ok: false, error: 'You do not have permission to play a card from outside the game this turn.' }
  }
  const sourceCard = sourceCards[sourceIndex]
  if (findPlayerEffects(turnState, 'cantPlayLands', actorSeatId).some((effect) => effect.spells
    && matchesObject({ seats, turnState, bindings: {}, subject: null,
      stackObject: { controllerSeatId: effect.controllerSeatId ?? actorSeatId, sourceCardId: effect.sourceCardId } },
      sourceCard, seat, effect.spells))) {
    return { ok: false, error: `You can't play ${sourceCard.name}.` }
  }
  if (isOriginallyPrintedInArabianNights(sourceCard)
    && seats.some((owner) => (owner.battlefieldCards ?? []).some((permanent) =>
      cardHasRule(permanent, 'prohibitsArabianNightsSpellsAndLandPlays') === true))) {
    return { ok: false, error: 'City in a Bottle prevents playing lands originally printed in Arabian Nights.' }
  }
  if (isCorneredMarketProhibited(seats, turnState, sourceCard, true, cardHasRule)) {
    return { ok: false, error: `Cornered Market prevents playing nonbasic land ${sourceCard.name} because a nontoken permanent with that name is on the battlefield.` }
  }
  // P6.5D (Null Chamber): lands with the chosen names can't be played.
  const nullChamberLandErr = getNullChamberBlockError(sourceCard.name, seats, turnState, cardHasRule, hasLostAllAbilities)
  if (nullChamberLandErr) return { ok: false, error: nullChamberLandErr }
  if (sourceZone === 'ubaMask'
    && (sourceCard.ubaMaskPermissionTurnNumber !== turnState.turnNumber
      || turnState.activeSeatId !== actorSeatId)) {
    return { ok: false, error: 'That card is not available to play from exile this turn.' }
  }
  if (isTransformingDoubleFacedCard(sourceCard) && sourceCard.isTransformed === true) {
    return { ok: false, error: 'A transforming card in a nonbattlefield zone uses its front face.' }
  }
  if (position.faceIndex !== undefined) {
    const selectedFace = sourceCard.card_faces?.[position.faceIndex]
    if (!selectedFace || !/\bLand\b/i.test(selectedFace.type_line ?? '')) {
      return { ok: false, error: 'Choose a land face.' }
    }
    if (position.faceIndex === 1 && isTransformingDoubleFacedCard(sourceCard)) {
      return { ok: false, error: 'A transforming card cannot be played using its back land face.' }
    }
  }
  const card = position.faceIndex === undefined
    ? sourceCard
    : { ...sourceCard, isTransformed: position.faceIndex === 1 }
  const unconditionalLibraryTop = sourceZone === 'libraryTop'
    && (hasCrystalSkullHistoricPermission(seat) && isHistoricCard(card)
      || hasBolasCitadelLibraryPermission(seat, turnState)
      || seat.temporalAperturePermission?.turnNumber === turnState.turnNumber
        && seat.temporalAperturePermission?.cardId === card.id
      || hasLunarWhaleTopOfLibraryPermission(seat, turnState))
  // RV47: a once-per-turn permission isn't used up when another one applies.
  const topOfLibraryLandGrant = sourceZone === 'libraryTop'
    ? libraryTopGrant({ unconditional: unconditionalLibraryTop,
      grants: matchingTopOfLibraryPlayPermissions(seats, turnState, actorSeatId, card) })
    : null
  if (sourceZone === 'libraryTop'
    && !opponentLibraryTopLandOwner
    && !unconditionalLibraryTop
    // "You may play lands from the top of your library" (SZ3 / B1).
    && !topOfLibraryLandGrant) {
    return { ok: false, error: 'Only historic lands may be played from the library top with Crystal Skull.' }
  }
  const manaOptions = getLandManaOptionsForGame(card, seats)
  const landDefinition = normalizeLand(getLandRulesDefinition(card))
  const isOwnGraveyardLand = graveyardLandSourceSeat?.id === actorSeatId
  const graveyardLandPermissions = sourceZone === 'graveyard' && isOwnGraveyardLand
    ? seat.battlefieldCards.filter((permanent) => cardHasRule(permanent, 'mayPlayLandsFromGraveyard'))
    : []
  // P6.5E (Experimental Frenzy): You can't play lands from your hand.
  if (sourceZone === 'hand' && hasCantPlayLandsOrCastFromHand(seats, turnState, actorSeatId, { cardHasRule, hasLostAllAbilities })) {
    return { ok: false, error: "Experimental Frenzy prevents playing lands from your hand." }
  }
  // "You may play lands from your graveyard" from a player static (SZ2).
  const staticGraveyardLandPermission = sourceZone === 'graveyard' && isOwnGraveyardLand
    && (getPlayerStatics(seats, turnState, actorSeatId).playLandsFromGraveyard
      || (/\bForest\b/i.test(card.type_line ?? '')
        && hasPlayForestsFromGraveyard(seats, turnState, actorSeatId, { cardHasRule, hasLostAllAbilities })))
  // B1: filtered / once-per-turn / any-graveyard land-play static (Serra Paragon, Coram).
  const cardGraveyardLandPermission = sourceZone === 'graveyard'
    && card.graveyardCastPermission?.allowLandPlay === true
    && isGraveyardCastPermissionActive(card.graveyardCastPermission, actorSeatId, turnState)
  const cardGraveyardLandEntersTapped = cardGraveyardLandPermission && card.graveyardCastPermission?.entersTapped === true
  const staticGraveyardLandGrant = sourceZone === 'graveyard' && !staticGraveyardLandPermission && !cardGraveyardLandPermission && graveyardLandPermissions.length === 0
    ? graveyardLandPlayStatic(seats, turnState, card, actorSeatId)
    : null
  if (sourceZone === 'graveyard' && isOwnGraveyardLand && isBlockedFromOwnGraveyardByShamansTrance(turnState, actorSeatId)) {
    return { ok: false, error: "You can't play lands from your graveyard this turn." }
  }
  const hasGraveyardLandPermission = graveyardLandPermissions.length > 0 || staticGraveyardLandPermission || cardGraveyardLandPermission || Boolean(staticGraveyardLandGrant)
  const canUseGraveyardLandPermission = staticGraveyardLandPermission || cardGraveyardLandPermission || Boolean(staticGraveyardLandGrant) || graveyardLandPermissions.some((permanent) =>
    !cardHasRule(permanent, 'requiresUntappedForGraveyardLandPlay')
    || (permanent.rotation ?? 0) === 0)
  const mayhemLandPermission = isOwnGraveyardLand && landHasRule(landDefinition, 'mayhemLandPlay')
    && turnState.discardedCardIdsThisTurn?.includes(card.id)
  if (sourceZone === 'graveyard'
    && isTomikGraveyardLandPlayProhibited(seats, turnState, actorSeatId, cardHasRule, hasLostAllAbilities)) {
    return { ok: false, error: 'An opponent controls a permanent preventing you from playing land cards from graveyards.' }
  }
  if (sourceZone === 'graveyard'
    && !hasGraveyardLandPermission && !mayhemLandPermission) {
    return { ok: false, error: 'That land can be played from your graveyard only with Mayhem after being discarded this turn.' }
  }
  if (sourceZone === 'graveyard' && hasGraveyardLandPermission
    && !canUseGraveyardLandPermission && !mayhemLandPermission) {
    return { ok: false, error: 'Conduit of Worlds must be untapped to play a land from your graveyard.' }
  }
  const wardBlocksLand = seats.some((owner) => (owner.battlefieldCards ?? []).some((permanent) => {
    if (cardHasRule(permanent, 'restrictsOpponentSpellsAndLandPlaysByPermanentCounts') !== true
      || owner.id === actorSeatId) return false
    const actorLands = seat.battlefieldCards.filter((item) => /^Land\b/i.test(item.type_line ?? '')).length
    const controllerLands = owner.battlefieldCards.filter((item) => /^Land\b/i.test(item.type_line ?? '')).length
    return actorLands > controllerLands
  }))
  if (wardBlocksLand) return { ok: false, error: 'Ward of Bones prevents playing that land.' }
  if (sourceZone === 'tabletDiscovery'
    && (card.tabletPlayPermission?.controllerSeatId !== actorSeatId
      || card.tabletPlayPermission?.grantedAtTurnNumber !== turnState.turnNumber)) {
    return { ok: false, error: 'That land is not available to play with Tablet of Discovery.' }
  }
  const landImpulsePlayCountKey = sourceZone === 'landImpulse' && card.landImpulsePermission
    ? (typeof card.landImpulsePermission.castGroup === 'string'
      ? `${actorSeatId}:group:${card.landImpulsePermission.castGroup}`
      : typeof card.landImpulsePermission.sourceCardId === 'string'
        ? `${actorSeatId}:${card.landImpulsePermission.sourceCardId}` : null)
    : null
  const landImpulsePlayCount = landImpulsePlayCountKey
    ? (turnState.landImpulseCastCounts ?? {})[landImpulsePlayCountKey] ?? 0
    : 0
  const staticExileLandGrant = sourceZone === 'landImpulse' && !card.landImpulsePermission
    ? exilePlayStatic(seats, turnState, card, actorSeatId, true)
    : null
  const landImpulseEntersTapped = sourceZone === 'landImpulse' && card.landImpulsePermission?.landEntersTapped === true
  if (sourceZone === 'landImpulse' && !staticExileLandGrant) {
    const permission = card.landImpulsePermission
    const validUnboundedPermission = permission?.kind === 'play'
      && permission.duration === 'game'
      && (permission.anyColorMana === true || permission.anyTypeMana === true || permission.allowNormalMana === true || permission.free === true)
      && permission.controllerSeatId === actorSeatId
    const conditionFailed = permission?.condition !== undefined
      && !evaluateSourceCondition(permission.condition, seats, turnState, permission.controllerSeatId, permission.sourceCardId)
    if (!permission
      || permission.controllerSeatId !== actorSeatId
      || permission.kind !== 'play'
      || conditionFailed
      || permission.maxCasts !== undefined
        && (!Number.isSafeInteger(permission.maxCasts) || permission.maxCasts < 1
          || landImpulsePlayCount >= permission.maxCasts)
      || (!['endOfCurrentTurn', 'endOfNextTurn', 'duringYourNextTurn', 'untilYourNextEndStep', 'untilEndOfCombatOnYourNextTurn', 'whileYouControlSource', 'whileSourceOnBattlefield'].includes(permission.duration)
        && !validUnboundedPermission)
      // B1: "During your next turn, you may play that card" (Galvanic Relay).
      || permission.duration === 'duringYourNextTurn'
        && (turnState.activeSeatId !== permission.controllerSeatId || turnState.turnNumber <= permission.grantedAtTurnNumber)
      // MP2: "for as long as you control <source>".
      || permission.duration === 'whileYouControlSource'
        && effectSourceEntry(seats, permission)?.seat.id !== permission.controllerSeatId
      // A5B: "for as long as <source> remains on the battlefield".
      || permission.duration === 'whileSourceOnBattlefield'
        && !effectSourceEntry(seats, permission)
      // "This turn" ends with the turn it was granted in, as when casting
      // (the end-of-turn cleanup removes it only at its controller's turn).
      || permission.duration === 'endOfCurrentTurn' && turnState.turnNumber > permission.grantedAtTurnNumber) {
      return { ok: false, error: 'That land is not available to play with the land permission.' }
    }
  }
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
    const enteredCard = {
      ...playedCard,
      luckCounters: 1,
      isFlipped: false,
      rotation: 0,
      x: Math.max(0, Math.min(100, position.x ?? 50)),
      y: Math.max(0, Math.min(100, position.y ?? 50)),
    }
    if (landDefinition?.onEntry.chooseColor === true) {
      enteredCard.chosenManaColor = position.chosenManaColor
    }
    if (landDefinition?.onEntry.chooseCreatureType === true) {
      enteredCard.chosenCreatureType = chosenCreatureType
    }
    if (landDefinition?.onEntry.chooseBasicLandType === true) {
      enteredCard.chosenBasicLandType = position.chosenBasicLandType
      const [types, subtypeLine = ''] = enteredCard.type_line.split(/\s+[—-]\s+/, 2)
      enteredCard.type_line = `${types} — ${[...new Set([
        ...subtypeLine.split(/\s+/).filter(Boolean),
        position.chosenBasicLandType,
      ])].join(' ')}`
    }
    if (/\bSaga\b/i.test(enteredCard.type_line ?? '')) enteredCard.loreCounters = 1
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
      enteredWithLuckCounter: true,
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
  const hasSupportedRule = Boolean(landDefinition
    || getBasicLandManaColor(card))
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

  const replacementSacrifices = []
  let replacementSendsLandToGraveyard = false
  const landEqTriggered = needsLandEquilibriumSacrifice(seats, turnState, actorSeatId, card, deriveCardCharacteristics)
  const shelteredValleyReplacement =
    applyShelteredValleyEntryReplacement(seats, turnState, actorSeatId, card)
  if (!shelteredValleyReplacement.ok) return shelteredValleyReplacement
  replacementSacrifices.push(...shelteredValleyReplacement.sacrifices)
  if (landDefinition?.onEntry.sacrificeTwoUntappedLands === true) {
    const eligibleLands = seat.battlefieldCards.filter((permanent) =>
      permanent.id !== card.id && !permanent.isFlipped && (permanent.rotation ?? 0) === 0
      && isLand(permanent))
    const selectedIds = position.sacrificeLandCardIds
    if (selectedIds === undefined) {
      if (eligibleLands.length >= 2) {
        return { ok: false, error: `Choose two untapped lands to sacrifice for ${card.name}.` }
      }
      replacementSendsLandToGraveyard = true
    } else if (selectedIds.length === 0) {
      replacementSendsLandToGraveyard = true
    } else if (selectedIds.length !== 2
      || new Set(selectedIds).size !== 2
      || selectedIds.some((id) => !eligibleLands.some((permanent) => permanent.id === id))) {
      return { ok: false, error: 'Lotus Vale requires exactly two untapped lands you control.' }
    } else {
      for (const sacrificeId of selectedIds) {
        const sacrifice = sacrificePermanentForRules(seats, turnState, sacrificeId)
        if (!sacrifice) {
          return { ok: false, error: 'A selected land could not be sacrificed for Lotus Vale.' }
        }
        replacementSacrifices.push(sacrifice)
      }
    }
  }
  if (landDefinition?.onEntry.sacrificeSwamp === true) {
    const eligibleSwamps = seat.battlefieldCards.filter((permanent) =>
      permanent.id !== card.id && !permanent.isFlipped
      && hasSubtype(permanent, 'Swamp', seats, turnState))
    const selectedIds = position.sacrificeLandCardIds
    if (selectedIds === undefined) {
      if (eligibleSwamps.length > 0) {
        return { ok: false, error: 'Choose a Swamp to sacrifice for Lake of the Dead.' }
      }
      replacementSendsLandToGraveyard = true
    } else if (selectedIds.length === 0) {
      replacementSendsLandToGraveyard = true
    } else if (selectedIds.length !== 1
      || !eligibleSwamps.some((permanent) => permanent.id === selectedIds[0])) {
      return { ok: false, error: 'Lake of the Dead requires you to sacrifice a Swamp you control.' }
    } else {
      const sacrifice = sacrificePermanentForRules(seats, turnState, selectedIds[0])
      if (!sacrifice) {
        return { ok: false, error: 'The selected Swamp could not be sacrificed for Lake of the Dead.' }
      }
      replacementSacrifices.push(sacrifice)
    }
  }
  if (landDefinition?.onEntry.sacrificeForest === true) {
    const eligibleForests = seat.battlefieldCards.filter((permanent) =>
      permanent.id !== card.id && !permanent.isFlipped
      && hasSubtype(permanent, 'Forest', seats, turnState))
    const selectedIds = position.sacrificeLandCardIds
    if (selectedIds === undefined) {
      if (eligibleForests.length > 0) {
        return { ok: false, error: 'Choose a Forest to sacrifice for Heart of Yavimaya.' }
      }
      replacementSendsLandToGraveyard = true
    } else if (selectedIds.length === 0) {
      replacementSendsLandToGraveyard = true
    } else if (selectedIds.length !== 1
      || !eligibleForests.some((permanent) => permanent.id === selectedIds[0])) {
      return { ok: false, error: 'Heart of Yavimaya requires you to sacrifice a Forest you control.' }
    } else {
      const sacrifice = sacrificePermanentForRules(seats, turnState, selectedIds[0])
      if (!sacrifice) {
        return { ok: false, error: 'The selected Forest could not be sacrificed for Heart of Yavimaya.' }
      }
      replacementSacrifices.push(sacrifice)
    }
  }
  if (landDefinition?.onEntry.sacrificePlains === true) {
    const eligiblePlains = seat.battlefieldCards.filter((permanent) =>
      permanent.id !== card.id && !permanent.isFlipped
      && hasSubtype(permanent, 'Plains', seats, turnState))
    const selectedIds = position.sacrificeLandCardIds
    if (selectedIds === undefined) {
      if (eligiblePlains.length > 0) {
        return { ok: false, error: `Choose a Plains to sacrifice for ${card.name}.` }
      }
      replacementSendsLandToGraveyard = true
    } else if (selectedIds.length === 0) {
      replacementSendsLandToGraveyard = true
    } else if (selectedIds.length !== 1
      || !eligiblePlains.some((permanent) => permanent.id === selectedIds[0])) {
      return { ok: false, error: `${card.name} requires you to sacrifice a Plains you control.` }
    } else {
      const sacrifice = sacrificePermanentForRules(seats, turnState, selectedIds[0])
      if (!sacrifice) {
        return { ok: false, error: `The selected Plains could not be sacrificed for ${card.name}.` }
      }
      replacementSacrifices.push(sacrifice)
    }
  }
  if (landDefinition?.onEntry.sacrificeUntappedIsland === true) {
    const eligibleIslands = seat.battlefieldCards.filter((permanent) =>
      permanent.id !== card.id && !permanent.isFlipped
      && (permanent.rotation ?? 0) === 0
      && hasSubtype(permanent, 'Island', seats, turnState))
    const selectedIds = position.sacrificeLandCardIds
    if (selectedIds === undefined) {
      if (eligibleIslands.length > 0) {
        return { ok: false, error: 'Choose an untapped Island to sacrifice for Soldevi Excavations.' }
      }
      replacementSendsLandToGraveyard = true
    } else if (selectedIds.length === 0) {
      replacementSendsLandToGraveyard = true
    } else if (selectedIds.length !== 1
      || !eligibleIslands.some((permanent) => permanent.id === selectedIds[0])) {
      return { ok: false, error: 'Soldevi Excavations requires you to sacrifice an untapped Island you control.' }
    } else {
      const sacrifice = sacrificePermanentForRules(seats, turnState, selectedIds[0])
      if (!sacrifice) {
        return { ok: false, error: 'The selected Island could not be sacrificed for Soldevi Excavations.' }
      }
      replacementSacrifices.push(sacrifice)
    }
  }
  if (landDefinition?.onEntry.sacrificeUntappedMountain === true) {
    const eligibleMountains = seat.battlefieldCards.filter((permanent) =>
      permanent.id !== card.id && !permanent.isFlipped
      && (permanent.rotation ?? 0) === 0
      && hasSubtype(permanent, 'Mountain', seats, turnState))
    const selectedIds = position.sacrificeLandCardIds
    if (selectedIds === undefined) {
      if (eligibleMountains.length > 0) {
        return { ok: false, error: 'Choose an untapped Mountain to sacrifice for Balduvian Trading Post.' }
      }
      replacementSendsLandToGraveyard = true
    } else if (selectedIds.length === 0) {
      replacementSendsLandToGraveyard = true
    } else if (selectedIds.length !== 1
      || !eligibleMountains.some((permanent) => permanent.id === selectedIds[0])) {
      return { ok: false, error: 'Balduvian Trading Post requires an untapped Mountain you control.' }
    } else {
      const sacrifice = sacrificePermanentForRules(seats, turnState, selectedIds[0])
      if (!sacrifice) {
        return { ok: false, error: 'The selected Mountain could not be sacrificed for Balduvian Trading Post.' }
      }
      replacementSacrifices.push(sacrifice)
    }
  }

  const removedCard = sourceZone === 'sideboard'
    ? removeSeatSideboardCard(seat, cardId)
    : sourceCards.splice(sourceIndex, 1)[0]
  if (!removedCard) return { ok: false, error: 'That land is no longer available to play.' }
  const playedCard = position.faceIndex === undefined
    ? removedCard
    : { ...removedCard, isTransformed: position.faceIndex === 1 }
  if (sourceZone === 'sideboard') {
    if (sideboardPlayerEffect) consumePlayerEffects(turnState, 'playFromOutsideGame', actorSeatId, 1)
    else if (staticSideboardLandGrant) useGraveyardCastStatic(turnState, staticSideboardLandGrant)
  } else if (sourceZone === 'graveyard') {
    const gyOwner = graveyardLandSourceSeat ?? seat
    gyOwner.graveyardCount = gyOwner.graveyardCards.length
    if (staticGraveyardLandGrant) {
      useGraveyardLandPlayStatic(turnState, staticGraveyardLandGrant)
      const grantSource = staticGraveyardLandGrant.sourceCardId
        ? findBattlefieldCard(seats, staticGraveyardLandGrant.sourceCardId)?.card : null
      if (grantSource && cardHasRule(grantSource, 'eighthDoctorGraveyardPlay', seats, turnState) === true) {
        card.leaveBattlefieldExileAsAbility = true
      }
    }
  }
  else if (sourceZone === 'tabletDiscovery') {
    seat.graveyardCount = seat.graveyardCards.length
  }
  else if (sourceZone === 'landImpulse') {
    const exOwner = landImpulseSourceSeat ?? seat
    exOwner.exileCount = exOwner.exileCards.length
    delete card.isHideawayFaceDown
    if (landImpulsePlayCountKey) {
      turnState.landImpulseCastCounts ??= {}
      turnState.landImpulseCastCounts[landImpulsePlayCountKey] = landImpulsePlayCount + 1
    }
    // B14A: "play one of those cards": the others of the group lose their permission.
    endOneAmongPlayGroup(seats, card.landImpulsePermission)
    if (staticExileLandGrant) {
      useExilePlayStatic(turnState, staticExileLandGrant)
      // P6.4E: Share the Spoils — when a player plays a land exiled with it, exile top card of their library linked to it.
      const spoSourceId = staticExileLandGrant.shareTheSpoilsSourceId
      if (typeof spoSourceId === 'string' && (seat.mainDeck ?? []).length > 0) {
        const spoLive = findBattlefieldCard(seats, spoSourceId)
        if (spoLive) {
          const topCard = seat.mainDeck.pop()
          seat.deckCount = seat.mainDeck.length
          linkExiledCard(topCard, { sourceCardId: spoLive.card.id, cardSnapshot: spoLive.card }, spoLive.card.id)
          seat.exileCards.push(topCard)
          seat.exileCount = seat.exileCards.length
        }
      }
    }
    if (Object.isExtensible(turnState)) {
      const prev = turnState.playedFromExileThisTurn
        && turnState.playedFromExileThisTurn.turnNumber === turnState.turnNumber
        ? (turnState.playedFromExileThisTurn.seatIds ?? []) : []
      turnState.playedFromExileThisTurn = { turnNumber: turnState.turnNumber, seatIds: prev.includes(actorSeatId) ? prev : [...prev, actorSeatId] }
    }
  }
  else if (sourceZone === 'ubaMask') {
    seat.exileCount = seat.exileCards.length
    if (Object.isExtensible(turnState)) {
      const prev = turnState.playedFromExileThisTurn
        && turnState.playedFromExileThisTurn.turnNumber === turnState.turnNumber
        ? (turnState.playedFromExileThisTurn.seatIds ?? []) : []
      turnState.playedFromExileThisTurn = { turnNumber: turnState.turnNumber, seatIds: prev.includes(actorSeatId) ? prev : [...prev, actorSeatId] }
    }
  }
  else if (sourceZone === 'libraryTop') {
    seat.deckCount = seat.mainDeck.length
    if (opponentLibraryTopLandOwner) opponentLibraryTopLandOwner.deckCount = opponentLibraryTopLandOwner.mainDeck.length
    if (seat.temporalAperturePermission?.cardId === card.id) delete seat.temporalAperturePermission
    if (topOfLibraryLandGrant) useTopOfLibraryPlayPermission(turnState, topOfLibraryLandGrant)
  }
  else if (senTripletsHandLandOwner) senTripletsHandLandOwner.handCount = senTripletsHandLandOwner.handCards.length
  else seat.handCount = seat.handCards.length
  if (sourceZone === 'landImpulse') {
    delete playedCard.landImpulsePermission
    delete playedCard.faceDown
  }
  if (sourceZone === 'ubaMask') {
    delete playedCard.ubaMaskPermissionTurnNumber
    delete playedCard.faceUp
  }
  if (sourceZone === 'tabletDiscovery') delete playedCard.tabletPlayPermission
  if (replacementSendsLandToGraveyard) {
    const ownerSeatId = Number.isSafeInteger(playedCard.ownerSeatId)
      ? playedCard.ownerSeatId
      : seat.id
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
  if (landDefinition?.entry?.kind === 'mayEnterTappedForRadCounters'
    && position.enterTappedForRadCounters === true) {
    seat.radCounters = (seat.radCounters ?? 0) + landDefinition.entry.amount
  }
  if (landDefinition?.onEntry.chooseColor === true) {
    enteredCard.chosenManaColor = position.chosenManaColor
  }
  if (landDefinition?.onEntry.chooseCreatureType === true) {
    enteredCard.chosenCreatureType = chosenCreatureType
  }
  if (landDefinition?.onEntry.chooseBasicLandType === true) {
    enteredCard.chosenBasicLandType = position.chosenBasicLandType
    const [types, subtypeLine = ''] = enteredCard.type_line.split(/\s+[—-]\s+/, 2)
    enteredCard.type_line = `${types} — ${[...new Set([
      ...subtypeLine.split(/\s+/).filter(Boolean),
      position.chosenBasicLandType,
    ])].join(' ')}`
  }
  placePrintedEntryCounters(seats, turnState, seat, enteredCard)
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
  const entryChargeCounters = getLandRulesDefinition(enteredCard)?.entry?.chargeCounters
  const entryDepletionCounters = getLandRulesDefinition(enteredCard)?.entry?.depletionCounters
  const entryMiningCounters = getLandRulesDefinition(enteredCard)?.entry?.miningCounters
  const entryShieldCounters = getLandRulesDefinition(enteredCard)?.entry?.shieldCounters
  const entryNamedCounters = getLandRulesDefinition(enteredCard)?.entry?.counters ?? {}
  const entryCounterEvents = []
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
  if (Number.isSafeInteger(entryChargeCounters)
    && entryChargeCounters > 0 && entryChargeCounters <= 999) {
    enteredCard.chargeCounters = entryChargeCounters
    entryCounterEvents.push({
      type: 'counter-added',
      cardId: enteredCard.id,
      seatId: actorSeatId,
      counterType: 'Charge',
      amount: entryChargeCounters,
    })
  }
  if (Number.isSafeInteger(entryDepletionCounters)
    && entryDepletionCounters > 0 && entryDepletionCounters <= 999) {
    enteredCard.depletionCounters = entryDepletionCounters
    entryCounterEvents.push({
      type: 'counter-added',
      cardId: enteredCard.id,
      seatId: actorSeatId,
      counterType: 'depletion',
      amount: entryDepletionCounters,
    })
  }
  if (Number.isSafeInteger(entryMiningCounters)
    && entryMiningCounters > 0 && entryMiningCounters <= 999) {
    enteredCard.miningCounters = entryMiningCounters
    entryCounterEvents.push({
      type: 'counter-added',
      cardId: enteredCard.id,
      seatId: actorSeatId,
      counterType: 'Mining',
      amount: entryMiningCounters,
    })
  }
  if (Number.isSafeInteger(entryShieldCounters)
    && entryShieldCounters > 0 && entryShieldCounters <= 999) {
    enteredCard.shieldCounters = entryShieldCounters
    entryCounterEvents.push({
      type: 'counter-added',
      cardId: enteredCard.id,
      seatId: actorSeatId,
      counterType: 'shield',
      amount: entryShieldCounters,
    })
  }
  for (const [counterType, amount] of Object.entries(entryNamedCounters)) {
    if (!getCounterProperty(counterType)
      || !Number.isSafeInteger(amount) || amount < 1 || amount > 999) continue
    adjustPermanentCounter(enteredCard, counterType, amount)
    entryCounterEvents.push({
      type: 'counter-added',
      cardId: enteredCard.id,
      seatId: actorSeatId,
      counterType,
      amount,
    })
  }
  if (modularCounters > 0) {
    enteredCard.plusOneCounters = Math.min(999,
      modularCounters + getAdditionalPlusOneCounters(seat, enteredCard, modularCounters, seats, turnState))
    enteredCard.showPlusOneCounters = true
    entryCounterEvents.push({
      type: 'counter-added',
      cardId: enteredCard.id,
      seatId: actorSeatId,
      counterType: '+1/+1',
      amount: enteredCard.plusOneCounters,
    })
  }
  seat.battlefieldCards.push(enteredCard)
  notePlayedLand(enteredCard)
  if (landEqTriggered) entryCounterEvents.push({ type: 'land-equilibrium-sacrifice', seatId: actorSeatId })
  // "Lands you control enter untapped" (B9) / "Lands your opponents control enter tapped" (ET1).
  if (entersUntappedByStatic(seats, turnState, enteredCard)) {
    enteredCard.rotation = 0
  } else if (enteredCard.rotation !== 90 && (entersTappedByStatic(seats, turnState, enteredCard)
    || entersTappedByPlayerEffect(seats, turnState, enteredCard) || landImpulseEntersTapped || cardGraveyardLandEntersTapped)) {
    enteredCard.rotation = 90
  }
  if (normalizeLand(enteredCard.landRulesDefinition ?? landDefinition)?.onEntry.startsEngines === true) {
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

// CR 605.3a: a player may activate a mana ability whenever they have priority OR
// whenever a rule or effect is asking them for a mana payment (e.g., payCost / Ward).
