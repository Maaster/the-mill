import { endTemporaryControl, exileIfDefaultControllerLeftGame, temporaryControlEnds } from './control-effects.mjs'
import { expireIgnoredAuraEffects, expireTextChangeEffects } from '../engine/domains/layers-and-text.mjs'
import { clearRememberedRegenerationShields } from '../engine/regeneration-and-cost-rules.mjs'
import { endTurnPlayerEffects } from './player-effects.mjs'
import { expireCopyLayers } from '../card-rules/card-copy.mjs'
import { cardHasRule } from '../card-rules.mjs'
import { adjustPermanentCounter, noteKeywordCounterTimestamp } from './rules-counters.mjs'
import { engineSchemas, startProcedure } from './effect-schemas.mjs'

export const MAX_SPEED = 4

export function wouldAbandonedSarcophagusExileCard(seats, card) {
  if (!(card?.keywords ?? []).some((keyword) =>
    typeof keyword === 'string'
      && keyword.toLocaleLowerCase('en').startsWith('cycling'))) return false
  return seats.some((seat) => (seat.battlefieldCards ?? []).some((permanent) =>
    cardHasRule(permanent, 'exilesCyclingCardsPutIntoGraveyard') === true))
}

export function getRuntimeArray(turnState, key) {
  if (!Array.isArray(turnState[key])) turnState[key] = []
  return turnState[key]
}

export function advanceSeatSpeedOnFirstSpellCast(seats, turnState, seatId) {
  if (turnState?.activeSeatId !== seatId) return false
  const seat = seats.find((item) => item.id === seatId && !item.isEliminated)
  if (!seat) return false
  const advancedSeatIds = getRuntimeArray(turnState, 'speedAdvancedSeatIdsThisTurn')
  if (advancedSeatIds.includes(seatId)) return false
  advancedSeatIds.push(seatId)
  const speed = Number.isSafeInteger(seat.speed) && seat.speed >= 0
    ? Math.min(MAX_SPEED, seat.speed)
    : 0
  seat.speed = Math.min(MAX_SPEED, speed + 1)
  return true
}

export function markSeatDamagedThisTurn(turnState, seatId, amount = 0, combat = false) {
  if (!Number.isSafeInteger(seatId)) return
  const damagedSeatIds = getRuntimeArray(turnState, 'damagedSeatIdsThisTurn')
  if (!damagedSeatIds.includes(seatId)) damagedSeatIds.push(seatId)
  if (combat) {
    const combatDamagedSeatIds = getRuntimeArray(turnState, 'combatDamagedSeatIdsThisTurn')
    if (!combatDamagedSeatIds.includes(seatId)) combatDamagedSeatIds.push(seatId)
  }
  if (Number.isSafeInteger(amount) && amount > 0) {
    turnState.damageDealtToSeatsThisTurn ??= {}
    const currentAmount = turnState.damageDealtToSeatsThisTurn[seatId] ?? 0
    if (Number.isSafeInteger(currentAmount) && currentAmount >= 0
      && currentAmount + amount <= Number.MAX_SAFE_INTEGER) {
      turnState.damageDealtToSeatsThisTurn[seatId] = currentAmount + amount
    }
  }
}

export function recordSourceDamageThisTurn(turnState, sourceCardId, targetSeatId, amount) {
  if (!turnState || typeof sourceCardId !== 'string' || !Number.isSafeInteger(amount) || amount <= 0) return
  if (turnState.sourceDamageTrackingTurnNumber !== turnState.turnNumber) {
    turnState.sourceDamageTrackingTurnNumber = turnState.turnNumber
    turnState.damageDealtBySourceThisTurn = {}
    turnState.damageDealtBySourceToSeatThisTurn = {}
  }
  turnState.damageDealtBySourceThisTurn ??= {}
  turnState.damageDealtBySourceThisTurn[sourceCardId] = (turnState.damageDealtBySourceThisTurn[sourceCardId] ?? 0) + amount
  if (Number.isSafeInteger(targetSeatId)) {
    turnState.damageDealtBySourceToSeatThisTurn ??= {}
    const perSeat = (turnState.damageDealtBySourceToSeatThisTurn[sourceCardId] ??= {})
    perSeat[targetSeatId] = (perSeat[targetSeatId] ?? 0) + amount
  }
}

export function markEnergyPaidOrLostThisTurn(turnState, seatId, amount) {
  if (!Number.isSafeInteger(seatId) || !Number.isSafeInteger(amount) || amount <= 0) return
  turnState.energyPaidOrLostBySeatIdThisTurn ??= {}
  const current = turnState.energyPaidOrLostBySeatIdThisTurn[seatId] ?? 0
  if (!Number.isSafeInteger(current) || current < 0) return
  turnState.energyPaidOrLostBySeatIdThisTurn[seatId] = Math.min(100000, current + amount)
}

export function startSeatEngines(seat) {
  if (!seat || !Number.isSafeInteger(seat.speed) || seat.speed < 1) seat.speed = 1
}

export function advanceSeatSpeedOnOpponentLifeLoss(seats, turnState, seatId) {
  const activeSeatId = turnState?.activeSeatId
  if (!Number.isSafeInteger(activeSeatId) || seatId === activeSeatId) return false
  const seat = seats.find((item) => item.id === activeSeatId && !item.isEliminated)
  if (!seat || !Number.isSafeInteger(seat.speed) || seat.speed <= 0) return false
  const advancedSeatIds = getRuntimeArray(turnState, 'speedAdvancedSeatIdsThisTurn')
  if (advancedSeatIds.includes(activeSeatId)) return false
  advancedSeatIds.push(activeSeatId)
  seat.speed = Math.min(MAX_SPEED, seat.speed + 1)
  return true
}

export function markSeatLostLifeThisTurn(turnState, seatId, seats = [], amount = 1) {
  if (!Number.isSafeInteger(seatId)) return
  const lost = Number.isSafeInteger(amount) && amount > 0 ? amount : 1
  turnState.lifeLostTotalThisTurn = Math.min(100000, (turnState.lifeLostTotalThisTurn ?? 0) + lost)
  turnState.lifeChangedBySeatThisTurn ??= {}
  turnState.lifeChangedBySeatThisTurn[seatId] = (turnState.lifeChangedBySeatThisTurn[seatId] ?? 0) - lost
  // The life each player lost this turn (LL1).
  turnState.lifeLostBySeatThisTurn ??= {}
  turnState.lifeLostBySeatThisTurn[seatId] = Math.min(100000, (turnState.lifeLostBySeatThisTurn[seatId] ?? 0) + lost)
  const lifeLostSeatIds = getRuntimeArray(turnState, 'lifeLostSeatIdsThisTurn')
  if (!lifeLostSeatIds.includes(seatId)) lifeLostSeatIds.push(seatId)
  advanceSeatSpeedOnOpponentLifeLoss(seats, turnState, seatId)
}

export function adjustPermanentCounterForRules(seat, card, counterType, delta, events, turnState) {
  if (!seat || !card || !Number.isSafeInteger(delta)) return 0
  const actualDelta = adjustPermanentCounter(card, counterType, delta)
  if (actualDelta === 0) return 0
  if (actualDelta > 0 && turnState) noteKeywordCounterTimestamp(card, counterType, turnState)
  if (Array.isArray(events)) {
    events.push({
      type: actualDelta > 0 ? 'counter-added' : 'counter-removed',
      cardId: card.id,
      seatId: seat.id,
      counterType,
      amount: Math.abs(actualDelta),
    })
  }
  return actualDelta
}

export function markCardDiscardedThisTurn(turnState, cardId) {
  if (typeof cardId !== 'string' || cardId.length === 0) return
  const discardedCardIds = getRuntimeArray(turnState, 'discardedCardIdsThisTurn')
  if (!discardedCardIds.includes(cardId)) discardedCardIds.push(cardId)
}

// ED6: `commander`: the source is a commander (Freerunning, 702.173a).
export function markSeatDealtCombatDamageThisTurn(turnState, seatId, sourceCard, commander = false) {
  if (!Number.isSafeInteger(seatId)) return
  const seatIds = getRuntimeArray(turnState, 'combatDamageSeatIdsThisTurn')
  if (!seatIds.includes(seatId)) seatIds.push(seatId)
  const subtypeMarkers = getRuntimeArray(turnState, 'prowlDamageThisTurn')
  const [cardTypes, subtypeLine = ''] = (sourceCard?.type_line ?? '')
    .split('//', 1)[0].split(/\s+[—-]\s+/, 2)
  if (!/\bCreature\b/i.test(cardTypes)) return
  if (/\bLegendary\b/i.test(cardTypes)
    && !getRuntimeArray(turnState, 'legendaryCreatureCombatDamageSeatIdsThisTurn')
      .some((entry) => entry.seatId === seatId && entry.turnNumber === turnState.turnNumber)) {
    turnState.legendaryCreatureCombatDamageSeatIdsThisTurn.push({
      seatId,
      turnNumber: turnState.turnNumber,
    })
  }

  const subtypes = subtypeLine.split(/\s+/).filter(Boolean)
  const changeling = sourceCard?.keywords?.some((keyword) =>
    typeof keyword === 'string' && keyword.toLocaleLowerCase('en') === 'changeling') === true
  if (!subtypes.length && !changeling && !commander) return
  subtypeMarkers.push({
    seatId,
    subtypes: [...new Set(subtypes.map((subtype) => subtype.toLocaleLowerCase('en')))],
    changeling,
    ...(commander ? { commander: true } : {}),
  })
}

export function turnIllusionaryMaskFaceUp(card, seatId, events) {
  if (card?.isIllusionaryMaskFaceDown !== true) return false
  delete card.isIllusionaryMaskFaceDown
  delete card.isMorphedFaceDown
  delete card.faceDown
  card.isFlipped = false
  events?.push({
    type: 'permanent-turned-face-up',
    cardId: card.id,
    seatId,
    cardName: card.name,
    typeLine: card.type_line,
  })
  return true
}

export function markMiracleDraw(turnState, seat, card, seats = null) {
  if (!Number.isSafeInteger(seat?.id)) return false
  const firstDrawSeatIds = getRuntimeArray(turnState, 'firstDrawSeatIdsThisTurn')
  if (firstDrawSeatIds.includes(seat.id)) return false
  firstDrawSeatIds.push(seat.id)
  if (typeof card?.id !== 'string' || typeof card?.name !== 'string' || turnState.pendingKeywordChoice) return false
  const offer = engineSchemas.getEffectiveMiracleOffer
    ? engineSchemas.getEffectiveMiracleOffer(seats ?? [seat], turnState, seat, card)
    : (card?.keywords?.some((kw) => typeof kw === 'string' && kw.toLocaleLowerCase('en') === 'miracle') && card?.keywordCosts?.Miracle
      ? { manaCost: card.keywordCosts.Miracle, hasX: false, xMultiplier: 0 } : null)
  const miracleCost = offer?.manaCost
  const costFields = ['generic', 'white', 'blue', 'black', 'red', 'green', 'colorless']
  if (!miracleCost || Array.isArray(miracleCost)
    || !Object.entries(miracleCost).every(([field, amount]) =>
      costFields.includes(field) && Number.isSafeInteger(amount) && amount >= 0 && amount <= 999)) return false
  // The player may cast it now by paying its miracle cost.
  const started = startProcedure(seats ?? [seat], turnState, { kind: 'miracle', controllerSeatId: seat.id,
    sourceCardId: card.id, label: card.name.slice(0, 120), program: [{
      do: 'offerCast', chooser: { seat: seat.id }, bind: 'cast',
      prompt: `Miracle: you may cast ${card.name.slice(0, 200)} for its miracle cost.`,
      options: [{ id: card.id, name: card.name.slice(0, 200), seatId: seat.id, spellCard: structuredClone(card),
        zone: 'hand', manaCost: { ...miracleCost },
        ...(offer.hasX ? { manaCostX: true, xMultiplier: offer.xMultiplier, allowZeroX: true } : {}) }],
    }] })
  return started.status === 'waiting'
}

export function createRulesRuntimeState() {
  return {
    mulliganWindowOpen: true,
    stack: [],
    pendingKeywordChoice: null,
    epicLockedSeatIds: [],
    epicSpells: [],
    paradigmSpells: [],
    extraTurnSeatIds: [],
    skippedTurnSeatIds: [],
    pendingPlayerControlEffects: [],
    controlledPlayerTurn: null,
    turnOrderReversed: false,
    graveyardTrackingTurnNumber: null,
    cardsPutIntoGraveyardFromBattlefieldThisTurn: [],
    playerEffects: [],
    linkedExileReturnsByTokenId: {},
    initiativeSeatId: null,
    completedDungeonSeatIds: [],
    ringLevelsBySeatId: {},
    ringBearerCardIdsBySeatId: {},
    legendaryCreatureCombatDamageSeatIdsThisTurn: [],
    nextSpellConvokePermissions: [],
    nextInstantSorcerySpellCopyPermissions: [],
    continuousEffects: [],
    replacementEffects: [],
    nextEffectTimestamp: 1,
    optionalUntapCardIds: [],
    untapRestrictions: [],
  }
}

// B23: `events` collects the control changes of the permanents whose temporary control ends (temporary-control-changed).
export function expireEndOfTurnEffects(turnState, seats = [], events = []) {
  const continuousEffects = getRuntimeArray(turnState, 'continuousEffects')
  const replacementEffects = getRuntimeArray(turnState, 'replacementEffects')
  const before = continuousEffects.length + replacementEffects.length
  turnState.continuousEffects = continuousEffects.filter((effect) => effect.duration !== 'untilEndOfTurn')
  turnState.replacementEffects = replacementEffects.filter((effect) => effect.duration !== 'untilEndOfTurn')
  endTurnPlayerEffects(turnState)
  // P6.3C: expire until-end-of-turn text-changing effects, ignored Aura effects, and False Dawn white-as-any-color marker.
  expireTextChangeEffects(seats, turnState)
  expireIgnoredAuraEffects(turnState)
  for (const seat of seats) delete seat.spendWhiteAsAnyColorTurnNumber
  // BC1: copies "until end of turn".
  for (const card of seats.flatMap((seat) => seat.battlefieldCards ?? [])) {
    expireCopyLayers(card, (until) => until.turnNumber !== undefined && until.turnNumber <= turnState.turnNumber)
  }
  turnState.nextSpellCascadePermissions = (turnState.nextSpellCascadePermissions ?? [])
    .filter((permission) => permission.grantedAtTurnNumber !== turnState.turnNumber)
  for (const seat of seats) {
    // B5 bug fix: a copy of the list, since a permanent whose control returns leaves it (the next one was skipped).
    for (const card of [...(seat.battlefieldCards ?? [])]) {
      if (card.regenerationShieldTurnNumber <= turnState.turnNumber) {
        clearRememberedRegenerationShields(card)
        delete card.regenerationShields
        delete card.regenerationShield
        delete card.regenerationShieldTurnNumber
      }
      delete card.isCrewedThisTurn
      delete card.riotHasteUntilTurnEnd
      delete card.sokenzanHasteUntilTurnEnd
      delete card.hasteBlockingRestrictionTurnNumber
      delete card.blitzHasteUntilTurnEnd
      delete card.dashHasteUntilTurnEnd
      delete card.landManaGrantedHasteUntilEndOfTurn
      delete card.landGrantedFirebendingUntilEndOfTurn
      delete card.landGrantedTreasureTriggerTurnNumber
      delete card.enlistPowerBonus
      if (card.blitzSacrificeTurnNumber <= turnState.turnNumber) {
        delete card.blitzSacrificeTurnNumber
      }
      delete card.herdHeirloomCombatDrawUntilTurnNumber
      delete card.herdHeirloomCombatDrawCount
      delete card.crewedByAssassinTurnNumber
      delete card.crewedByCardIdsThisTurn
      delete card.crewActivatedTurnNumber
      // Twice when one until the end of this turn lies over a longer one that ends now too.
      while (temporaryControlEnds(card, turnState)) {
        const seat = seats.find((item) => (item.battlefieldCards ?? []).includes(card))
        const returnSeatId = endTemporaryControl(card, seat.id)
        const returnController = seats.find((item) => item.id === returnSeatId && !item.isEliminated)
        if (returnController && returnController.id !== seat.id) {
          seat.battlefieldCards.splice(seat.battlefieldCards.indexOf(card), 1)
          seat.battlefieldCount = seat.battlefieldCards.length
          returnController.battlefieldCards ??= []
          returnController.battlefieldCards.push(card)
          returnController.battlefieldCount = returnController.battlefieldCards.length
          events.push({ type: 'temporary-control-changed', cardId: card.id, previousSeatId: seat.id, seatId: returnController.id })
        } else if (exileIfDefaultControllerLeftGame(seats, turnState, card, seat, returnSeatId, events)) {
          break
        }
      }
    }
    for (const card of [
      ...(seat.battlefieldCards ?? []), ...(seat.graveyardCards ?? []),
      ...(seat.handCards ?? []), ...(seat.mainDeck ?? []), ...(seat.exileCards ?? []),
    ]) {
      delete card.ghostArkUnearthGrantedThisTurn
      const expiredKeywordGrants = (card.temporaryKeywordGrants ?? [])
        .filter((grant) => grant.turnNumber === turnState.turnNumber)
      if (expiredKeywordGrants.length > 0) {
        const expiredKeywords = new Set(expiredKeywordGrants.map((grant) => grant.keyword.toLocaleLowerCase('en')))
        card.keywords = (card.keywords ?? []).filter((keyword) =>
          !expiredKeywords.has(keyword.toLocaleLowerCase('en')))
        card.temporaryKeywordGrants = (card.temporaryKeywordGrants ?? [])
          .filter((grant) => grant.turnNumber !== turnState.turnNumber)
        if (card.temporaryKeywordGrants.length === 0) delete card.temporaryKeywordGrants
      }
    }
  }
  return before - turnState.continuousEffects.length - turnState.replacementEffects.length
}
