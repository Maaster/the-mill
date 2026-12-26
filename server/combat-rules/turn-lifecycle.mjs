import { noteSeatTurnEnded } from '../engine/domains/trigger-and-counter-statics.mjs'
import { hasLostAllAbilities } from '../rules-characteristics.mjs'
import { beginTurnSkipUntapProgram, findTappedSkipTurnUntapCard } from '../engine/domains/turn-event-tracking.mjs'
import { updateEndOfNextTurnGraveyardPermissions } from '../engine/domains/multiface-and-rooms.mjs'
import { clearCombatDamageSinceLastTurnForSeat } from '../engine/domains/planeswalkers-and-loyalty.mjs'
import { expireCopyLayers } from '../card-rules/card-copy.mjs'
import { advanceTurn, getNextTurnPlayerControlState } from '../table/seat-session.mjs'
import { expireLastingMustAttackPlayer, rollTurnCombatHistory } from '../engine/combat-restrictions.mjs'
import { expirePlayerEffects } from '../rules-state/player-effects.mjs'
import { noteP65fTurnBegan } from '../engine/domains/combat-and-damage-shields.mjs'
import { expireTurnEntryCounterGrants } from '../engine/counter-helpers.mjs'
import { startProcedure } from '../engine/index.mjs'
import { cardHasRule, getCardSpell, getPlayerStatics } from '../card-rules.mjs'
import { createRulesRuntimeState } from '../rules-engine.mjs'
import { sanitizeSpellsCastThisTurn } from '../engine/cast-history.mjs'
import { advanceNextTurnSkips, expireUntilEndOfNextTurnMarks } from '../engine/turn-step-scheduling.mjs'
import { resetPlanarTurnState } from '../engine/planechase.mjs'
import { clearManaPools, clearMarkedDamage, untapSeat } from './untap-and-cleanup.mjs'

function sanitizeSeatSpellCounts(counts) {
  if (!counts || typeof counts !== 'object' || Array.isArray(counts)) return {}
  return Object.fromEntries(Object.entries(counts).flatMap(([seatId, count]) =>
    Number.isSafeInteger(Number(seatId)) && Number.isSafeInteger(count) && count >= 0
      ? [[Number(seatId), Math.min(10000, count)]]
      : []))
}

function combatState(turnState, rulesEnabled, step) {
  return {
    ...turnState,
    rulesEnabled,
    step,
    attackers: [],
    blockers: [],
    provokeBlockRequirements: Array.isArray(turnState.provokeBlockRequirements)
      ? turnState.provokeBlockRequirements
        .filter((item) => typeof item?.attackerCardId === 'string'
          && typeof item.blockerCardId === 'string'
          && Number.isSafeInteger(item.defendingSeatId))
        .slice(-100)
      : [],
    menaceAttackerIds: [],
    blockerCorrectionRequired: false,
    damageResolved: false,
    prioritySeatId: rulesEnabled && step !== null ? turnState.activeSeatId : null,
    passedPrioritySeatIds: [],
    gameOver: turnState.gameOver === true,
    winnerSeatId: turnState.winnerSeatId ?? null,
    ...(Number.isSafeInteger(turnState.monarchSeatId)
      ? { monarchSeatId: turnState.monarchSeatId }
      : {}),
    landPlayUsedThisTurn: rulesEnabled && (
      turnState.landPlayUsedThisTurn === true
      || (Number.isSafeInteger(turnState.landPlaysThisTurn) && turnState.landPlaysThisTurn > 0)
    ),
    landPlaysThisTurn: Number.isSafeInteger(turnState.landPlaysThisTurn)
      ? turnState.landPlaysThisTurn
      : turnState.landPlayUsedThisTurn === true ? 1 : 0,
    additionalLandPlaysThisTurn: Number.isSafeInteger(turnState.additionalLandPlaysThisTurn)
      ? turnState.additionalLandPlaysThisTurn
      : 0,
    landPlayedSeatIdsThisTurn: Array.isArray(turnState.landPlayedSeatIdsThisTurn)
      ? [...new Set(turnState.landPlayedSeatIdsThisTurn.filter(Number.isSafeInteger))]
      : [],
    handSizeAtTurnStartBySeatId: Object.fromEntries(
      Object.entries(turnState.handSizeAtTurnStartBySeatId ?? {})
        .filter(([seatId, count]) => Number.isSafeInteger(Number(seatId))
          && Number.isSafeInteger(count) && count >= 0 && count <= 1000),
    ),
    energyPaidOrLostBySeatIdThisTurn: Object.fromEntries(
      Object.entries(turnState.energyPaidOrLostBySeatIdThisTurn ?? {})
        .filter(([seatId, amount]) => Number.isSafeInteger(Number(seatId))
          && Number.isSafeInteger(amount) && amount >= 0 && amount <= 100000),
    ),
    damagedSeatIdsThisTurn: Array.isArray(turnState.damagedSeatIdsThisTurn)
      ? [...new Set(turnState.damagedSeatIdsThisTurn.filter(Number.isSafeInteger))]
      : [],
    combatDamagedSeatIdsThisTurn: Array.isArray(turnState.combatDamagedSeatIdsThisTurn)
      ? [...new Set(turnState.combatDamagedSeatIdsThisTurn.filter(Number.isSafeInteger))]
      : [],
    damageDealtToSeatsThisTurn: Object.fromEntries(
      Object.entries(turnState.damageDealtToSeatsThisTurn ?? {})
        .filter(([seatId, amount]) => Number.isSafeInteger(Number(seatId))
          && Number.isSafeInteger(amount) && amount >= 0),
    ),
    ...(Object.keys(turnState.damageEquipmentCardIdsByTargetCardIdThisTurn ?? {}).length > 0
      ? {
        damageEquipmentCardIdsByTargetCardIdThisTurn: Object.fromEntries(
          Object.entries(turnState.damageEquipmentCardIdsByTargetCardIdThisTurn)
            .filter(([targetCardId, equipmentCardIds]) => typeof targetCardId === 'string'
              && targetCardId.length <= 64 && Array.isArray(equipmentCardIds))
            .map(([targetCardId, equipmentCardIds]) => [
              targetCardId,
              [...new Set(equipmentCardIds.filter((cardId) =>
                typeof cardId === 'string' && cardId.length <= 64))].slice(-100),
            ])
            .slice(-1000),
        ),
      }
      : {}),
    lifeLostSeatIdsThisTurn: Array.isArray(turnState.lifeLostSeatIdsThisTurn)
      ? [...new Set(turnState.lifeLostSeatIdsThisTurn.filter(Number.isSafeInteger))]
      : [],
    lifeLostTotalThisTurn: Number.isSafeInteger(turnState.lifeLostTotalThisTurn)
      ? Math.max(0, Math.min(100000, turnState.lifeLostTotalThisTurn)) : 0,
    lifeChangedBySeatThisTurn: turnState.lifeChangedBySeatThisTurn
      && typeof turnState.lifeChangedBySeatThisTurn === 'object'
      ? { ...turnState.lifeChangedBySeatThisTurn } : {},
    lifeGainedBySeatThisTurn: turnState.lifeGainedBySeatThisTurn
      && typeof turnState.lifeGainedBySeatThisTurn === 'object'
      ? { ...turnState.lifeGainedBySeatThisTurn } : {},
    lifeLostBySeatThisTurn: turnState.lifeLostBySeatThisTurn
      && typeof turnState.lifeLostBySeatThisTurn === 'object'
      ? { ...turnState.lifeLostBySeatThisTurn } : {},
    // R1H: the life each player lost during the previous turn, kept when there is one.
    ...(turnState.lifeLostLastTurnBySeatId && typeof turnState.lifeLostLastTurnBySeatId === 'object'
      ? { lifeLostLastTurnBySeatId: Object.fromEntries(Object.entries(turnState.lifeLostLastTurnBySeatId)
        .filter(([seatId, amount]) => Number.isSafeInteger(Number(seatId)) && Number.isSafeInteger(amount) && amount > 0)
        .map(([seatId, amount]) => [Number(seatId), amount])) }
      : {}),
    spellCastSeatIdsThisTurn: Array.isArray(turnState.spellCastSeatIdsThisTurn)
      ? [...new Set(turnState.spellCastSeatIdsThisTurn.filter(Number.isSafeInteger))]
      : [],
    instantSorceryCastSeatIdsThisTurn: Array.isArray(turnState.instantSorceryCastSeatIdsThisTurn)
      ? [...new Set(turnState.instantSorceryCastSeatIdsThisTurn.filter(Number.isSafeInteger))]
      : [],
    noncreatureSpellCastSeatIdsThisTurn: Array.isArray(turnState.noncreatureSpellCastSeatIdsThisTurn)
      ? [...new Set(turnState.noncreatureSpellCastSeatIdsThisTurn.filter(Number.isSafeInteger))]
      : [],
    noncreatureSpellCastCountsBySeatThisTurn:
      sanitizeSeatSpellCounts(turnState.noncreatureSpellCastCountsBySeatThisTurn),
    speedAdvancedSeatIdsThisTurn: Array.isArray(turnState.speedAdvancedSeatIdsThisTurn)
      ? [...new Set(turnState.speedAdvancedSeatIdsThisTurn.filter(Number.isSafeInteger))]
      : [],
    spellCastCountThisTurn: Number.isSafeInteger(turnState.spellCastCountThisTurn)
      ? Math.max(0, turnState.spellCastCountThisTurn)
      : 0,
    spellCastCountsBySeatThisTurn: sanitizeSeatSpellCounts(turnState.spellCastCountsBySeatThisTurn),
    spellsCastThisTurn: sanitizeSpellsCastThisTurn(turnState.spellsCastThisTurn),
    ...(turnState.cardsDrawnThisTurnBySeatId
      ? {
        cardsDrawnThisTurnBySeatId:
          sanitizeSeatSpellCounts(turnState.cardsDrawnThisTurnBySeatId),
      }
      : {}),
    ...(turnState.dilemmasFacedThisTurnBySeatId
      ? {
        dilemmasFacedThisTurnBySeatId:
          sanitizeSeatSpellCounts(turnState.dilemmasFacedThisTurnBySeatId),
      }
      : {}),
    creaturesEnteredThisTurnBySeatId: Object.fromEntries(
      Object.entries(turnState.creaturesEnteredThisTurnBySeatId ?? {})
        .filter(([seatId, count]) => Number.isSafeInteger(Number(seatId))
          && Number.isSafeInteger(count) && count >= 0 && count <= 10000)
        .map(([seatId, count]) => [Number(seatId), count]),
    ),
    nonlandPermanentsEnteredThisTurnBySeatId: Object.fromEntries(
      Object.entries(turnState.nonlandPermanentsEnteredThisTurnBySeatId ?? {})
        .filter(([seatId, count]) => Number.isSafeInteger(Number(seatId))
          && Number.isSafeInteger(count) && count >= 0 && count <= 10000)
        .map(([seatId, count]) => [Number(seatId), count]),
    ),
    // TT5: the turn each player last committed a crime, kept when there is one.
    ...(turnState.crimeCommittedTurnBySeatId
      ? {
        crimeCommittedTurnBySeatId: Object.fromEntries(
          Object.entries(turnState.crimeCommittedTurnBySeatId)
            .filter(([seatId, turnNumber]) => Number.isSafeInteger(Number(seatId)) && Number.isSafeInteger(turnNumber))
            .map(([seatId, turnNumber]) => [Number(seatId), turnNumber]),
        ),
      }
      : {}),
    // TN4: Revolt's record, kept when there is one.
    ...(turnState.permanentLeftBattlefieldTurnBySeatId
      ? {
        permanentLeftBattlefieldTurnBySeatId: Object.fromEntries(
          Object.entries(turnState.permanentLeftBattlefieldTurnBySeatId)
            .filter(([seatId, turnNumber]) => Number.isSafeInteger(Number(seatId)) && Number.isSafeInteger(turnNumber))
            .map(([seatId, turnNumber]) => [Number(seatId), turnNumber]),
        ),
      }
      : {}),
    // A1Q: the turn each player last scried or surveilled, kept when there is one.
    ...(turnState.scriedOrSurveilledTurnBySeatId
      ? {
        scriedOrSurveilledTurnBySeatId: Object.fromEntries(
          Object.entries(turnState.scriedOrSurveilledTurnBySeatId)
            .filter(([seatId, turnNumber]) => Number.isSafeInteger(Number(seatId)) && Number.isSafeInteger(turnNumber))
            .map(([seatId, turnNumber]) => [Number(seatId), turnNumber]),
        ),
      }
      : {}),
    // R1C: the turn a card last left each player's graveyard, kept when there is one.
    ...(turnState.cardLeftOwnGraveyardThisTurnBySeatId
      ? {
        cardLeftOwnGraveyardThisTurnBySeatId: Object.fromEntries(
          Object.entries(turnState.cardLeftOwnGraveyardThisTurnBySeatId)
            .filter(([seatId, turnNumber]) => Number.isSafeInteger(Number(seatId)) && Number.isSafeInteger(turnNumber))
            .map(([seatId, turnNumber]) => [Number(seatId), turnNumber]),
        ),
      }
      : {}),
    // The turn a creature card was last put into each player's graveyard, kept when there is one.
    ...(turnState.creatureCardIntoGraveyardTurnBySeatId
      ? {
        creatureCardIntoGraveyardTurnBySeatId: Object.fromEntries(
          Object.entries(turnState.creatureCardIntoGraveyardTurnBySeatId)
            .filter(([seatId, turnNumber]) => Number.isSafeInteger(Number(seatId)) && Number.isSafeInteger(turnNumber))
            .map(([seatId, turnNumber]) => [Number(seatId), turnNumber]),
        ),
      }
      : {}),
    // TV3: the turn each player last descended, kept when there is one.
    ...(turnState.descendedTurnBySeatId
      ? {
        descendedTurnBySeatId: Object.fromEntries(
          Object.entries(turnState.descendedTurnBySeatId)
            .filter(([seatId, turnNumber]) => Number.isSafeInteger(Number(seatId)) && Number.isSafeInteger(turnNumber))
            .map(([seatId, turnNumber]) => [Number(seatId), turnNumber]),
        ),
      }
      : {}),
    artifactsEnteredThisTurnBySeatId: Object.fromEntries(
      Object.entries(turnState.artifactsEnteredThisTurnBySeatId ?? {})
        .filter(([seatId, count]) => Number.isSafeInteger(Number(seatId))
          && Number.isSafeInteger(count) && count >= 0 && count <= 10000)
        .map(([seatId, count]) => [Number(seatId), count]),
    ),
    previousTurnSpellCastCountsBySeatId: sanitizeSeatSpellCounts(turnState.previousTurnSpellCastCountsBySeatId),
    ...(Number.isSafeInteger(turnState.previousTurnActiveSeatId) ? { previousTurnActiveSeatId: turnState.previousTurnActiveSeatId } : {}),
    dayNight: turnState.dayNight === 'day' || turnState.dayNight === 'night' ? turnState.dayNight : null,
    completedDungeonSeatIds: Array.isArray(turnState.completedDungeonSeatIds)
      ? [...new Set(turnState.completedDungeonSeatIds.filter(Number.isSafeInteger))]
      : [],
    permanentsDiedThisTurn: Number.isSafeInteger(turnState.permanentsDiedThisTurn)
      ? Math.max(0, turnState.permanentsDiedThisTurn)
      : 0,
    creaturesDiedThisTurn: Number.isSafeInteger(turnState.creaturesDiedThisTurn)
      ? Math.max(0, turnState.creaturesDiedThisTurn)
      : 0,
    // R1H: the creatures that blocked this turn, kept when there are some.
    ...(Array.isArray(turnState.blockedCardIdsThisTurn) && turnState.blockedCardIdsThisTurn.length
      ? { blockedCardIdsThisTurn: [...new Set(turnState.blockedCardIdsThisTurn.filter((id) => typeof id === 'string'))] } : {}),
    // O21B: the creatures that blocked and the attackers they blocked this turn, kept when there are some.
    ...(Array.isArray(turnState.blockPairsThisTurn) && turnState.blockPairsThisTurn.length
      ? { blockPairsThisTurn: turnState.blockPairsThisTurn.filter((pair) => typeof pair?.blockerCardId === 'string' && typeof pair?.attackerCardId === 'string')
        .map((pair) => ({ blockerCardId: pair.blockerCardId, attackerCardId: pair.attackerCardId, blocker: pair.blocker ?? null, attacker: pair.attacker ?? null })) } : {}),
    attackedCardIdsThisTurn: Array.isArray(turnState.attackedCardIdsThisTurn)
      ? [...new Set(turnState.attackedCardIdsThisTurn.filter((id) => typeof id === 'string'))]
      : [],
    attackedCreatureEntriesThisTurn: Array.isArray(turnState.attackedCreatureEntriesThisTurn)
      ? turnState.attackedCreatureEntriesThisTurn
        .filter((entry) => typeof entry?.cardId === 'string'
          && Number.isSafeInteger(entry.seatId))
        .map((entry) => ({ cardId: entry.cardId, seatId: entry.seatId }))
      : [],
    boastedCardIdsThisTurn: Array.isArray(turnState.boastedCardIdsThisTurn)
      ? [...new Set(turnState.boastedCardIdsThisTurn.filter((id) => typeof id === 'string'))]
      : [],
    combatDamageSeatIdsThisTurn: Array.isArray(turnState.combatDamageSeatIdsThisTurn)
      ? [...new Set(turnState.combatDamageSeatIdsThisTurn.filter(Number.isSafeInteger))]
      : [],
    combatPhaseNumber: Number.isSafeInteger(turnState.combatPhaseNumber)
      ? Math.max(0, turnState.combatPhaseNumber)
      : 0,
    additionalCombatPhasesPending: Number.isSafeInteger(turnState.additionalCombatPhasesPending)
      ? Math.max(0, Math.min(20, turnState.additionalCombatPhasesPending))
      : 0,
    nonlandPermanentLeftBattlefieldThisTurn:
      turnState.nonlandPermanentLeftBattlefieldThisTurn === true,
    spellWarpedThisTurn: turnState.spellWarpedThisTurn === true,
    prowlDamageThisTurn: Array.isArray(turnState.prowlDamageThisTurn)
      ? structuredClone(turnState.prowlDamageThisTurn)
      : [],
    unblockedAttackerSeatIdsThisTurn: Array.isArray(turnState.unblockedAttackerSeatIdsThisTurn)
      ? [...new Set(turnState.unblockedAttackerSeatIdsThisTurn.filter(Number.isSafeInteger))]
      : [],
    firstDrawSeatIdsThisTurn: Array.isArray(turnState.firstDrawSeatIdsThisTurn)
      ? [...new Set(turnState.firstDrawSeatIdsThisTurn.filter(Number.isSafeInteger))]
      : [],
    discardedCardIdsThisTurn: Array.isArray(turnState.discardedCardIdsThisTurn)
      ? [...new Set(turnState.discardedCardIdsThisTurn.filter((id) => typeof id === 'string'))]
      : [],
    ...(rulesEnabled ? {
      stack: turnState.stack ?? [],
      paradigmSpells: turnState.paradigmSpells ?? [],
      extraTurnSeatIds: turnState.extraTurnSeatIds ?? [],
      ...(turnState.extraTurnIds?.length ? { extraTurnIds: turnState.extraTurnIds } : {}),
      ...(turnState.currentExtraTurnId ? { currentExtraTurnId: turnState.currentExtraTurnId } : {}),
      skippedTurnSeatIds: turnState.skippedTurnSeatIds ?? [],
      continuousEffects: turnState.continuousEffects ?? [],
      replacementEffects: turnState.replacementEffects ?? [],
      nextEffectTimestamp: turnState.nextEffectTimestamp ?? 1,
    } : createRulesRuntimeState()),
  }
}

export function enableCombatRules(turnState, enabled, seats = []) {
  if (typeof enabled !== 'boolean') return { ok: false, error: 'Choose whether combat rules are enabled.' }
  if (Boolean(turnState.rulesEnabled) === enabled) return { ok: false, error: 'Combat rules are already in that state.' }

  if (!enabled) clearMarkedDamage(seats)
  const inOpeningHandMulligan = turnState.gameStarted === true && turnState.mulliganWindowOpen === true
  const step = enabled
    ? (inOpeningHandMulligan || turnState.activeSeatId === null) ? null : 'precombatMain'
    : null
  return {
    ok: true,
    turnState: combatState({
      ...turnState,
      mulliganWindowOpen: inOpeningHandMulligan ? true : (enabled ? false : turnState.mulliganWindowOpen === true),
    }, enabled, step),
  }
}

export function beginTurn(seats, turnState, seatId) {
  if (!Number.isSafeInteger(seatId)) return turnState
  for (const controller of seats) {
    for (const card of controller.battlefieldCards ?? []) {
      delete card.cantAttackBlockUntilNextTurn
      delete card.activatedAbilitiesDisabledUntilNextTurn
      delete card.activatedAbilitiesDisabledTurnNumber
      delete card.temporaryActivatedAbilities
    }
  }
  if (!turnState.rulesEnabled) {
    return { ...turnState, turnNumber: 1, activeSeatId: seatId, damagedSeatIdsThisTurn: [], combatDamagedSeatIdsThisTurn: [] }
  }
  clearManaPools(seats, false, false, turnState)
  for (const seat of seats) {
    if (seat.id === seatId && seat.protectionFromEverything) {
      delete seat.protectionFromEverything
    }
    if (seat.memoryVesselRestriction?.controllerSeatId === seatId) {
      delete seat.memoryVesselRestriction
    }
  }
  const nextState = combatState({
    ...turnState,
    turnNumber: 1,
    activeSeatId: seatId,
    landPlayUsedThisTurn: false,
    landPlaysThisTurn: 0,
    additionalLandPlaysThisTurn: 0,
    landPlayedSeatIdsThisTurn: [],
    cardsEnteredOrChangedControlSinceOwnTurnStartBySeatId: {
      ...(turnState.cardsEnteredOrChangedControlSinceOwnTurnStartBySeatId ?? {}),
      [String(seatId)]: [],
    },
    handSizeAtTurnStartBySeatId: Object.fromEntries(seats.map((seat) => [
      String(seat.id), Array.isArray(seat.handCards) ? seat.handCards.length : 0,
    ])),
    energyPaidOrLostBySeatIdThisTurn: {},
    damagedSeatIdsThisTurn: [],
    combatDamagedSeatIdsThisTurn: [],
    damageDealtToSeatsThisTurn: {},
    graveyardTrackingTurnNumber: 1,
    cardsPutIntoGraveyardFromBattlefieldThisTurn: [],
    damageEquipmentCardIdsByTargetCardIdThisTurn: {},
    lifeLostSeatIdsThisTurn: [],
    lifeLostTotalThisTurn: 0,
    lifeChangedBySeatThisTurn: {},
    lifeGainedBySeatThisTurn: {},
    lifeLostBySeatThisTurn: {},
    spellCastSeatIdsThisTurn: [],
    instantSorceryCastSeatIdsThisTurn: [],
    noncreatureSpellCastSeatIdsThisTurn: [],
    noncreatureSpellCastCountsBySeatThisTurn: {},
    speedAdvancedSeatIdsThisTurn: [],
    spellCastCountThisTurn: 0,
    spellCastCountsBySeatThisTurn: {},
    spellsCastThisTurn: [],
    creaturesEnteredThisTurnBySeatId: {},
    nonlandPermanentsEnteredThisTurnBySeatId: {},
    artifactsEnteredThisTurnBySeatId: {},
    diceRolledThisTurnBySeatId: {},
    permanentsDiedThisTurn: 0,
    creaturesDiedThisTurn: 0,
    attackedCardIdsThisTurn: [],
    attackedCreatureEntriesThisTurn: [],
    boastedCardIdsThisTurn: [],
    gemstoneCavernsOpeningWindowOpen: true,
    provokeBlockRequirements: [],
    combatPhaseNumber: 0,
    additionalCombatPhasesPending: 0,
    additionalMainPhasesPending: 0,
    additionalCombatAfterPostcombat: false,
    additionalCombatReturnToMain: false,
    nonlandPermanentLeftBattlefieldThisTurn: false,
    spellWarpedThisTurn: false,
    pendingUntapEvents: [],
  }, true, 'untap')
  resetPlanarTurnState(nextState, seatId)
  untapSeat(seats, seats.find((seat) => seat.id === seatId), nextState)
  return nextState
}

export function advanceTurnWithCombat(seats, turnState, departingSeatId = null, options = {}) {
  if (!turnState.rulesEnabled) return advanceTurn(seats, turnState, departingSeatId)
  clearManaPools(seats, false, false, turnState)
  clearMarkedDamage(seats, turnState)
  const activeSeats = seats
    .filter((seat) => seat.resumeToken && seat.id !== departingSeatId && !seat.isEliminated)
    .sort((first, second) => first.id - second.id)
  const hasEliminatedPlayer = seats.some((seat) => seat.isEliminated)
  if (activeSeats.length === 0) {
    return combatState({
      turnNumber: 0,
      activeSeatId: null,
      gameOver: hasEliminatedPlayer,
      ...getNextTurnPlayerControlState(seats, turnState, null, 0),
    }, true, null)
  }
  if (activeSeats.length === 1 && hasEliminatedPlayer) {
    return combatState({
      turnNumber: turnState.turnNumber,
      activeSeatId: activeSeats[0].id,
      gameOver: true,
      winnerSeatId: activeSeats[0].id,
      ...getNextTurnPlayerControlState(seats, turnState, null, 0),
    }, true, null)
  }
  const activeSeatIds = new Set(activeSeats.map((seat) => seat.id))
  const skipsExtraTurns = seats.some((seat) => (seat.battlefieldCards ?? [])
    .some((card) => cardHasRule(card, 'skipsExtraTurns') === true))
  // Extra turns are paired with an id (null when none): the most recently created one is taken first (500.7).
  const extraTurnEntries = (skipsExtraTurns ? [] : turnState.extraTurnSeatIds ?? [])
    .map((seatId, index) => ({ seatId, id: turnState.extraTurnIds?.[index] ?? null }))
    .filter((entry) => activeSeatIds.has(entry.seatId)
      && !getPlayerStatics(seats, turnState, entry.seatId).skipExtraTurns)
  let startedExtraTurnId = null
  let tookExtraTurn = false
  const extraTurnQueue = { get length() { return extraTurnEntries.length }, shift() {
    const entry = extraTurnEntries.pop()
    startedExtraTurnId = entry?.id ?? null
    if (entry !== undefined) tookExtraTurn = true
    return entry?.seatId
  } }
  const skippedTurnSeatIds = (turnState.skippedTurnSeatIds ?? [])
    .filter((seatId) => activeSeatIds.has(seatId))
  const findNormalNextSeat = (seatId) => turnState.turnOrderReversed === true
    ? activeSeats.filter((seat) => seat.id < seatId).at(-1) ?? activeSeats.at(-1)
    : activeSeats.find((seat) => seat.id > seatId) ?? activeSeats[0]
  const nextSeatForTurn = () => {
    const queuedExtraTurnSeatId = extraTurnQueue.shift()
    return queuedExtraTurnSeatId !== undefined
      ? activeSeats.find((seat) => seat.id === queuedExtraTurnSeatId)
      : findNormalNextSeat(turnState.activeSeatId)
  }
  let nextSeat = nextSeatForTurn()
  let skippedTurns = 0
  while (nextSeat) {
    const skippedIndex = skippedTurnSeatIds.indexOf(nextSeat.id)
    if (skippedIndex < 0) break
    skippedTurnSeatIds.splice(skippedIndex, 1)
    skippedTurns += 1
    nextSeat = extraTurnQueue.length > 0
      ? activeSeats.find((seat) => seat.id === extraTurnQueue.shift())
      : findNormalNextSeat(nextSeat.id)
  }
  const skipUntapCard = nextSeat
    ? findTappedSkipTurnUntapCard(seats, turnState, nextSeat.id, options.declinedSkipCardIds, getCardSpell, hasLostAllAbilities)
    : null
  if (skipUntapCard) {
    const pendingTurnState = { ...turnState }
    const started = startProcedure(seats, pendingTurnState, {
      kind: 'beginTurnReplacement',
      controllerSeatId: nextSeat.id,
      sourceCardId: skipUntapCard.id,
      label: skipUntapCard.name,
      initialBindings: {
        skipTurnTargetSeatId: nextSeat.id,
        skipTurnCardId: skipUntapCard.id,
        declinedSkipCardIds: [...(options.declinedSkipCardIds ?? [])],
        departingSeatId,
      },
      program: beginTurnSkipUntapProgram(skipUntapCard),
    })
    if (started.status === 'waiting') return pendingTurnState
  }
  for (const seat of seats) {
    if (seat.memoryVesselRestriction?.controllerSeatId === nextSeat?.id) {
      delete seat.memoryVesselRestriction
    }
  }
  // The spells each player cast during the turn that ends, and whose turn it was.
  const previousTurnSpellCastCountsBySeatId = sanitizeSeatSpellCounts(turnState.spellCastCountsBySeatThisTurn)
  const previousTurnActiveSeatId = turnState.activeSeatId
  const endingSeat = seats.find((seat) => seat.id === turnState.activeSeatId)
  const endingTurnNumber = turnState.turnNumber
  expirePlayerEffects(turnState, endingSeat?.id, nextSeat?.id, activeSeats.map((seat) => seat.id))
  clearCombatDamageSinceLastTurnForSeat(turnState, endingSeat?.id)
  updateEndOfNextTurnGraveyardPermissions(seats, endingSeat?.id, endingTurnNumber, 'end')
  updateEndOfNextTurnGraveyardPermissions(seats, nextSeat?.id, endingTurnNumber + 1, 'begin')
  expireTurnEntryCounterGrants(turnState, nextSeat?.id)
  advanceNextTurnSkips(turnState, endingSeat?.id, nextSeat?.id)
  expireUntilEndOfNextTurnMarks(seats, turnState, endingSeat?.id)
  rollTurnCombatHistory(seats, turnState, endingSeat?.id)
  expireLastingMustAttackPlayer(seats, turnState, endingSeat?.id)
  for (const seat of seats) {
    for (const card of seat.battlefieldCards ?? []) {
      if (card.cantBeSacrificedThisTurn) delete card.cantBeSacrificedThisTurn
    }
  }
  for (const seat of seats) {
    for (const card of seat.exileCards ?? []) {
      const permission = card.landImpulsePermission
      if (!permission) continue
      const expiresAtTurnStart = permission.duration === 'beginningOfNextTurn'
        && nextSeat.id === (permission.expiresAtTurnSeatId ?? permission.controllerSeatId)
        && endingTurnNumber + 1 > permission.grantedAtTurnNumber
      const expiresAtTurnEnd = (permission.duration === 'endOfNextTurn' || permission.duration === 'duringYourNextTurn')
        && turnState.activeSeatId === (permission.expiresAtTurnSeatId ?? permission.controllerSeatId)
        && endingTurnNumber > permission.grantedAtTurnNumber
      const expiresAtCurrentTurnEnd = permission.duration === 'endOfCurrentTurn'
        && turnState.activeSeatId === (permission.expiresAtTurnSeatId ?? permission.controllerSeatId)
        && endingTurnNumber >= permission.grantedAtTurnNumber
      if (expiresAtTurnStart || expiresAtTurnEnd || expiresAtCurrentTurnEnd) {
        delete card.landImpulsePermission
      }
    }
  }
  for (const card of endingSeat?.battlefieldCards ?? []) {
    if (card.hallsMistAttackedThisTurn === true) {
      card.hallsMistAttackedLastTurn = true
      card.hallsMistAttackedControllerSeatId = endingSeat.id
    } else {
      delete card.hallsMistAttackedLastTurn
      delete card.hallsMistAttackedControllerSeatId
    }
    delete card.hallsMistAttackedThisTurn
  }
  const nextTurnsTakenBySeatId = { ...(turnState.turnsTakenBySeatId ?? {}) }
  if (Number.isSafeInteger(previousTurnActiveSeatId) && !Number.isSafeInteger(nextTurnsTakenBySeatId[previousTurnActiveSeatId])) {
    nextTurnsTakenBySeatId[previousTurnActiveSeatId] = 1
  }
  nextTurnsTakenBySeatId[nextSeat.id] = (nextTurnsTakenBySeatId[nextSeat.id] ?? 0) + 1
  // T2-B5 (CR 800.4j): if a player left the game, their "until your next turn" effects end when their next turn would have begun.
  const seatedOrder = seats
    .filter((seat) => seat.resumeToken)
    .sort((first, second) => (turnState.turnOrderReversed === true ? second.id - first.id : first.id - second.id))
    .map((seat) => seat.id)
  const liveSeatIds = new Set(seats.filter((seat) => seat.resumeToken && !seat.isEliminated).map((seat) => seat.id))
  const endingSeatId = turnState.activeSeatId
  const seatUntilNextTurnExpired = (seatId) => {
    if (!Number.isSafeInteger(seatId)) return false
    if (seatId === nextSeat.id) return true
    if (liveSeatIds.has(seatId)) return false
    if (endingSeatId === nextSeat.id) return true
    const endIdx = seatedOrder.indexOf(endingSeatId)
    const nextIdx = seatedOrder.indexOf(nextSeat.id)
    const targetIdx = seatedOrder.indexOf(seatId)
    if (endIdx === -1 || nextIdx === -1 || targetIdx === -1) return true
    return endIdx < nextIdx
      ? targetIdx > endIdx && targetIdx < nextIdx
      : targetIdx > endIdx || targetIdx < nextIdx
  }
  const nextPlayerControl = getNextTurnPlayerControlState(
    seats,
    turnState,
    nextSeat.id,
    turnState.turnNumber + 1 + skippedTurns,
  )
  // P6.3F (Emrakul, the Promised End): "After that turn, that player takes an extra turn."
  if (nextPlayerControl.controlledPlayerTurn?.extraTurnAfter === true) {
    extraTurnEntries.unshift({ seatId: nextPlayerControl.controlledPlayerTurn.targetSeatId, id: `emrakul-${turnState.turnNumber + 1}` })
  }
  const nextState = combatState({
    turnNumber: turnState.turnNumber + 1 + skippedTurns,
    activeSeatId: nextSeat.id,
    gameStarted: turnState.gameStarted === true,
    turnsTakenBySeatId: nextTurnsTakenBySeatId,
    // R1H: "if you (an opponent) lost life last turn": the turn that ends.
    lifeLostLastTurnBySeatId: { ...(turnState.lifeLostBySeatThisTurn ?? {}) },
    ...nextPlayerControl,
    gameOver: false,
    winnerSeatId: null,
    landPlayUsedThisTurn: false,
    landPlaysThisTurn: 0,
    additionalLandPlaysThisTurn: 0,
    landPlayedSeatIdsThisTurn: [],
    cardsEnteredOrChangedControlSinceOwnTurnStartBySeatId: {
      ...(turnState.cardsEnteredOrChangedControlSinceOwnTurnStartBySeatId ?? {}),
      [String(nextSeat.id)]: [],
    },
    ...(turnState?.[Symbol.for('mtg.p65aGameHistory')] ? { [Symbol.for('mtg.p65aGameHistory')]: turnState[Symbol.for('mtg.p65aGameHistory')] } : {}),
    ...(turnState?.[Symbol.for('mtg.p65f.state')] ? { [Symbol.for('mtg.p65f.state')]: turnState[Symbol.for('mtg.p65f.state')] } : {}),
    ...(turnState?.[Symbol.for('mtg.damageDealtBySeatThisGame')]
      ? { [Symbol.for('mtg.damageDealtBySeatThisGame')]: { ...turnState[Symbol.for('mtg.damageDealtBySeatThisGame')] } }
      : {}),
    ...(turnState?.[Symbol.for('mtg.combatDamageDealtBySeatThisGame')]
      ? { [Symbol.for('mtg.combatDamageDealtBySeatThisGame')]: { ...turnState[Symbol.for('mtg.combatDamageDealtBySeatThisGame')] } }
      : {}),
    ...(turnState?.[Symbol.for('mtg.damageReceivedBySeatThisGame')]
      ? { [Symbol.for('mtg.damageReceivedBySeatThisGame')]: { ...turnState[Symbol.for('mtg.damageReceivedBySeatThisGame')] } }
      : {}),
    ...(turnState?.[Symbol.for('mtg.playerGameStats')]
      ? { [Symbol.for('mtg.playerGameStats')]: turnState[Symbol.for('mtg.playerGameStats')] }
      : {}),
    damagedSeatIdsThisTurn: [],
    combatDamagedSeatIdsThisTurn: [],
    damageDealtToSeatsThisTurn: {},
    graveyardTrackingTurnNumber: turnState.turnNumber + 1 + skippedTurns,
    cardsPutIntoGraveyardFromBattlefieldThisTurn: [],
    damageEquipmentCardIdsByTargetCardIdThisTurn: {},
    lifeChangedBySeatThisTurn: {},
    lifeGainedBySeatThisTurn: {},
    lifeLostBySeatThisTurn: {},
    playerEffects: turnState.playerEffects ?? [],
    spellCastCountThisTurn: 0,
    spellCastCountsBySeatThisTurn: {},
    spellsCastThisTurn: [],
    instantSorceryCastSeatIdsThisTurn: [],
    noncreatureSpellCastSeatIdsThisTurn: [],
    noncreatureSpellCastCountsBySeatThisTurn: {},
    creaturesEnteredThisTurnBySeatId: {},
    nonlandPermanentsEnteredThisTurnBySeatId: {},
    artifactsEnteredThisTurnBySeatId: {},
    diceRolledThisTurnBySeatId: {},
    speedAdvancedSeatIdsThisTurn: [],
    previousTurnSpellCastCountsBySeatId,
    ...(Number.isSafeInteger(previousTurnActiveSeatId) ? { previousTurnActiveSeatId } : {}),
    spellCastingPermissions: (turnState.spellCastingPermissions ?? [])
      .filter((permission) => permission.duration === 'game'),
    dayNight: turnState.dayNight,
    provokeBlockRequirements: [],
    permanentsDiedThisTurn: 0,
    creaturesDiedThisTurn: 0,
    combatPhaseNumber: 0,
    additionalCombatPhasesPending: 0,
    additionalMainPhasesPending: 0,
    additionalCombatAfterPostcombat: false,
    additionalCombatReturnToMain: false,
    nonlandPermanentLeftBattlefieldThisTurn: false,
    spellWarpedThisTurn: false,
    pendingUntapEvents: [],
    paradigmSpells: turnState.paradigmSpells ?? [],
    extraTurnSeatIds: extraTurnEntries.map((entry) => entry.seatId),
    ...(extraTurnEntries.length ? { extraTurnIds: extraTurnEntries.map((entry) => entry.id) } : {}),
    ...(startedExtraTurnId ? { currentExtraTurnId: startedExtraTurnId } : {}),
    ...(tookExtraTurn ? { isExtraTurn: true } : {}),
    skippedTurnSeatIds,
    turnOrderReversed: turnState.turnOrderReversed === true,
    nextEffectTimestamp: Number.isSafeInteger(turnState.nextEffectTimestamp) ? turnState.nextEffectTimestamp : 1,
    delayedTriggers: turnState.delayedTriggers ?? [],
    // MY7: the monarch stays the monarch into the next turn (725.1).
    ...(Number.isSafeInteger(turnState.monarchSeatId) ? { monarchSeatId: turnState.monarchSeatId } : {}),
    // #401/#403: preserve Planechase & Subgame state across turn transitions.
    ...(turnState.planechaseEnabled === true ? {
      planechaseEnabled: true,
      planechaseSharedDeck: turnState.planechaseSharedDeck !== false,
      activePlanes: Array.isArray(turnState.activePlanes) ? turnState.activePlanes : [],
      planarDeck: Array.isArray(turnState.planarDeck) ? turnState.planarDeck : [],
      planarControllerSeatId: turnState.planarControllerSeatId ?? nextSeat.id,
      planarDieRollsThisTurn: 0,
      lastPlanarDieRoll: turnState.lastPlanarDieRoll ?? null,
      ...(turnState.phenomenonAwaitingPlaneswalk === true ? { phenomenonAwaitingPlaneswalk: true } : {}),
    } : {}),
    ...(Array.isArray(turnState.subgameStack) && turnState.subgameStack.length > 0
      ? { subgameStack: turnState.subgameStack } : {}),
    ...(Number.isSafeInteger(turnState.subgamesPlayedThisMatch) && turnState.subgamesPlayedThisMatch > 0
      ? { subgamesPlayedThisMatch: turnState.subgamesPlayedThisMatch } : {}),
    continuousEffects: (turnState.continuousEffects ?? []).filter((effect) =>
      effect.duration !== 'untilControllerNextTurn'
      || !seatUntilNextTurnExpired(effect.expiresForSeatId)
      || !Number.isSafeInteger(effect.grantedAtTurnNumber)
      || effect.grantedAtTurnNumber > endingTurnNumber),
    replacementEffects: (turnState.replacementEffects ?? []).filter((effect) =>
      effect.duration !== 'untilControllerNextTurn'
      || !seatUntilNextTurnExpired(effect.expiresForSeatId)
      || !Number.isSafeInteger(effect.grantedAtTurnNumber)
      || effect.grantedAtTurnNumber > endingTurnNumber),
  }, true, 'untap')
  // P6.5A: preserve cross-turn history and record the ending seat's turn end (Ephara, Premature Burial, Wiitigo).
  if (turnState?.[Symbol.for('mtg.p65aGameHistory')]) {
    Object.defineProperty(nextState, Symbol.for('mtg.p65aGameHistory'), {
      value: turnState[Symbol.for('mtg.p65aGameHistory')],
      enumerable: true,
      configurable: true,
      writable: true,
    })
  }
  for (const sym of [Symbol.for('mtg.p65f.state'), Symbol.for('mtg.gameCastHistory'), Symbol.for('mtg.gameFirstSpellId')]) {
    if (turnState?.[sym]) {
      Object.defineProperty(nextState, sym, {
        value: turnState[sym],
        enumerable: true,
        configurable: true,
        writable: true,
      })
    }
  }
  const extraTurnsBegunSym = Symbol.for('mtg.extraTurnsBegunSeatIds')
  const prevExtraTurnsBegun = Array.isArray(turnState?.[extraTurnsBegunSym]) ? turnState[extraTurnsBegunSym] : []
  if (tookExtraTurn || prevExtraTurnsBegun.length > 0) {
    const updatedBegun = tookExtraTurn && nextSeat && !prevExtraTurnsBegun.includes(nextSeat.id)
      ? [...prevExtraTurnsBegun, nextSeat.id]
      : [...prevExtraTurnsBegun]
    Object.defineProperty(nextState, extraTurnsBegunSym, {
      value: updatedBegun,
      enumerable: true,
      configurable: true,
      writable: true,
    })
  }
  if (nextSeat) noteP65fTurnBegan(nextState, nextSeat.id)
  noteSeatTurnEnded(nextState, turnState.activeSeatId)
  for (const controller of seats) {
    for (const card of controller.battlefieldCards ?? []) {
      if (!Array.isArray(card.goadedBySeatIds)) continue
      card.goadedBySeatIds = card.goadedBySeatIds.filter((seatId) => !seatUntilNextTurnExpired(seatId))
      if (card.goadedBySeatIds.length === 0) delete card.goadedBySeatIds
    }
  }
  for (const controller of seats) {
    for (const card of controller.battlefieldCards ?? []) {
      const restriction = card.cantAttackBlockUntilNextTurn
        ?? card.activatedAbilitiesDisabledUntilNextTurn
      if (seatUntilNextTurnExpired(restriction?.controllerSeatId)
        && nextState.turnNumber > restriction.turnNumber) {
        delete card.cantAttackBlockUntilNextTurn
        delete card.activatedAbilitiesDisabledUntilNextTurn
      }
      if (card.activatedAbilitiesDisabledTurnNumber < nextState.turnNumber) {
        delete card.activatedAbilitiesDisabledTurnNumber
      }
      // BC1: copies "until your next turn".
      expireCopyLayers(card, (until) => until.seatId === nextSeat.id)
      if (Array.isArray(card.temporaryActivatedAbilities)) {
        card.temporaryActivatedAbilities = card.temporaryActivatedAbilities.filter((entry) =>
          entry.permanentFromAugment === true || entry.grantedAtTurnNumber >= nextState.turnNumber)
        if (card.temporaryActivatedAbilities.length === 0) delete card.temporaryActivatedAbilities
      }
    }
  }
  resetPlanarTurnState(nextState, nextSeat.id)
  untapSeat(seats, nextSeat, nextState)
  return nextState
}
