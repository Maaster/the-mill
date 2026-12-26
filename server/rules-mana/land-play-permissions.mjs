import { graveyardLandPlayStatic, sideboardPlayStatic, useGraveyardCastStatic, useGraveyardLandPlayStatic } from '../rules-casting/graveyard-cast-statics.mjs'
import { isBlockedFromOwnGraveyardByShamansTrance } from '../engine/domains/zone-and-target-rules.mjs'
import { endOneAmongPlayGroup, linkExiledCard } from '../engine/exile-and-escape-helpers.mjs'
import { libraryTopGrant } from '../engine/spell-cast-helpers.mjs'
import { matchingTopOfLibraryPlayPermissions, useTopOfLibraryPlayPermission } from '../rules-casting/cast-permissions.mjs'
import { effectSourceEntry, evaluateSourceCondition, findBattlefieldCard, getLandRulesDefinition, hasLostAllAbilities, isTransformingDoubleFacedCard } from '../rules-characteristics.mjs'
import { landHasRule, normalizeLand } from '../engine/card-definition.mjs'
import { canPlayFromSenTripletsHand, getNullChamberBlockError, isCorneredMarketProhibited } from '../engine/domains/choices-and-players.mjs'
import { isTomikGraveyardLandPlayProhibited } from '../engine/domains/combat-statics.mjs'
import { hasCantPlayLandsOrCastFromHand, hasPlayForestsFromGraveyard } from '../engine/domains/zone-statics-and-locks.mjs'
import { consumePlayerEffects, findPlayerEffects, hasPlayerEffect } from '../rules-state/player-effects.mjs'
import { getSeatSideboardCards } from '../engine/sideboard.mjs'
import { matchesObject } from '../engine/filters.mjs'
import { normalizeCreatureType } from './mana-restrictions.mjs'
import { cardHasRule, getPlayerStatics, hasBolasCitadelLibraryPermission, hasCrystalSkullHistoricPermission, hasLunarWhaleTopOfLibraryPermission, isHistoricCard, isOriginallyPrintedInArabianNights } from '../card-rules.mjs'
import { exilePlayStatic, useExilePlayStatic } from '../engine/exile-play-statics.mjs'
import { isGraveyardCastPermissionActive } from '../engine/domains/multiface-and-rooms.mjs'

export const ALLOWED_LAND_SOURCE_ZONES = ['hand', 'graveyard', 'landImpulse', 'ubaMask', 'tabletDiscovery', 'libraryTop', 'sideboard']

export const LAND_PLAY_ORIGINS = {
  graveyard: 'graveyard',
  landImpulse: 'exile',
  ubaMask: 'exile',
  libraryTop: 'library',
  tabletDiscovery: 'graveyard',
}

export function isValidLandPlayPosition(position) {
  return Boolean(
    position && typeof position === 'object' && !Array.isArray(position)
    && (position.x === undefined || Number.isFinite(position.x))
    && (position.y === undefined || Number.isFinite(position.y))
    && (position.payLifeForUntapped === undefined || typeof position.payLifeForUntapped === 'boolean')
    && (position.enterTappedForRadCounters === undefined || typeof position.enterTappedForRadCounters === 'boolean')
    && (position.beginWithLuckCounter === undefined || typeof position.beginWithLuckCounter === 'boolean')
    && (position.exileCardId === undefined || (typeof position.exileCardId === 'string' && position.exileCardId.length <= 64))
    && (position.revealCardId === undefined || position.revealCardId === null || (typeof position.revealCardId === 'string' && position.revealCardId.length <= 64))
    && (position.beholdControlledSubtype === undefined || typeof position.beholdControlledSubtype === 'boolean')
    && (position.copyLandCardId === undefined || position.copyLandCardId === null || (typeof position.copyLandCardId === 'string' && position.copyLandCardId.length <= 64))
    && (position.chosenManaColor === undefined || ['white', 'blue', 'black', 'red', 'green'].includes(position.chosenManaColor))
    && (position.chosenBasicLandType === undefined || ['Plains', 'Island', 'Swamp', 'Mountain', 'Forest'].includes(position.chosenBasicLandType))
    && (position.chosenCreatureType === undefined || Boolean(normalizeCreatureType(position.chosenCreatureType)))
    && (position.sourceZone === undefined || ALLOWED_LAND_SOURCE_ZONES.includes(position.sourceZone))
    && (position.faceIndex === undefined || (Number.isInteger(position.faceIndex) && position.faceIndex >= 0 && position.faceIndex <= 1))
    && (position.sacrificeLandCardIds === undefined
      || (Array.isArray(position.sacrificeLandCardIds)
        && position.sacrificeLandCardIds.length <= 2
        && position.sacrificeLandCardIds.every((id) => typeof id === 'string' && id.length > 0 && id.length <= 64))),
  )
}

function isLandImpulsePermissionExpired(permission, seats, turnState, actorSeatId) {
  const seatedCount = Math.max(1, seats.filter((s) => !s.isEliminated).length)
  const grantedTurn = permission.grantedAtTurnNumber
  const hasGrantedTurn = Number.isSafeInteger(grantedTurn)
  if (permission.duration === 'endOfCurrentTurn') {
    return hasGrantedTurn && turnState.turnNumber > grantedTurn
  }
  if (permission.duration === 'beginningOfNextTurn') {
    if (!hasGrantedTurn || turnState.turnNumber <= grantedTurn) return false
    const targetSeatId = permission.expiresAtTurnSeatId ?? permission.controllerSeatId
    return turnState.activeSeatId === targetSeatId || turnState.turnNumber > grantedTurn + seatedCount
  }
  if (permission.duration === 'endOfNextTurn') {
    return hasGrantedTurn && turnState.turnNumber > grantedTurn + seatedCount
  }
  if (permission.duration === 'duringYourNextTurn') {
    return turnState.activeSeatId !== permission.controllerSeatId
      || (hasGrantedTurn && (turnState.turnNumber <= grantedTurn || turnState.turnNumber > grantedTurn + seatedCount))
  }
  if (permission.duration === 'untilYourNextEndStep') {
    if (turnState.activeSeatId === permission.controllerSeatId
      && ['endStep', 'cleanup'].includes(turnState.step)
      && !(permission.grantedAfterEndStep === true && hasGrantedTurn && turnState.turnNumber === grantedTurn)) {
      return true
    }
    return hasGrantedTurn && turnState.turnNumber > grantedTurn + seatedCount
  }
  if (permission.duration === 'untilEndOfCombatOnYourNextTurn') {
    if (!hasGrantedTurn) return false
    if (turnState.turnNumber > grantedTurn + seatedCount) return true
    if (turnState.turnNumber > grantedTurn && turnState.activeSeatId === permission.controllerSeatId) {
      if (turnState.combatOccurredThisTurn === true || ['postcombatMain', 'endStep', 'cleanup'].includes(turnState.step)) {
        return true
      }
    }
    return false
  }
  if (permission.duration === 'whileYouControlSource') {
    return effectSourceEntry(seats, permission)?.seat.id !== permission.controllerSeatId
  }
  if (permission.duration === 'whileSourceOnBattlefield') {
    return !effectSourceEntry(seats, permission)
  }
  return false
}

export function resolveLandPlaySourceAndPermissions(seats, turnState, seat, actorSeatId, cardId, sourceZone, position) {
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
      error: sourceZone === 'graveyard' || sourceZone === 'tabletDiscovery'
        ? 'That land is not in your graveyard.'
        : sourceZone === 'landImpulse'
          ? 'That land is not in your exile.'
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
      cardHasRule(permanent, 'prohibitsArabianNightsSpellsAndLandPlays', seats, turnState) === true))) {
    return { ok: false, error: 'City in a Bottle prevents playing lands originally printed in Arabian Nights.' }
  }
  if (isCorneredMarketProhibited(seats, turnState, sourceCard, true, cardHasRule)) {
    return { ok: false, error: `Cornered Market prevents playing nonbasic land ${sourceCard.name} because a nontoken permanent with that name is on the battlefield.` }
  }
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
  const topOfLibraryLandGrant = sourceZone === 'libraryTop'
    ? libraryTopGrant({ unconditional: unconditionalLibraryTop,
      grants: matchingTopOfLibraryPlayPermissions(seats, turnState, actorSeatId, card) })
    : null
  if (sourceZone === 'libraryTop'
    && !opponentLibraryTopLandOwner
    && !unconditionalLibraryTop
    && !topOfLibraryLandGrant) {
    return { ok: false, error: 'Only historic lands may be played from the library top with Crystal Skull.' }
  }
  const landDefinition = normalizeLand(getLandRulesDefinition(card))
  const isOwnGraveyardLand = graveyardLandSourceSeat?.id === actorSeatId
  const graveyardLandPermissions = sourceZone === 'graveyard' && isOwnGraveyardLand
    ? seat.battlefieldCards.filter((permanent) => cardHasRule(permanent, 'mayPlayLandsFromGraveyard'))
    : []
  if (sourceZone === 'hand' && hasCantPlayLandsOrCastFromHand(seats, turnState, actorSeatId, { cardHasRule, hasLostAllAbilities })) {
    return { ok: false, error: 'Experimental Frenzy prevents playing lands from your hand.' }
  }
  const staticGraveyardLandPermission = sourceZone === 'graveyard' && isOwnGraveyardLand
    && (getPlayerStatics(seats, turnState, actorSeatId).playLandsFromGraveyard
      || (/\bForest\b/i.test(card.type_line ?? '')
        && hasPlayForestsFromGraveyard(seats, turnState, actorSeatId, { cardHasRule, hasLostAllAbilities })))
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
  if (sourceZone === 'graveyard' && !hasGraveyardLandPermission && !mayhemLandPermission) {
    return { ok: false, error: 'That land can be played from your graveyard only with Mayhem after being discarded this turn.' }
  }
  if (sourceZone === 'graveyard' && hasGraveyardLandPermission && !canUseGraveyardLandPermission && !mayhemLandPermission) {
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
    const allowedDurations = [
      'endOfCurrentTurn',
      'endOfNextTurn',
      'beginningOfNextTurn',
      'duringYourNextTurn',
      'untilYourNextEndStep',
      'untilEndOfCombatOnYourNextTurn',
      'whileYouControlSource',
      'whileSourceOnBattlefield',
    ]
    if (!permission
      || permission.controllerSeatId !== actorSeatId
      || permission.kind !== 'play'
      || conditionFailed
      || permission.maxCasts !== undefined
        && (!Number.isSafeInteger(permission.maxCasts) || permission.maxCasts < 1
          || landImpulsePlayCount >= permission.maxCasts)
      || (!allowedDurations.includes(permission.duration) && !validUnboundedPermission)
      || isLandImpulsePermissionExpired(permission, seats, turnState, actorSeatId)) {
      return { ok: false, error: 'That land is not available to play with the land permission.' }
    }
  }
  return {
    ok: true,
    sourceCards,
    sourceIndex,
    card,
    landDefinition,
    graveyardLandSourceSeat,
    landImpulseSourceSeat,
    opponentLibraryTopLandOwner,
    senTripletsHandLandOwner,
    sideboardPlayerEffect,
    staticSideboardLandGrant,
    topOfLibraryLandGrant,
    staticGraveyardLandGrant,
    cardGraveyardLandEntersTapped,
    landImpulsePlayCountKey,
    landImpulsePlayCount,
    staticExileLandGrant,
    landImpulseEntersTapped,
  }
}

export function consumeLandPlaySourcePermissions(seats, turnState, seat, actorSeatId, sourceZone, playedCard, card, ctx) {
  const {
    sideboardPlayerEffect,
    staticSideboardLandGrant,
    graveyardLandSourceSeat,
    staticGraveyardLandGrant,
    landImpulseSourceSeat,
    landImpulsePlayCountKey,
    landImpulsePlayCount,
    staticExileLandGrant,
    opponentLibraryTopLandOwner,
    topOfLibraryLandGrant,
    senTripletsHandLandOwner,
  } = ctx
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
  } else if (sourceZone === 'tabletDiscovery') {
    seat.graveyardCount = seat.graveyardCards.length
  } else if (sourceZone === 'landImpulse') {
    const exOwner = landImpulseSourceSeat ?? seat
    exOwner.exileCount = exOwner.exileCards.length
    delete card.isHideawayFaceDown
    if (landImpulsePlayCountKey) {
      turnState.landImpulseCastCounts ??= {}
      turnState.landImpulseCastCounts[landImpulsePlayCountKey] = landImpulsePlayCount + 1
    }
    endOneAmongPlayGroup(seats, card.landImpulsePermission)
    if (staticExileLandGrant) {
      useExilePlayStatic(turnState, staticExileLandGrant)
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
  } else if (sourceZone === 'ubaMask') {
    seat.exileCount = seat.exileCards.length
    if (Object.isExtensible(turnState)) {
      const prev = turnState.playedFromExileThisTurn
        && turnState.playedFromExileThisTurn.turnNumber === turnState.turnNumber
        ? (turnState.playedFromExileThisTurn.seatIds ?? []) : []
      turnState.playedFromExileThisTurn = { turnNumber: turnState.turnNumber, seatIds: prev.includes(actorSeatId) ? prev : [...prev, actorSeatId] }
    }
  } else if (sourceZone === 'libraryTop') {
    seat.deckCount = seat.mainDeck.length
    if (opponentLibraryTopLandOwner) opponentLibraryTopLandOwner.deckCount = opponentLibraryTopLandOwner.mainDeck.length
    if (seat.temporalAperturePermission?.cardId === card.id) delete seat.temporalAperturePermission
    if (topOfLibraryLandGrant) useTopOfLibraryPlayPermission(turnState, topOfLibraryLandGrant)
  } else if (senTripletsHandLandOwner) {
    senTripletsHandLandOwner.handCount = senTripletsHandLandOwner.handCards.length
  } else {
    seat.handCount = seat.handCards.length
  }
  if (sourceZone === 'landImpulse') {
    delete playedCard.landImpulsePermission
    delete playedCard.faceDown
  }
  if (sourceZone === 'ubaMask') {
    delete playedCard.ubaMaskPermissionTurnNumber
    delete playedCard.faceUp
  }
  if (sourceZone === 'tabletDiscovery') delete playedCard.tabletPlayPermission
}
