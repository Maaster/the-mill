import { attackedKey } from '../../shared/attacked-key.ts'
import { TURN_STEPS } from '../combat-rules.mjs'
import { sanitizeSpellsCastThisTurn } from '../engine/cast-history.mjs'
import { TURN_HISTORY_EVENTS, TURN_HISTORY_LIMIT } from '../engine/turn-history.mjs'
import { sanitizeRulesRuntimeState } from '../rules-engine.mjs'

function sanitizeSavedTurnHistory(raw, seats) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  if (!Number.isSafeInteger(raw.turnNumber) || raw.turnNumber < 0 || raw.turnNumber > 100000) return null
  if (!Array.isArray(raw.entries)) return null
  const seatIdSet = new Set((seats ?? []).map((s) => s.id))
  const entries = raw.entries
    .filter((e) => e && typeof e === 'object' && !Array.isArray(e)
      && TURN_HISTORY_EVENTS.includes(e.event)
      && Number.isSafeInteger(e.seatId)
      && (e.seatId === 0 || seatIdSet.has(e.seatId)))
    .slice(0, TURN_HISTORY_LIMIT)
    .map((e) => {
      const entry = {
        event: e.event,
        seatId: e.seatId,
        ...(typeof e.cardId === 'string' ? { cardId: e.cardId.slice(0, 64) } : {}),
        ...(typeof e.name === 'string' ? { name: e.name.slice(0, 200) } : {}),
        ...(typeof e.typeLine === 'string' ? { typeLine: e.typeLine.slice(0, 300) } : {}),
        ...(Array.isArray(e.colors)
          ? { colors: e.colors.map((c) => String(c).toUpperCase()).filter((c) => /^[WUBRG]$/.test(c)) }
          : {}),
        ...(typeof e.isToken === 'boolean' ? { isToken: e.isToken } : {}),
        ...(e.faceDown === true ? { faceDown: true } : {}),
        ...(Number.isSafeInteger(e.ownerSeatId) ? { ownerSeatId: e.ownerSeatId } : {}),
        ...(Number.isSafeInteger(e.manaValue) ? { manaValue: e.manaValue } : {}),
        ...(Number.isSafeInteger(e.power) ? { power: e.power } : {}),
        ...(e.modified === true ? { modified: true } : {}),
        ...(e.fromSpellCopy === true ? { fromSpellCopy: true } : {}),
        ...(Number.isSafeInteger(e.amount) && e.amount > 0 ? { amount: Math.min(10000, e.amount) } : {}),
        ...(typeof e.counterType === 'string' ? { counterType: e.counterType.slice(0, 40) } : {}),
        ...(Number.isSafeInteger(e.putBySeatId) ? { putBySeatId: e.putBySeatId } : {}),
      }
      if (Array.isArray(e.keywords) && e.keywords.length > 0) {
        const kw = e.keywords.filter((k) => typeof k === 'string').map((k) => k.slice(0, 80)).slice(0, 40)
        if (kw.length > 0) Object.defineProperty(entry, 'keywords', { value: kw, enumerable: false, configurable: true })
      }
      if (typeof e.from === 'string' && e.from.length <= 40) {
        Object.defineProperty(entry, 'from', { value: e.from, enumerable: false, configurable: true })
      }
      return entry
    })
  return { turnNumber: raw.turnNumber, entries }
}

export function buildNormalizedTurnState(overrides = {}) {
  return {
    turnNumber: 0,
    activeSeatId: null,
    gameStarted: false,
    mulliganWindowOpen: true,
    rulesEnabled: false,
    step: null,
    attackers: [],
    blockers: [],
    damageResolved: false,
    prioritySeatId: null,
    passedPrioritySeatIds: [],
    landPlayUsedThisTurn: false,
    landPlaysThisTurn: 0,
    additionalLandPlaysThisTurn: 0,
    landPlayedSeatIdsThisTurn: [],
    damagedSeatIdsThisTurn: [],
    combatDamagedSeatIdsThisTurn: [],
    damageDealtToSeatsThisTurn: {},
    lifeLostSeatIdsThisTurn: [],
    lifeLostTotalThisTurn: 0,
    spellCastSeatIdsThisTurn: [],
    instantSorceryCastSeatIdsThisTurn: [],
    noncreatureSpellCastSeatIdsThisTurn: [],
    speedAdvancedSeatIdsThisTurn: [],
    spellCastCountThisTurn: 0,
    spellCastCountsBySeatThisTurn: {},
    previousTurnSpellCastCountsBySeatId: {},
    dayNight: null,
    provokeBlockRequirements: [],
    permanentsDiedThisTurn: 0,
    creaturesDiedThisTurn: 0,
    attackedCardIdsThisTurn: [],
    attackedCreatureEntriesThisTurn: [],
    boastedCardIdsThisTurn: [],
    combatDamageSeatIdsThisTurn: [],
    prowlDamageThisTurn: [],
    unblockedAttackerSeatIdsThisTurn: [],
    firstDrawSeatIdsThisTurn: [],
    discardedCardIdsThisTurn: [],
    creatureSubtypeEntriesThisTurn: [],
    gameOver: false,
    winnerSeatId: null,
    ...overrides,
  }
}

export function sanitizePlanechaseAndSubgameTurnState(savedTurnState, seats) {
  const seatIds = new Set((seats ?? []).map((s) => s.id))
  const out = {}
  if (savedTurnState?.planechaseEnabled === true) {
    out.planechaseEnabled = true
    out.planechaseSharedDeck = savedTurnState.planechaseSharedDeck !== false
    out.activePlanes = Array.isArray(savedTurnState.activePlanes)
      ? savedTurnState.activePlanes.filter((p) => p && typeof p === 'object' && typeof p.id === 'string').slice(0, 20)
      : []
    out.planarDeck = Array.isArray(savedTurnState.planarDeck)
      ? savedTurnState.planarDeck.filter((p) => p && typeof p === 'object' && typeof p.id === 'string').slice(0, 300)
      : []
    out.planarControllerSeatId = Number.isSafeInteger(savedTurnState.planarControllerSeatId)
      && seatIds.has(savedTurnState.planarControllerSeatId)
      ? savedTurnState.planarControllerSeatId
      : null
    out.planarDieRollsThisTurn = Number.isSafeInteger(savedTurnState.planarDieRollsThisTurn)
      && savedTurnState.planarDieRollsThisTurn >= 0
      ? Math.min(1000, savedTurnState.planarDieRollsThisTurn)
      : 0
    if (savedTurnState.lastPlanarDieRoll && typeof savedTurnState.lastPlanarDieRoll === 'object') {
      const r = savedTurnState.lastPlanarDieRoll
      if (typeof r.face === 'string') {
        out.lastPlanarDieRoll = {
          seatId: Number.isSafeInteger(r.seatId) ? r.seatId : null,
          face: r.face,
          rolledFaces: Array.isArray(r.rolledFaces) ? r.rolledFaces.filter((f) => typeof f === 'string').slice(0, 20) : [r.face],
          ignoredFaces: Array.isArray(r.ignoredFaces) ? r.ignoredFaces.filter((f) => typeof f === 'string').slice(0, 20) : [],
          rollNumber: Number.isSafeInteger(r.rollNumber) ? Math.max(0, r.rollNumber) : 0,
          isSpecialAction: r.isSpecialAction === true,
        }
      }
    }
    if (savedTurnState.phenomenonAwaitingPlaneswalk === true) {
      out.phenomenonAwaitingPlaneswalk = true
    }
  }
  if (Array.isArray(savedTurnState?.subgameStack) && savedTurnState.subgameStack.length > 0) {
    out.subgameStack = savedTurnState.subgameStack
      .filter((frame) => frame && typeof frame === 'object' && typeof frame.id === 'string' && Array.isArray(frame.parentSeats))
      .slice(0, 10)
  }
  if (Number.isSafeInteger(savedTurnState?.subgamesPlayedThisMatch) && savedTurnState.subgamesPlayedThisMatch > 0) {
    out.subgamesPlayedThisMatch = Math.min(1000, savedTurnState.subgamesPlayedThisMatch)
  }
  return out
}

export function hydrateSavedTurnState(savedTurnState, seats) {
  const rulesRuntimeState = sanitizeRulesRuntimeState(savedTurnState)
  if (rulesRuntimeState.monarchSeatId !== undefined
    && !seats.some((seat) => seat.id === rulesRuntimeState.monarchSeatId && !seat.isEliminated)) {
    delete rulesRuntimeState.monarchSeatId
  }
  const hasPendingLandcycling = seats.some((seat) => seat.pendingLandcycling)
  const hasPendingKeywordChoice = Boolean(rulesRuntimeState.pendingKeywordChoice)
  const occupiedSeats = seats
    .filter((seat) => seat.resumeToken && !seat.isEliminated)
    .sort((first, second) => first.id - second.id)
  const sanitizeSeatIds = (value) => Array.isArray(value)
    ? [...new Set(value.filter((id) => Number.isSafeInteger(id) && seats.some((seat) => seat.id === id)))]
    : []
  const sanitizeSeatSpellCounts = (value) => value && typeof value === 'object' && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value).flatMap(([seatId, count]) =>
      Number.isSafeInteger(Number(seatId))
        && seats.some((seat) => seat.id === Number(seatId))
        && Number.isSafeInteger(count) && count >= 0
        ? [[Number(seatId), Math.min(10000, count)]]
        : []))
    : {}
  const spellCastCountsBySeatThisTurn =
    sanitizeSeatSpellCounts(savedTurnState?.spellCastCountsBySeatThisTurn)
  const previousTurnSpellCastCountsBySeatId =
    sanitizeSeatSpellCounts(savedTurnState?.previousTurnSpellCastCountsBySeatId)
  const dayNight = savedTurnState?.dayNight === 'day' || savedTurnState?.dayNight === 'night'
    ? savedTurnState.dayNight
    : null
  const provokeBlockRequirements = Array.isArray(savedTurnState?.provokeBlockRequirements)
    ? savedTurnState.provokeBlockRequirements.filter((item) =>
      typeof item?.attackerCardId === 'string' && item.attackerCardId.length <= 64
      && typeof item.blockerCardId === 'string' && item.blockerCardId.length <= 64
      && Number.isSafeInteger(item.defendingSeatId)
      && seats.some((seat) => seat.id === item.defendingSeatId))
      .slice(-100)
    : []
  const damagedSeatIdsThisTurn = sanitizeSeatIds(savedTurnState?.damagedSeatIdsThisTurn)
  const combatDamagedSeatIdsThisTurn = sanitizeSeatIds(savedTurnState?.combatDamagedSeatIdsThisTurn)
  const damageDealtToSeatsThisTurn = Object.fromEntries(
    Object.entries(savedTurnState?.damageDealtToSeatsThisTurn ?? {})
      .filter(([seatId, amount]) => Number.isSafeInteger(Number(seatId))
        && seats.some((seat) => seat.id === Number(seatId))
        && Number.isSafeInteger(amount) && amount >= 0 && amount <= 100000)
      .map(([seatId, amount]) => [Number(seatId), amount]),
  )
  const damageEquipmentCardIdsByTargetCardIdThisTurn = Object.fromEntries(
    Object.entries(savedTurnState?.damageEquipmentCardIdsByTargetCardIdThisTurn ?? {})
      .filter(([targetCardId, equipmentCardIds]) => typeof targetCardId === 'string'
        && targetCardId.length <= 64 && Array.isArray(equipmentCardIds))
      .map(([targetCardId, equipmentCardIds]) => [
        targetCardId,
        [...new Set(equipmentCardIds.filter((cardId) =>
          typeof cardId === 'string' && cardId.length <= 64))].slice(-100),
      ])
      .slice(-1000),
  )
  const lifeLostSeatIdsThisTurn = sanitizeSeatIds(savedTurnState?.lifeLostSeatIdsThisTurn)
  const lifeLostTotalThisTurn = Number.isSafeInteger(savedTurnState?.lifeLostTotalThisTurn)
    ? Math.max(0, Math.min(100000, savedTurnState.lifeLostTotalThisTurn)) : 0
  const spellCastSeatIdsThisTurn = sanitizeSeatIds(savedTurnState?.spellCastSeatIdsThisTurn)
  const instantSorceryCastSeatIdsThisTurn = sanitizeSeatIds(savedTurnState?.instantSorceryCastSeatIdsThisTurn)
  const noncreatureSpellCastSeatIdsThisTurn = sanitizeSeatIds(savedTurnState?.noncreatureSpellCastSeatIdsThisTurn)
  const landPlayedSeatIdsThisTurn = sanitizeSeatIds(savedTurnState?.landPlayedSeatIdsThisTurn)
  const speedAdvancedSeatIdsThisTurn = sanitizeSeatIds(savedTurnState?.speedAdvancedSeatIdsThisTurn)
  const spellCastCountThisTurn = Number.isSafeInteger(savedTurnState?.spellCastCountThisTurn)
    ? Math.max(0, Math.min(10000, savedTurnState.spellCastCountThisTurn))
    : 0
  const permanentsDiedThisTurn = Number.isSafeInteger(savedTurnState?.permanentsDiedThisTurn)
    ? Math.max(0, Math.min(10000, savedTurnState.permanentsDiedThisTurn))
    : 0
  const creaturesDiedThisTurn = Number.isSafeInteger(savedTurnState?.creaturesDiedThisTurn)
    ? Math.max(0, Math.min(10000, savedTurnState.creaturesDiedThisTurn))
    : 0
  const battlefieldCardIds = new Set(seats.flatMap((seat) =>
    (seat.battlefieldCards ?? []).map((card) => card.id)))
  const trackedCardIds = (value) => Array.isArray(value)
    ? [...new Set(value.filter((id) => typeof id === 'string'
      && id.length <= 64 && battlefieldCardIds.has(id)))]
    : []
  const battlefieldKeys = new Set(seats.flatMap((seat) => (seat.battlefieldCards ?? []).map(attackedKey)))
  const attackedCardIdsThisTurn = Array.isArray(savedTurnState?.attackedCardIdsThisTurn)
    ? [...new Set(savedTurnState.attackedCardIdsThisTurn.filter((key) => battlefieldKeys.has(key)))] : []
  const attackedCreatureEntriesThisTurn = Array.isArray(savedTurnState?.attackedCreatureEntriesThisTurn)
    ? savedTurnState.attackedCreatureEntriesThisTurn
      .filter((entry) => typeof entry?.cardId === 'string'
        && entry.cardId.length <= 64 && Number.isSafeInteger(entry.seatId)
        && seats.some((seat) => seat.id === entry.seatId))
      .slice(-200)
      .map((entry) => ({ cardId: entry.cardId, seatId: entry.seatId }))
    : []
  const boastedCardIdsThisTurn = trackedCardIds(savedTurnState?.boastedCardIdsThisTurn)
  const combatDamageSeatIdsThisTurn = sanitizeSeatIds(savedTurnState?.combatDamageSeatIdsThisTurn)
  const prowlDamageThisTurn = Array.isArray(savedTurnState?.prowlDamageThisTurn)
    ? savedTurnState.prowlDamageThisTurn.filter((entry) =>
      Number.isSafeInteger(entry?.seatId)
      && seats.some((seat) => seat.id === entry.seatId)
      && Array.isArray(entry.subtypes)
      && entry.subtypes.length <= 100
      && entry.subtypes.every((subtype) => typeof subtype === 'string' && subtype.length <= 64)
      && typeof entry.changeling === 'boolean')
      .slice(-200)
      .map((entry) => structuredClone(entry))
    : []
  const unblockedAttackerSeatIdsThisTurn = sanitizeSeatIds(savedTurnState?.unblockedAttackerSeatIdsThisTurn)
  const firstDrawSeatIdsThisTurn = sanitizeSeatIds(savedTurnState?.firstDrawSeatIdsThisTurn)
  const discardedCardIdsThisTurn = Array.isArray(savedTurnState?.discardedCardIdsThisTurn)
    ? [...new Set(savedTurnState.discardedCardIdsThisTurn.filter((id) =>
      typeof id === 'string' && id.length > 0 && id.length <= 64))].slice(-500)
    : []
  const creatureSubtypeEntriesThisTurn = Array.isArray(savedTurnState?.creatureSubtypeEntriesThisTurn)
    ? savedTurnState.creatureSubtypeEntriesThisTurn.filter((entry) =>
      Number.isSafeInteger(entry?.seatId)
      && seats.some((seat) => seat.id === entry.seatId)
      && Array.isArray(entry.subtypes)
      && entry.subtypes.length <= 4
      && entry.subtypes.every((subtype) =>
        ['Bird', 'Frog', 'Otter', 'Rat'].includes(subtype)))
      .slice(-1000)
      .map((entry) => ({ seatId: entry.seatId, subtypes: [...new Set(entry.subtypes)] }))
    : []
  const creaturesEnteredThisTurnBySeatId = Object.fromEntries(
    Object.entries(savedTurnState?.creaturesEnteredThisTurnBySeatId ?? {})
      .filter(([seatId, count]) => seats.some((seat) => seat.id === Number(seatId))
        && Number.isSafeInteger(count) && count >= 0 && count <= 10000)
      .map(([seatId, count]) => [Number(seatId), count]),
  )
  const nonlandPermanentsEnteredThisTurnBySeatId = Object.fromEntries(
    Object.entries(savedTurnState?.nonlandPermanentsEnteredThisTurnBySeatId ?? {})
      .filter(([seatId, count]) => seats.some((seat) => seat.id === Number(seatId))
        && Number.isSafeInteger(count) && count >= 0 && count <= 10000)
      .map(([seatId, count]) => [Number(seatId), count]),
  )
  const artifactsEnteredThisTurnBySeatId = sanitizeSeatSpellCounts(savedTurnState?.artifactsEnteredThisTurnBySeatId)
  const noncreatureSpellCastCountsBySeatThisTurn =
    sanitizeSeatSpellCounts(savedTurnState?.noncreatureSpellCastCountsBySeatThisTurn)
  const cardsDrawnThisTurnBySeatId = sanitizeSeatSpellCounts(savedTurnState?.cardsDrawnThisTurnBySeatId)
  const dilemmasFacedThisTurnBySeatId = sanitizeSeatSpellCounts(savedTurnState?.dilemmasFacedThisTurnBySeatId)
  const spellsCastThisTurn = sanitizeSpellsCastThisTurn(savedTurnState?.spellsCastThisTurn)
    .filter((entry) => seats.some((seat) => seat.id === entry.seatId))
  const sanitizeSeatTurnNumbers = (value) => value && typeof value === 'object' && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value).flatMap(([seatId, turnNum]) =>
      Number.isSafeInteger(Number(seatId))
        && seats.some((seat) => seat.id === Number(seatId))
        && Number.isSafeInteger(turnNum) && turnNum >= 0 && turnNum <= 100000
        ? [[Number(seatId), turnNum]]
        : []))
    : {}
  const crimeCommittedTurnBySeatId = sanitizeSeatTurnNumbers(savedTurnState?.crimeCommittedTurnBySeatId)
  const permanentLeftBattlefieldTurnBySeatId =
    sanitizeSeatTurnNumbers(savedTurnState?.permanentLeftBattlefieldTurnBySeatId)
  const scriedOrSurveilledTurnBySeatId = sanitizeSeatTurnNumbers(savedTurnState?.scriedOrSurveilledTurnBySeatId)
  const cardLeftOwnGraveyardThisTurnBySeatId =
    sanitizeSeatTurnNumbers(savedTurnState?.cardLeftOwnGraveyardThisTurnBySeatId)
  const creatureCardIntoGraveyardTurnBySeatId =
    sanitizeSeatTurnNumbers(savedTurnState?.creatureCardIntoGraveyardTurnBySeatId)
  const descendedTurnBySeatId = sanitizeSeatTurnNumbers(savedTurnState?.descendedTurnBySeatId)
  const blockedCardIdsThisTurn = trackedCardIds(savedTurnState?.blockedCardIdsThisTurn)
  const combatPhaseNumber = Number.isSafeInteger(savedTurnState?.combatPhaseNumber)
    && savedTurnState.combatPhaseNumber > 0
    ? Math.min(100, savedTurnState.combatPhaseNumber)
    : 0
  const additionalCombatPhasesPending = Number.isSafeInteger(savedTurnState?.additionalCombatPhasesPending)
    && savedTurnState.additionalCombatPhasesPending > 0
    ? Math.min(20, savedTurnState.additionalCombatPhasesPending)
    : 0
  const nonlandPermanentLeftBattlefieldThisTurn = savedTurnState?.nonlandPermanentLeftBattlefieldThisTurn === true
  const spellWarpedThisTurn = savedTurnState?.spellWarpedThisTurn === true
  const isExtraTurn = savedTurnState?.isExtraTurn === true
  const additionalMainPhasesPending = Number.isSafeInteger(savedTurnState?.additionalMainPhasesPending)
    && savedTurnState.additionalMainPhasesPending > 0
    ? Math.min(20, savedTurnState.additionalMainPhasesPending)
    : 0
  const additionalCombatAfterPostcombat = savedTurnState?.additionalCombatAfterPostcombat === true
  const additionalCombatReturnToMain = savedTurnState?.additionalCombatReturnToMain === true
  const turnHistory = sanitizeSavedTurnHistory(savedTurnState?.turnHistory, seats)
  const sanitizeStringCardIdList = (value, maxLen = 1000) => Array.isArray(value)
    ? [...new Set(value.filter((id) => typeof id === 'string' && id.length > 0 && id.length <= 64))].slice(-maxLen)
    : []
  const sanitizeSeatCardIdLists = (value) => value && typeof value === 'object' && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value).flatMap(([seatId, list]) =>
      Number.isSafeInteger(Number(seatId))
        && seats.some((seat) => seat.id === Number(seatId))
        && Array.isArray(list)
        ? [[String(Number(seatId)), sanitizeStringCardIdList(list, 1000)]]
        : []))
    : {}
  const sanitizeSeatSignedDeltas = (value) => value && typeof value === 'object' && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value).flatMap(([seatId, delta]) => {
      if (!Number.isSafeInteger(Number(seatId)) || !seats.some((seat) => seat.id === Number(seatId))) return []
      if (typeof delta === 'boolean') return [[Number(seatId), delta]]
      if (Number.isSafeInteger(delta) && Math.abs(delta) <= 1000000) return [[Number(seatId), delta]]
      return []
    }))
    : {}
  const lifeGainedBySeatThisTurn = sanitizeSeatSpellCounts(savedTurnState?.lifeGainedBySeatThisTurn)
  const lifeLostBySeatThisTurn = sanitizeSeatSpellCounts(savedTurnState?.lifeLostBySeatThisTurn)
  const lifeLostLastTurnBySeatId = sanitizeSeatSpellCounts(savedTurnState?.lifeLostLastTurnBySeatId)
  const lifeChangedBySeatThisTurn = sanitizeSeatSignedDeltas(savedTurnState?.lifeChangedBySeatThisTurn)
  const tokensCreatedThisTurnBySeatId = sanitizeSeatTurnNumbers(savedTurnState?.tokensCreatedThisTurnBySeatId)
  const permanentsSacrificedThisTurnBySeatId =
    sanitizeSeatTurnNumbers(savedTurnState?.permanentsSacrificedThisTurnBySeatId)
  const artifactsSacrificedThisTurnBySeatId =
    sanitizeSeatTurnNumbers(savedTurnState?.artifactsSacrificedThisTurnBySeatId)
  const surveilTurnNumberBySeatId = sanitizeSeatTurnNumbers(savedTurnState?.surveilTurnNumberBySeatId)
  const turnsTakenBySeatId = sanitizeSeatSpellCounts(savedTurnState?.turnsTakenBySeatId)
  const diceRolledThisTurnBySeatId = sanitizeSeatSpellCounts(savedTurnState?.diceRolledThisTurnBySeatId)
  const energyPaidOrLostBySeatIdThisTurn = sanitizeSeatSpellCounts(savedTurnState?.energyPaidOrLostBySeatIdThisTurn)
  const noncombatDamagedSeatsThisTurn = sanitizeSeatIds(savedTurnState?.noncombatDamagedSeatsThisTurn)
  const controlContinuityTurnNumber = Number.isSafeInteger(savedTurnState?.controlContinuityTurnNumber)
    && savedTurnState.controlContinuityTurnNumber >= 0
    ? savedTurnState.controlContinuityTurnNumber
    : null
  const cardsEnteredOrChangedControlThisTurn =
    sanitizeStringCardIdList(savedTurnState?.cardsEnteredOrChangedControlThisTurn, 1000)
  const cardsEnteredOrChangedControlSinceOwnTurnStartBySeatId =
    sanitizeSeatCardIdLists(savedTurnState?.cardsEnteredOrChangedControlSinceOwnTurnStartBySeatId)
  const attackCountsThisTurn = Number.isSafeInteger(savedTurnState?.attackCountsThisTurn?.turnNumber)
    && savedTurnState.attackCountsThisTurn.turnNumber >= 0
    && savedTurnState.attackCountsThisTurn.byCardId
    && typeof savedTurnState.attackCountsThisTurn.byCardId === 'object'
    && !Array.isArray(savedTurnState.attackCountsThisTurn.byCardId)
    ? {
      turnNumber: savedTurnState.attackCountsThisTurn.turnNumber,
      byCardId: Object.fromEntries(
        Object.entries(savedTurnState.attackCountsThisTurn.byCardId)
          .filter(([cardId, count]) => typeof cardId === 'string' && cardId.length <= 64
            && Number.isSafeInteger(count) && count > 0)
          .slice(0, 1000)
          .map(([cardId, count]) => [cardId, Math.min(1000, count)]),
      ),
    }
    : null
  const drawStepFirstDrawTurnNumber = Number.isSafeInteger(savedTurnState?.drawStepFirstDrawTurnNumber)
    && savedTurnState.drawStepFirstDrawTurnNumber >= 0
    ? savedTurnState.drawStepFirstDrawTurnNumber
    : null
  const lastCardDrawnThisTurnBySeatId = savedTurnState?.lastCardDrawnThisTurnBySeatId
    && typeof savedTurnState.lastCardDrawnThisTurnBySeatId === 'object'
    && !Array.isArray(savedTurnState.lastCardDrawnThisTurnBySeatId)
    ? Object.fromEntries(Object.entries(savedTurnState.lastCardDrawnThisTurnBySeatId).flatMap(([seatId, rec]) =>
      Number.isSafeInteger(Number(seatId))
        && seats.some((seat) => seat.id === Number(seatId))
        && typeof rec?.cardId === 'string' && rec.cardId.length <= 64
        && Number.isSafeInteger(rec?.turnNumber) && rec.turnNumber >= 0
        ? [[Number(seatId), { cardId: rec.cardId, turnNumber: rec.turnNumber }]]
        : []))
    : {}
  const damageTrackingTurnNumber = Number.isSafeInteger(savedTurnState?.damageTrackingTurnNumber)
    && savedTurnState.damageTrackingTurnNumber >= 0
    ? savedTurnState.damageTrackingTurnNumber
    : null
  const damageSourceCardIdsBySeatThisTurn =
    sanitizeSeatCardIdLists(savedTurnState?.damageSourceCardIdsBySeatThisTurn)
  const damageSourceCardIdsByCardThisTurn = savedTurnState?.damageSourceCardIdsByCardThisTurn
    && typeof savedTurnState.damageSourceCardIdsByCardThisTurn === 'object'
    && !Array.isArray(savedTurnState.damageSourceCardIdsByCardThisTurn)
    ? Object.fromEntries(Object.entries(savedTurnState.damageSourceCardIdsByCardThisTurn)
      .filter(([targetId, list]) => typeof targetId === 'string' && targetId.length <= 64 && Array.isArray(list))
      .slice(0, 1000)
      .map(([targetId, list]) => [targetId, sanitizeStringCardIdList(list, 100)]))
    : {}
  const sourceDamageTrackingTurnNumber = Number.isSafeInteger(savedTurnState?.sourceDamageTrackingTurnNumber)
    && savedTurnState.sourceDamageTrackingTurnNumber >= 0
    ? savedTurnState.sourceDamageTrackingTurnNumber
    : null
  const damageDealtBySourceThisTurn = savedTurnState?.damageDealtBySourceThisTurn
    && typeof savedTurnState.damageDealtBySourceThisTurn === 'object'
    && !Array.isArray(savedTurnState.damageDealtBySourceThisTurn)
    ? Object.fromEntries(Object.entries(savedTurnState.damageDealtBySourceThisTurn)
      .filter(([cardId, amt]) => typeof cardId === 'string' && cardId.length <= 64
        && Number.isSafeInteger(amt) && amt > 0)
      .slice(0, 1000)
      .map(([cardId, amt]) => [cardId, Math.min(1000000, amt)]))
    : {}
  const damageDealtBySourceToSeatThisTurn = savedTurnState?.damageDealtBySourceToSeatThisTurn
    && typeof savedTurnState.damageDealtBySourceToSeatThisTurn === 'object'
    && !Array.isArray(savedTurnState.damageDealtBySourceToSeatThisTurn)
    ? Object.fromEntries(Object.entries(savedTurnState.damageDealtBySourceToSeatThisTurn)
      .filter(([cardId, perSeat]) => typeof cardId === 'string' && cardId.length <= 64
        && perSeat && typeof perSeat === 'object' && !Array.isArray(perSeat))
      .slice(0, 1000)
      .map(([cardId, perSeat]) => [cardId, sanitizeSeatSpellCounts(perSeat)]))
    : {}
  const graveyardAnyTrackingTurnNumber = Number.isSafeInteger(savedTurnState?.graveyardAnyTrackingTurnNumber)
    && savedTurnState.graveyardAnyTrackingTurnNumber >= 0
    ? savedTurnState.graveyardAnyTrackingTurnNumber
    : null
  const cardsPutIntoGraveyardThisTurn =
    sanitizeStringCardIdList(savedTurnState?.cardsPutIntoGraveyardThisTurn, 1000)
  const playedFromExileThisTurn = Number.isSafeInteger(savedTurnState?.playedFromExileThisTurn?.turnNumber)
    && savedTurnState.playedFromExileThisTurn.turnNumber >= 0
    && Array.isArray(savedTurnState.playedFromExileThisTurn.seatIds)
    ? {
      turnNumber: savedTurnState.playedFromExileThisTurn.turnNumber,
      seatIds: sanitizeSeatIds(savedTurnState.playedFromExileThisTurn.seatIds),
    }
    : null
  const rulesEnabled = savedTurnState?.rulesEnabled === true
  const camouflageActiveThisTurn = savedTurnState?.camouflageActiveThisTurn === true
  const camouflageSubmittedDefenderSeatIds = camouflageActiveThisTurn
    ? sanitizeSeatIds(savedTurnState?.camouflageSubmittedDefenderSeatIds)
    : []
  const planechaseAndSubgameState = sanitizePlanechaseAndSubgameTurnState(savedTurnState, seats)
  const optionalEntryCounts = {
    ...(turnHistory ? { turnHistory } : {}),
    ...(spellsCastThisTurn.length > 0 ? { spellsCastThisTurn } : {}),
    ...(Object.keys(noncreatureSpellCastCountsBySeatThisTurn).length > 0
      ? { noncreatureSpellCastCountsBySeatThisTurn }
      : {}),
    ...(Object.keys(cardsDrawnThisTurnBySeatId).length > 0 ? { cardsDrawnThisTurnBySeatId } : {}),
    ...(Object.keys(dilemmasFacedThisTurnBySeatId).length > 0 ? { dilemmasFacedThisTurnBySeatId } : {}),
    ...(Object.keys(creaturesEnteredThisTurnBySeatId).length > 0 ? { creaturesEnteredThisTurnBySeatId } : {}),
    ...(Object.keys(nonlandPermanentsEnteredThisTurnBySeatId).length > 0 ? { nonlandPermanentsEnteredThisTurnBySeatId } : {}),
    ...(Object.keys(artifactsEnteredThisTurnBySeatId).length > 0 ? { artifactsEnteredThisTurnBySeatId } : {}),
    ...(Object.keys(crimeCommittedTurnBySeatId).length > 0 ? { crimeCommittedTurnBySeatId } : {}),
    ...(Object.keys(permanentLeftBattlefieldTurnBySeatId).length > 0 ? { permanentLeftBattlefieldTurnBySeatId } : {}),
    ...(Object.keys(scriedOrSurveilledTurnBySeatId).length > 0 ? { scriedOrSurveilledTurnBySeatId } : {}),
    ...(Object.keys(cardLeftOwnGraveyardThisTurnBySeatId).length > 0 ? { cardLeftOwnGraveyardThisTurnBySeatId } : {}),
    ...(Object.keys(creatureCardIntoGraveyardTurnBySeatId).length > 0 ? { creatureCardIntoGraveyardTurnBySeatId } : {}),
    ...(Object.keys(descendedTurnBySeatId).length > 0 ? { descendedTurnBySeatId } : {}),
    ...(Object.keys(lifeGainedBySeatThisTurn).length > 0 ? { lifeGainedBySeatThisTurn } : {}),
    ...(Object.keys(lifeLostBySeatThisTurn).length > 0 ? { lifeLostBySeatThisTurn } : {}),
    ...(Object.keys(lifeLostLastTurnBySeatId).length > 0 ? { lifeLostLastTurnBySeatId } : {}),
    ...(Object.keys(lifeChangedBySeatThisTurn).length > 0 ? { lifeChangedBySeatThisTurn } : {}),
    ...(Object.keys(tokensCreatedThisTurnBySeatId).length > 0 ? { tokensCreatedThisTurnBySeatId } : {}),
    ...(Object.keys(permanentsSacrificedThisTurnBySeatId).length > 0 ? { permanentsSacrificedThisTurnBySeatId } : {}),
    ...(Object.keys(artifactsSacrificedThisTurnBySeatId).length > 0 ? { artifactsSacrificedThisTurnBySeatId } : {}),
    ...(Object.keys(surveilTurnNumberBySeatId).length > 0 ? { surveilTurnNumberBySeatId } : {}),
    ...(Object.keys(turnsTakenBySeatId).length > 0 ? { turnsTakenBySeatId } : {}),
    ...(Object.keys(diceRolledThisTurnBySeatId).length > 0 ? { diceRolledThisTurnBySeatId } : {}),
    ...(Object.keys(energyPaidOrLostBySeatIdThisTurn).length > 0 ? { energyPaidOrLostBySeatIdThisTurn } : {}),
    ...(noncombatDamagedSeatsThisTurn.length > 0 ? { noncombatDamagedSeatsThisTurn } : {}),
    ...(controlContinuityTurnNumber !== null
      ? { controlContinuityTurnNumber, cardsEnteredOrChangedControlThisTurn }
      : cardsEnteredOrChangedControlThisTurn.length > 0 ? { cardsEnteredOrChangedControlThisTurn } : {}),
    ...(Object.keys(cardsEnteredOrChangedControlSinceOwnTurnStartBySeatId).length > 0
      ? { cardsEnteredOrChangedControlSinceOwnTurnStartBySeatId }
      : {}),
    ...(attackCountsThisTurn ? { attackCountsThisTurn } : {}),
    ...(drawStepFirstDrawTurnNumber !== null ? { drawStepFirstDrawTurnNumber } : {}),
    ...(Object.keys(lastCardDrawnThisTurnBySeatId).length > 0 ? { lastCardDrawnThisTurnBySeatId } : {}),
    ...(damageTrackingTurnNumber !== null
      ? { damageTrackingTurnNumber, damageSourceCardIdsBySeatThisTurn }
      : Object.keys(damageSourceCardIdsBySeatThisTurn).length > 0 ? { damageSourceCardIdsBySeatThisTurn } : {}),
    ...(Object.keys(damageSourceCardIdsByCardThisTurn).length > 0 ? { damageSourceCardIdsByCardThisTurn } : {}),
    ...(sourceDamageTrackingTurnNumber !== null
      ? { sourceDamageTrackingTurnNumber, damageDealtBySourceThisTurn, damageDealtBySourceToSeatThisTurn }
      : {
        ...(Object.keys(damageDealtBySourceThisTurn).length > 0 ? { damageDealtBySourceThisTurn } : {}),
        ...(Object.keys(damageDealtBySourceToSeatThisTurn).length > 0 ? { damageDealtBySourceToSeatThisTurn } : {}),
      }),
    ...(graveyardAnyTrackingTurnNumber !== null
      ? { graveyardAnyTrackingTurnNumber, cardsPutIntoGraveyardThisTurn }
      : cardsPutIntoGraveyardThisTurn.length > 0 ? { cardsPutIntoGraveyardThisTurn } : {}),
    ...(playedFromExileThisTurn ? { playedFromExileThisTurn } : {}),
    ...(blockedCardIdsThisTurn.length > 0 ? { blockedCardIdsThisTurn } : {}),
    ...(combatPhaseNumber > 0 ? { combatPhaseNumber } : {}),
    ...(additionalCombatPhasesPending > 0 ? { additionalCombatPhasesPending } : {}),
    ...(additionalMainPhasesPending > 0 ? { additionalMainPhasesPending } : {}),
    ...(additionalCombatAfterPostcombat ? { additionalCombatAfterPostcombat: true } : {}),
    ...(additionalCombatReturnToMain ? { additionalCombatReturnToMain: true } : {}),
    ...(isExtraTurn ? { isExtraTurn: true } : {}),
    ...(nonlandPermanentLeftBattlefieldThisTurn ? { nonlandPermanentLeftBattlefieldThisTurn: true } : {}),
    ...(spellWarpedThisTurn ? { spellWarpedThisTurn: true } : {}),
  }
  const sharedTurnTracking = {
    landPlayedSeatIdsThisTurn,
    damagedSeatIdsThisTurn,
    combatDamagedSeatIdsThisTurn,
    damageDealtToSeatsThisTurn,
    ...(Object.keys(damageEquipmentCardIdsByTargetCardIdThisTurn).length > 0
      ? { damageEquipmentCardIdsByTargetCardIdThisTurn }
      : {}),
    lifeLostSeatIdsThisTurn,
    lifeLostTotalThisTurn,
    spellCastSeatIdsThisTurn,
    instantSorceryCastSeatIdsThisTurn,
    noncreatureSpellCastSeatIdsThisTurn,
    speedAdvancedSeatIdsThisTurn,
    spellCastCountThisTurn,
    spellCastCountsBySeatThisTurn,
    previousTurnSpellCastCountsBySeatId,
    ...(seats.some((seat) => seat.id === savedTurnState?.previousTurnActiveSeatId)
      ? { previousTurnActiveSeatId: savedTurnState.previousTurnActiveSeatId } : {}),
    dayNight,
    provokeBlockRequirements,
    permanentsDiedThisTurn,
    creaturesDiedThisTurn,
    attackedCardIdsThisTurn,
    attackedCreatureEntriesThisTurn,
    boastedCardIdsThisTurn,
    combatDamageSeatIdsThisTurn,
    prowlDamageThisTurn,
    unblockedAttackerSeatIdsThisTurn,
    firstDrawSeatIdsThisTurn,
    discardedCardIdsThisTurn,
    creatureSubtypeEntriesThisTurn,
    ...(camouflageActiveThisTurn
      ? { camouflageActiveThisTurn: true, camouflageSubmittedDefenderSeatIds }
      : {}),
    ...optionalEntryCounts,
  }

  if (occupiedSeats.length === 0) {
    return buildNormalizedTurnState({
      ...rulesRuntimeState,
      ...planechaseAndSubgameState,
      mulliganWindowOpen: typeof savedTurnState?.mulliganWindowOpen === 'boolean'
        ? savedTurnState.mulliganWindowOpen
        : true,
      rulesEnabled,
      dayNight,
      ...optionalEntryCounts,
      gameOver: savedTurnState?.gameOver === true,
      winnerSeatId: Number.isSafeInteger(savedTurnState?.winnerSeatId) ? savedTurnState.winnerSeatId : null,
    })
  }

  if (rulesEnabled && savedTurnState?.gameOver === true) {
    return buildNormalizedTurnState({
      ...rulesRuntimeState,
      ...planechaseAndSubgameState,
      gameStarted: typeof savedTurnState.gameStarted === 'boolean' ? savedTurnState.gameStarted : true,
      mulliganWindowOpen: false,
      turnNumber: Number.isSafeInteger(savedTurnState.turnNumber) ? savedTurnState.turnNumber : 1,
      activeSeatId: null,
      rulesEnabled,
      step: null,
      attackers: Array.isArray(savedTurnState.attackers) ? savedTurnState.attackers : [],
      blockers: Array.isArray(savedTurnState.blockers) ? savedTurnState.blockers : [],
      damageResolved: savedTurnState.damageResolved === true,
      landPlayUsedThisTurn: savedTurnState.landPlayUsedThisTurn === true,
      landPlaysThisTurn: Number.isSafeInteger(savedTurnState.landPlaysThisTurn)
        ? savedTurnState.landPlaysThisTurn
        : savedTurnState.landPlayUsedThisTurn === true ? 1 : 0,
      additionalLandPlaysThisTurn: Number.isSafeInteger(savedTurnState.additionalLandPlaysThisTurn)
        ? savedTurnState.additionalLandPlaysThisTurn
        : 0,
      ...sharedTurnTracking,
      gameOver: true,
      winnerSeatId: Number.isSafeInteger(savedTurnState.winnerSeatId) ? savedTurnState.winnerSeatId : null,
    })
  }

  const activeSeat = occupiedSeats.find((seat) => seat.id === savedTurnState?.activeSeatId)
  if (Number.isSafeInteger(savedTurnState?.turnNumber)
    && savedTurnState.turnNumber > 0
    && activeSeat) {
    const step = rulesEnabled && TURN_STEPS.includes(savedTurnState.step)
      ? savedTurnState.step
      : rulesEnabled ? 'precombatMain' : null
    const attackers = Array.isArray(savedTurnState.attackers)
      ? savedTurnState.attackers.filter((attack) => typeof attack?.cardId === 'string'
        && attack.cardId.length <= 64
        && Number.isSafeInteger(attack.defenderSeatId))
        .map(({ bandId, ...attack }) => ({
          ...attack,
          ...(typeof bandId === 'string' && bandId.length <= 64
            ? { bandId }
            : {}),
          blockerOrder: Array.isArray(attack.blockerOrder)
            ? attack.blockerOrder.filter((id) => typeof id === 'string' && id.length <= 64)
            : [],
        }))
      : []
    const blockers = Array.isArray(savedTurnState.blockers)
      ? savedTurnState.blockers.filter((block) => typeof block?.cardId === 'string'
        && block.cardId.length <= 64
        && typeof block.attackerId === 'string'
        && block.attackerId.length <= 64)
      : []
    return buildNormalizedTurnState({
      ...rulesRuntimeState,
      ...planechaseAndSubgameState,
      turnNumber: savedTurnState.turnNumber,
      activeSeatId: activeSeat.id,
      gameStarted: typeof savedTurnState.gameStarted === 'boolean' ? savedTurnState.gameStarted : true,
      mulliganWindowOpen: typeof savedTurnState.mulliganWindowOpen === 'boolean'
        ? savedTurnState.mulliganWindowOpen
        : false,
      rulesEnabled,
      step,
      attackers,
      blockers,
      damageResolved: rulesEnabled && savedTurnState.damageResolved === true,
      prioritySeatId: rulesEnabled && (hasPendingLandcycling || hasPendingKeywordChoice)
        ? null
        : rulesEnabled && occupiedSeats.some((seat) => seat.id === savedTurnState.prioritySeatId)
        ? savedTurnState.prioritySeatId
        : rulesEnabled ? activeSeat.id : null,
      passedPrioritySeatIds: rulesEnabled && Array.isArray(savedTurnState.passedPrioritySeatIds)
        ? savedTurnState.passedPrioritySeatIds.filter((id) => occupiedSeats.some((seat) => seat.id === id))
        : [],
      landPlayUsedThisTurn: rulesEnabled && savedTurnState.landPlayUsedThisTurn === true,
      landPlaysThisTurn: Number.isSafeInteger(savedTurnState.landPlaysThisTurn)
        ? savedTurnState.landPlaysThisTurn
        : savedTurnState.landPlayUsedThisTurn === true ? 1 : 0,
      additionalLandPlaysThisTurn: Number.isSafeInteger(savedTurnState.additionalLandPlaysThisTurn)
        ? savedTurnState.additionalLandPlaysThisTurn
        : 0,
      ...(Array.isArray(savedTurnState.optionalUntapCardIds)
        ? { optionalUntapCardIds: trackedCardIds(savedTurnState.optionalUntapCardIds) }
        : {}),
      ...(Array.isArray(savedTurnState.untapRestrictions)
        ? { untapRestrictions: savedTurnState.untapRestrictions.filter((restriction) =>
          restriction && typeof restriction === 'object'
            && (Number.isSafeInteger(restriction.maximum)
              || restriction.chosenType === true
              || Number.isSafeInteger(restriction.powerAtMost)
                && restriction.powerAtMost >= 0 && restriction.powerAtMost <= 999
              || Number.isSafeInteger(restriction.powerAtLeast)
                && restriction.powerAtLeast >= 0 && restriction.powerAtLeast <= 999)
            && ['permanent', 'artifact', 'creature', 'land', undefined].includes(restriction.type)) }
        : {}),
      ...sharedTurnTracking,
      gameOver: savedTurnState.gameOver === true,
      winnerSeatId: Number.isSafeInteger(savedTurnState.winnerSeatId) ? savedTurnState.winnerSeatId : null,
    })
  }

  return buildNormalizedTurnState({
    ...rulesRuntimeState,
    ...planechaseAndSubgameState,
    turnNumber: 1,
    activeSeatId: occupiedSeats[0].id,
    gameStarted: savedTurnState?.gameStarted === true,
    mulliganWindowOpen: typeof savedTurnState?.mulliganWindowOpen === 'boolean'
      ? savedTurnState.mulliganWindowOpen
      : true,
    rulesEnabled,
    step: rulesEnabled ? 'precombatMain' : null,
    prioritySeatId: rulesEnabled && !hasPendingLandcycling && !hasPendingKeywordChoice
      ? occupiedSeats[0].id
      : null,
    dayNight,
    ...optionalEntryCounts,
    gameOver: savedTurnState?.gameOver === true,
    winnerSeatId: Number.isSafeInteger(savedTurnState?.winnerSeatId) ? savedTurnState.winnerSeatId : null,
  })
}
