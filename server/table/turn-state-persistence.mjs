import { attackedKey } from '../../shared/attacked-key.ts'
import { TURN_STEPS } from '../combat-rules.mjs'
import { sanitizeSpellsCastThisTurn } from '../engine/cast-history.mjs'
import { hydrateGameDamageHistory, serializeGameDamageHistory } from '../engine/damage-history.mjs'
import {
  hydrateCreatureAttackCountsThisTurn,
  serializeCreatureAttackCountsThisTurn,
} from '../engine/domains/combat-runtime.mjs'
import { hydratePlayerGameStats, serializePlayerGameStats } from '../engine/player-stats.mjs'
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

export function serializeTurnStateForSave(turnState) {
  if (!turnState || typeof turnState !== 'object') return turnState
  const playerGameStats = serializePlayerGameStats(turnState)
  const gameDamageHistory = serializeGameDamageHistory(turnState)
  const creatureAttackCounts = serializeCreatureAttackCountsThisTurn(turnState)
  if (!playerGameStats && !gameDamageHistory && !creatureAttackCounts) return turnState
  return {
    ...turnState,
    ...(playerGameStats ? { persistedPlayerGameStats: playerGameStats } : {}),
    ...(gameDamageHistory ? { persistedGameDamageHistory: gameDamageHistory } : {}),
    ...(creatureAttackCounts ? { persistedCreatureAttackCounts: creatureAttackCounts } : {}),
  }
}

export function buildNormalizedTurnState(overrides = {}) {
  const playerGameStats = serializePlayerGameStats(overrides)
  const gameDamageHistory = serializeGameDamageHistory(overrides)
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
    ...(playerGameStats && overrides?.persistedPlayerGameStats === undefined
      ? { persistedPlayerGameStats: playerGameStats }
      : {}),
    ...(gameDamageHistory && overrides?.persistedGameDamageHistory === undefined
      ? { persistedGameDamageHistory: gameDamageHistory }
      : {}),
  }
}

function sanitizePlanechaseAndSubgameTurnState(savedTurnState, seats) {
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
    if (typeof savedTurnState.phenomenonTriggerPendingQueue === 'string' && savedTurnState.phenomenonTriggerPendingQueue.length > 0) {
      out.phenomenonTriggerPendingQueue = savedTurnState.phenomenonTriggerPendingQueue.slice(0, 80)
    }
    if (savedTurnState.chaoticAetherActive === true) {
      out.chaoticAetherActive = true
    }
    if (savedTurnState.planarPlayerChoices && typeof savedTurnState.planarPlayerChoices === 'object') {
      const sanitizedChoices = {}
      for (const [rawSeatId, val] of Object.entries(savedTurnState.planarPlayerChoices)) {
        const sid = Number(rawSeatId)
        if (Number.isSafeInteger(sid) && seatIds.has(sid) && (val === 'greenAnchor' || val === 'redWaterfall')) {
          sanitizedChoices[sid] = val
        }
      }
      if (Object.keys(sanitizedChoices).length > 0) {
        out.planarPlayerChoices = sanitizedChoices
      }
    }
  }
  if (savedTurnState?.queuedExtraSteps && typeof savedTurnState.queuedExtraSteps === 'object') {
    const q = savedTurnState.queuedExtraSteps
    if (Number.isSafeInteger(q.turnNumber)) {
      out.queuedExtraSteps = {
        turnNumber: q.turnNumber,
        pending: Array.isArray(q.pending)
          ? q.pending.slice(0, 30).map((e) => ({
            after: String(e?.after ?? ''),
            steps: Array.isArray(e?.steps) ? e.steps.filter((s) => typeof s === 'string').slice(0, 30) : [],
          }))
          : [],
        running: q.running && typeof q.running === 'object'
          ? {
            after: String(q.running.after ?? ''),
            steps: Array.isArray(q.running.steps) ? q.running.steps.filter((s) => typeof s === 'string').slice(0, 30) : [],
          }
          : null,
        began: {
          upkeep: Number.isSafeInteger(q.began?.upkeep) ? q.began.upkeep : 0,
          endStep: Number.isSafeInteger(q.began?.endStep) ? q.began.endStep : 0,
        },
      }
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

const REQUIRED_SEAT_ID_LIST_KEYS = [
  'landPlayedSeatIdsThisTurn',
  'damagedSeatIdsThisTurn',
  'combatDamagedSeatIdsThisTurn',
  'lifeLostSeatIdsThisTurn',
  'spellCastSeatIdsThisTurn',
  'instantSorceryCastSeatIdsThisTurn',
  'noncreatureSpellCastSeatIdsThisTurn',
  'speedAdvancedSeatIdsThisTurn',
  'combatDamageSeatIdsThisTurn',
  'unblockedAttackerSeatIdsThisTurn',
  'firstDrawSeatIdsThisTurn',
]

const OPTIONAL_CLAMPED_SEAT_COUNT_KEYS = [
  'noncreatureSpellCastCountsBySeatThisTurn',
  'cardsDrawnThisTurnBySeatId',
  'dilemmasFacedThisTurnBySeatId',
  'artifactsEnteredThisTurnBySeatId',
  'lifeGainedBySeatThisTurn',
  'lifeLostBySeatThisTurn',
  'lifeLostLastTurnBySeatId',
  'turnsTakenBySeatId',
  'diceRolledThisTurnBySeatId',
  'energyPaidOrLostBySeatIdThisTurn',
]

const OPTIONAL_BOUNDED_SEAT_COUNT_KEYS = [
  'creaturesEnteredThisTurnBySeatId',
  'nonlandPermanentsEnteredThisTurnBySeatId',
]

const OPTIONAL_SEAT_TURN_NUMBER_KEYS = [
  'crimeCommittedTurnBySeatId',
  'permanentLeftBattlefieldTurnBySeatId',
  'scriedOrSurveilledTurnBySeatId',
  'cardLeftOwnGraveyardThisTurnBySeatId',
  'creatureCardIntoGraveyardTurnBySeatId',
  'descendedTurnBySeatId',
  'tokensCreatedThisTurnBySeatId',
  'permanentsSacrificedThisTurnBySeatId',
  'artifactsSacrificedThisTurnBySeatId',
  'surveilTurnNumberBySeatId',
]

const OPTIONAL_BOOLEAN_TRUE_KEYS = [
  'additionalCombatAfterPostcombat',
  'additionalCombatReturnToMain',
  'isExtraTurn',
  'nonlandPermanentLeftBattlefieldThisTurn',
  'spellWarpedThisTurn',
]

export function hydrateSavedTurnState(savedTurnState, seats) {
  const rulesRuntimeState = sanitizeRulesRuntimeState(savedTurnState)
  if (rulesRuntimeState.monarchSeatId !== undefined
    && !seats.some((seat) => seat.id === rulesRuntimeState.monarchSeatId && !seat.isEliminated)) {
    delete rulesRuntimeState.monarchSeatId
  }
  const hasPendingLandcycling = seats.some((seat) => seat.pendingLandcycling)
  const hasPendingKeywordChoice = Boolean(rulesRuntimeState.pendingKeywordChoice)
  const seatIdSet = new Set((seats ?? []).map((seat) => seat.id))
  const occupiedSeats = seats
    .filter((seat) => seat.resumeToken && !seat.isEliminated)
    .sort((first, second) => first.id - second.id)

  const sanitizeSeatIds = (value) => Array.isArray(value)
    ? [...new Set(value.filter((id) => Number.isSafeInteger(id) && seatIdSet.has(id)))]
    : []
  const sanitizeSeatMap = (value, maxVal, clamp = true) => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
    const out = {}
    for (const [seatKey, num] of Object.entries(value)) {
      const seatId = Number(seatKey)
      if (!Number.isSafeInteger(seatId) || !seatIdSet.has(seatId)) continue
      if (!Number.isSafeInteger(num) || num < 0) continue
      if (!clamp && num > maxVal) continue
      out[seatId] = clamp ? Math.min(maxVal, num) : num
    }
    return out
  }
  const sanitizeBoundedInt = (value, maxVal) => Number.isSafeInteger(value)
    ? Math.max(0, Math.min(maxVal, value))
    : 0
  const sanitizePositiveInt = (value, maxVal) => Number.isSafeInteger(value) && value > 0
    ? Math.min(maxVal, value)
    : 0
  const sanitizeNonNegativeOrNull = (value) => Number.isSafeInteger(value) && value >= 0 ? value : null
  const sanitizeStringCardIdList = (value, maxLen = 1000) => Array.isArray(value)
    ? [...new Set(value.filter((id) => typeof id === 'string' && id.length > 0 && id.length <= 64))].slice(-maxLen)
    : []
  const sanitizeSeatCardIdLists = (value) => value && typeof value === 'object' && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value).flatMap(([seatKey, list]) =>
      Number.isSafeInteger(Number(seatKey)) && seatIdSet.has(Number(seatKey)) && Array.isArray(list)
        ? [[String(Number(seatKey)), sanitizeStringCardIdList(list, 1000)]]
        : []))
    : {}
  const sanitizeSeatSignedDeltas = (value) => value && typeof value === 'object' && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value).flatMap(([seatKey, delta]) => {
      const seatId = Number(seatKey)
      if (!Number.isSafeInteger(seatId) || !seatIdSet.has(seatId)) return []
      if (typeof delta === 'boolean') return [[seatId, delta]]
      if (Number.isSafeInteger(delta) && Math.abs(delta) <= 1000000) return [[seatId, delta]]
      return []
    }))
    : {}

  const battlefieldCardIds = new Set(seats.flatMap((seat) => (seat.battlefieldCards ?? []).map((card) => card.id)))
  const trackedCardIds = (value) => Array.isArray(value)
    ? [...new Set(value.filter((id) => typeof id === 'string' && id.length <= 64 && battlefieldCardIds.has(id)))]
    : []
  const battlefieldKeys = new Set(seats.flatMap((seat) => (seat.battlefieldCards ?? []).map(attackedKey)))

  const dayNight = savedTurnState?.dayNight === 'day' || savedTurnState?.dayNight === 'night'
    ? savedTurnState.dayNight
    : null
  const provokeBlockRequirements = Array.isArray(savedTurnState?.provokeBlockRequirements)
    ? savedTurnState.provokeBlockRequirements.filter((item) =>
      typeof item?.attackerCardId === 'string' && item.attackerCardId.length <= 64
      && typeof item.blockerCardId === 'string' && item.blockerCardId.length <= 64
      && Number.isSafeInteger(item.defendingSeatId) && seatIdSet.has(item.defendingSeatId)).slice(-100)
    : []
  const damageEquipmentCardIdsByTargetCardIdThisTurn = Object.fromEntries(
    Object.entries(savedTurnState?.damageEquipmentCardIdsByTargetCardIdThisTurn ?? {})
      .filter(([targetCardId, equipmentCardIds]) => typeof targetCardId === 'string'
        && targetCardId.length <= 64 && Array.isArray(equipmentCardIds))
      .map(([targetCardId, equipmentCardIds]) => [
        targetCardId,
        [...new Set(equipmentCardIds.filter((cardId) => typeof cardId === 'string' && cardId.length <= 64))].slice(-100),
      ])
      .slice(-1000),
  )
  const attackedCreatureEntriesThisTurn = Array.isArray(savedTurnState?.attackedCreatureEntriesThisTurn)
    ? savedTurnState.attackedCreatureEntriesThisTurn
      .filter((entry) => typeof entry?.cardId === 'string' && entry.cardId.length <= 64
        && Number.isSafeInteger(entry.seatId) && seatIdSet.has(entry.seatId))
      .slice(-200)
      .map((entry) => ({ cardId: entry.cardId, seatId: entry.seatId }))
    : []
  const prowlDamageThisTurn = Array.isArray(savedTurnState?.prowlDamageThisTurn)
    ? savedTurnState.prowlDamageThisTurn.filter((entry) =>
      Number.isSafeInteger(entry?.seatId) && seatIdSet.has(entry.seatId)
      && Array.isArray(entry.subtypes) && entry.subtypes.length <= 100
      && entry.subtypes.every((subtype) => typeof subtype === 'string' && subtype.length <= 64)
      && typeof entry.changeling === 'boolean')
      .slice(-200)
      .map((entry) => structuredClone(entry))
    : []
  const creatureSubtypeEntriesThisTurn = Array.isArray(savedTurnState?.creatureSubtypeEntriesThisTurn)
    ? savedTurnState.creatureSubtypeEntriesThisTurn.filter((entry) =>
      Number.isSafeInteger(entry?.seatId) && seatIdSet.has(entry.seatId)
      && Array.isArray(entry.subtypes) && entry.subtypes.length <= 4
      && entry.subtypes.every((subtype) => ['Bird', 'Frog', 'Otter', 'Rat'].includes(subtype)))
      .slice(-1000)
      .map((entry) => ({ seatId: entry.seatId, subtypes: [...new Set(entry.subtypes)] }))
    : []

  const optionalEntryCounts = {}
  const turnHistory = sanitizeSavedTurnHistory(savedTurnState?.turnHistory, seats)
  if (turnHistory) optionalEntryCounts.turnHistory = turnHistory

  const spellsCastThisTurn = sanitizeSpellsCastThisTurn(savedTurnState?.spellsCastThisTurn)
    .filter((entry) => seatIdSet.has(entry.seatId))
  if (spellsCastThisTurn.length > 0) optionalEntryCounts.spellsCastThisTurn = spellsCastThisTurn

  for (const key of OPTIONAL_CLAMPED_SEAT_COUNT_KEYS) {
    const map = sanitizeSeatMap(savedTurnState?.[key], 10000, true)
    if (Object.keys(map).length > 0) optionalEntryCounts[key] = map
  }
  for (const key of OPTIONAL_BOUNDED_SEAT_COUNT_KEYS) {
    const map = sanitizeSeatMap(savedTurnState?.[key], 10000, false)
    if (Object.keys(map).length > 0) optionalEntryCounts[key] = map
  }
  for (const key of OPTIONAL_SEAT_TURN_NUMBER_KEYS) {
    const map = sanitizeSeatMap(savedTurnState?.[key], 100000, false)
    if (Object.keys(map).length > 0) optionalEntryCounts[key] = map
  }
  const lifeChangedBySeatThisTurn = sanitizeSeatSignedDeltas(savedTurnState?.lifeChangedBySeatThisTurn)
  if (Object.keys(lifeChangedBySeatThisTurn).length > 0) {
    optionalEntryCounts.lifeChangedBySeatThisTurn = lifeChangedBySeatThisTurn
  }
  const noncombatDamagedSeatsThisTurn = sanitizeSeatIds(savedTurnState?.noncombatDamagedSeatsThisTurn)
  if (noncombatDamagedSeatsThisTurn.length > 0) {
    optionalEntryCounts.noncombatDamagedSeatsThisTurn = noncombatDamagedSeatsThisTurn
  }

  const controlContinuityTurnNumber = sanitizeNonNegativeOrNull(savedTurnState?.controlContinuityTurnNumber)
  const cardsEnteredOrChangedControlThisTurn = sanitizeStringCardIdList(savedTurnState?.cardsEnteredOrChangedControlThisTurn, 1000)
  if (controlContinuityTurnNumber !== null) {
    optionalEntryCounts.controlContinuityTurnNumber = controlContinuityTurnNumber
    optionalEntryCounts.cardsEnteredOrChangedControlThisTurn = cardsEnteredOrChangedControlThisTurn
  } else if (cardsEnteredOrChangedControlThisTurn.length > 0) {
    optionalEntryCounts.cardsEnteredOrChangedControlThisTurn = cardsEnteredOrChangedControlThisTurn
  }
  const cardsEnteredOrChangedControlSinceOwnTurnStartBySeatId =
    sanitizeSeatCardIdLists(savedTurnState?.cardsEnteredOrChangedControlSinceOwnTurnStartBySeatId)
  if (Object.keys(cardsEnteredOrChangedControlSinceOwnTurnStartBySeatId).length > 0) {
    optionalEntryCounts.cardsEnteredOrChangedControlSinceOwnTurnStartBySeatId =
      cardsEnteredOrChangedControlSinceOwnTurnStartBySeatId
  }

  if (Number.isSafeInteger(savedTurnState?.attackCountsThisTurn?.turnNumber)
    && savedTurnState.attackCountsThisTurn.turnNumber >= 0
    && savedTurnState.attackCountsThisTurn.byCardId
    && typeof savedTurnState.attackCountsThisTurn.byCardId === 'object'
    && !Array.isArray(savedTurnState.attackCountsThisTurn.byCardId)) {
    optionalEntryCounts.attackCountsThisTurn = {
      turnNumber: savedTurnState.attackCountsThisTurn.turnNumber,
      byCardId: Object.fromEntries(
        Object.entries(savedTurnState.attackCountsThisTurn.byCardId)
          .filter(([cardId, count]) => typeof cardId === 'string' && cardId.length <= 64
            && Number.isSafeInteger(count) && count > 0)
          .slice(0, 1000)
          .map(([cardId, count]) => [cardId, Math.min(1000, count)]),
      ),
    }
  }

  const drawStepFirstDrawTurnNumber = sanitizeNonNegativeOrNull(savedTurnState?.drawStepFirstDrawTurnNumber)
  if (drawStepFirstDrawTurnNumber !== null) {
    optionalEntryCounts.drawStepFirstDrawTurnNumber = drawStepFirstDrawTurnNumber
  }
  if (savedTurnState?.lastCardDrawnThisTurnBySeatId
    && typeof savedTurnState.lastCardDrawnThisTurnBySeatId === 'object'
    && !Array.isArray(savedTurnState.lastCardDrawnThisTurnBySeatId)) {
    const lastCardDrawn = Object.fromEntries(Object.entries(savedTurnState.lastCardDrawnThisTurnBySeatId).flatMap(([seatKey, rec]) =>
      Number.isSafeInteger(Number(seatKey)) && seatIdSet.has(Number(seatKey))
        && typeof rec?.cardId === 'string' && rec.cardId.length <= 64
        && Number.isSafeInteger(rec?.turnNumber) && rec.turnNumber >= 0
        ? [[Number(seatKey), { cardId: rec.cardId, turnNumber: rec.turnNumber }]]
        : []))
    if (Object.keys(lastCardDrawn).length > 0) optionalEntryCounts.lastCardDrawnThisTurnBySeatId = lastCardDrawn
  }

  const damageTrackingTurnNumber = sanitizeNonNegativeOrNull(savedTurnState?.damageTrackingTurnNumber)
  const damageSourceCardIdsBySeatThisTurn = sanitizeSeatCardIdLists(savedTurnState?.damageSourceCardIdsBySeatThisTurn)
  if (damageTrackingTurnNumber !== null) {
    optionalEntryCounts.damageTrackingTurnNumber = damageTrackingTurnNumber
    optionalEntryCounts.damageSourceCardIdsBySeatThisTurn = damageSourceCardIdsBySeatThisTurn
  } else if (Object.keys(damageSourceCardIdsBySeatThisTurn).length > 0) {
    optionalEntryCounts.damageSourceCardIdsBySeatThisTurn = damageSourceCardIdsBySeatThisTurn
  }
  if (savedTurnState?.damageSourceCardIdsByCardThisTurn
    && typeof savedTurnState.damageSourceCardIdsByCardThisTurn === 'object'
    && !Array.isArray(savedTurnState.damageSourceCardIdsByCardThisTurn)) {
    const byCard = Object.fromEntries(Object.entries(savedTurnState.damageSourceCardIdsByCardThisTurn)
      .filter(([targetId, list]) => typeof targetId === 'string' && targetId.length <= 64 && Array.isArray(list))
      .slice(0, 1000)
      .map(([targetId, list]) => [targetId, sanitizeStringCardIdList(list, 100)]))
    if (Object.keys(byCard).length > 0) optionalEntryCounts.damageSourceCardIdsByCardThisTurn = byCard
  }

  const sourceDamageTrackingTurnNumber = sanitizeNonNegativeOrNull(savedTurnState?.sourceDamageTrackingTurnNumber)
  const damageDealtBySourceThisTurn = savedTurnState?.damageDealtBySourceThisTurn
    && typeof savedTurnState.damageDealtBySourceThisTurn === 'object'
    && !Array.isArray(savedTurnState.damageDealtBySourceThisTurn)
    ? Object.fromEntries(Object.entries(savedTurnState.damageDealtBySourceThisTurn)
      .filter(([cardId, amt]) => typeof cardId === 'string' && cardId.length <= 64 && Number.isSafeInteger(amt) && amt > 0)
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
      .map(([cardId, perSeat]) => [cardId, sanitizeSeatMap(perSeat, 10000, true)]))
    : {}
  if (sourceDamageTrackingTurnNumber !== null) {
    optionalEntryCounts.sourceDamageTrackingTurnNumber = sourceDamageTrackingTurnNumber
    optionalEntryCounts.damageDealtBySourceThisTurn = damageDealtBySourceThisTurn
    optionalEntryCounts.damageDealtBySourceToSeatThisTurn = damageDealtBySourceToSeatThisTurn
  } else {
    if (Object.keys(damageDealtBySourceThisTurn).length > 0) {
      optionalEntryCounts.damageDealtBySourceThisTurn = damageDealtBySourceThisTurn
    }
    if (Object.keys(damageDealtBySourceToSeatThisTurn).length > 0) {
      optionalEntryCounts.damageDealtBySourceToSeatThisTurn = damageDealtBySourceToSeatThisTurn
    }
  }

  const graveyardAnyTrackingTurnNumber = sanitizeNonNegativeOrNull(savedTurnState?.graveyardAnyTrackingTurnNumber)
  const cardsPutIntoGraveyardThisTurn = sanitizeStringCardIdList(savedTurnState?.cardsPutIntoGraveyardThisTurn, 1000)
  if (graveyardAnyTrackingTurnNumber !== null) {
    optionalEntryCounts.graveyardAnyTrackingTurnNumber = graveyardAnyTrackingTurnNumber
    optionalEntryCounts.cardsPutIntoGraveyardThisTurn = cardsPutIntoGraveyardThisTurn
  } else if (cardsPutIntoGraveyardThisTurn.length > 0) {
    optionalEntryCounts.cardsPutIntoGraveyardThisTurn = cardsPutIntoGraveyardThisTurn
  }

  if (Number.isSafeInteger(savedTurnState?.playedFromExileThisTurn?.turnNumber)
    && savedTurnState.playedFromExileThisTurn.turnNumber >= 0
    && Array.isArray(savedTurnState.playedFromExileThisTurn.seatIds)) {
    optionalEntryCounts.playedFromExileThisTurn = {
      turnNumber: savedTurnState.playedFromExileThisTurn.turnNumber,
      seatIds: sanitizeSeatIds(savedTurnState.playedFromExileThisTurn.seatIds),
    }
  }

  const blockedCardIdsThisTurn = trackedCardIds(savedTurnState?.blockedCardIdsThisTurn)
  if (blockedCardIdsThisTurn.length > 0) optionalEntryCounts.blockedCardIdsThisTurn = blockedCardIdsThisTurn
  const combatPhaseNumber = sanitizePositiveInt(savedTurnState?.combatPhaseNumber, 100)
  if (combatPhaseNumber > 0) optionalEntryCounts.combatPhaseNumber = combatPhaseNumber
  const additionalCombatPhasesPending = sanitizePositiveInt(savedTurnState?.additionalCombatPhasesPending, 20)
  if (additionalCombatPhasesPending > 0) optionalEntryCounts.additionalCombatPhasesPending = additionalCombatPhasesPending
  const additionalMainPhasesPending = sanitizePositiveInt(savedTurnState?.additionalMainPhasesPending, 20)
  if (additionalMainPhasesPending > 0) optionalEntryCounts.additionalMainPhasesPending = additionalMainPhasesPending
  for (const key of OPTIONAL_BOOLEAN_TRUE_KEYS) {
    if (savedTurnState?.[key] === true) optionalEntryCounts[key] = true
  }

  const requiredSeatIdLists = Object.fromEntries(
    REQUIRED_SEAT_ID_LIST_KEYS.map((key) => [key, sanitizeSeatIds(savedTurnState?.[key])]),
  )
  const rulesEnabled = savedTurnState?.rulesEnabled === true
  const camouflageActiveThisTurn = savedTurnState?.camouflageActiveThisTurn === true
  const planechaseAndSubgameState = sanitizePlanechaseAndSubgameTurnState(savedTurnState, seats)

  const sharedTurnTracking = {
    ...requiredSeatIdLists,
    damageDealtToSeatsThisTurn: sanitizeSeatMap(savedTurnState?.damageDealtToSeatsThisTurn, 100000, false),
    ...(Object.keys(damageEquipmentCardIdsByTargetCardIdThisTurn).length > 0
      ? { damageEquipmentCardIdsByTargetCardIdThisTurn }
      : {}),
    lifeLostTotalThisTurn: sanitizeBoundedInt(savedTurnState?.lifeLostTotalThisTurn, 100000),
    spellCastCountThisTurn: sanitizeBoundedInt(savedTurnState?.spellCastCountThisTurn, 10000),
    spellCastCountsBySeatThisTurn: sanitizeSeatMap(savedTurnState?.spellCastCountsBySeatThisTurn, 10000, true),
    previousTurnSpellCastCountsBySeatId: sanitizeSeatMap(savedTurnState?.previousTurnSpellCastCountsBySeatId, 10000, true),
    ...(seatIdSet.has(savedTurnState?.previousTurnActiveSeatId)
      ? { previousTurnActiveSeatId: savedTurnState.previousTurnActiveSeatId }
      : {}),
    dayNight,
    provokeBlockRequirements,
    permanentsDiedThisTurn: sanitizeBoundedInt(savedTurnState?.permanentsDiedThisTurn, 10000),
    creaturesDiedThisTurn: sanitizeBoundedInt(savedTurnState?.creaturesDiedThisTurn, 10000),
    attackedCardIdsThisTurn: Array.isArray(savedTurnState?.attackedCardIdsThisTurn)
      ? [...new Set(savedTurnState.attackedCardIdsThisTurn.filter((key) => battlefieldKeys.has(key)))]
      : [],
    attackedCreatureEntriesThisTurn,
    boastedCardIdsThisTurn: trackedCardIds(savedTurnState?.boastedCardIdsThisTurn),
    prowlDamageThisTurn,
    discardedCardIdsThisTurn: sanitizeStringCardIdList(savedTurnState?.discardedCardIdsThisTurn, 500),
    creatureSubtypeEntriesThisTurn,
    ...(camouflageActiveThisTurn
      ? {
        camouflageActiveThisTurn: true,
        camouflageSubmittedDefenderSeatIds: sanitizeSeatIds(savedTurnState?.camouflageSubmittedDefenderSeatIds),
      }
      : {}),
    ...optionalEntryCounts,
  }

  const finalizeHydrated = (normalized) => {
    delete normalized.persistedPlayerGameStats
    delete normalized.persistedGameDamageHistory
    delete normalized.persistedCreatureAttackCounts
    hydratePlayerGameStats(
      normalized,
      savedTurnState?.persistedPlayerGameStats ?? savedTurnState?.[Symbol.for('mtg.playerGameStats')],
      seats,
    )
    hydrateGameDamageHistory(
      normalized,
      savedTurnState?.persistedGameDamageHistory ?? savedTurnState,
      seats,
    )
    hydrateCreatureAttackCountsThisTurn(
      normalized,
      savedTurnState?.persistedCreatureAttackCounts,
    )
    return normalized
  }

  if (occupiedSeats.length === 0) {
    return finalizeHydrated(buildNormalizedTurnState({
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
    }))
  }

  if (rulesEnabled && savedTurnState?.gameOver === true) {
    return finalizeHydrated(buildNormalizedTurnState({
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
    }))
  }

  const activeSeat = occupiedSeats.find((seat) => seat.id === savedTurnState?.activeSeatId)
  if (Number.isSafeInteger(savedTurnState?.turnNumber) && savedTurnState.turnNumber > 0 && activeSeat) {
    const step = rulesEnabled && TURN_STEPS.includes(savedTurnState.step)
      ? savedTurnState.step
      : rulesEnabled ? 'precombatMain' : null
    const attackers = Array.isArray(savedTurnState.attackers)
      ? savedTurnState.attackers.filter((attack) => typeof attack?.cardId === 'string'
        && attack.cardId.length <= 64 && Number.isSafeInteger(attack.defenderSeatId))
        .map(({ bandId, ...attack }) => ({
          ...attack,
          ...(typeof bandId === 'string' && bandId.length <= 64 ? { bandId } : {}),
          blockerOrder: Array.isArray(attack.blockerOrder)
            ? attack.blockerOrder.filter((id) => typeof id === 'string' && id.length <= 64)
            : [],
        }))
      : []
    const blockers = Array.isArray(savedTurnState.blockers)
      ? savedTurnState.blockers.filter((block) => typeof block?.cardId === 'string'
        && block.cardId.length <= 64 && typeof block.attackerId === 'string' && block.attackerId.length <= 64)
      : []
    return finalizeHydrated(buildNormalizedTurnState({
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
      ...(rulesEnabled && step === 'declareAttackers' && savedTurnState.attackersFinalized === true
        ? { attackersFinalized: true }
        : {}),
      ...(rulesEnabled && step === 'declareBlockers' && savedTurnState.blockersFinalized === true
        ? { blockersFinalized: true }
        : {}),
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
        ? {
          untapRestrictions: savedTurnState.untapRestrictions.filter((restriction) =>
            restriction && typeof restriction === 'object'
              && (Number.isSafeInteger(restriction.maximum)
                || restriction.chosenType === true
                || Number.isSafeInteger(restriction.powerAtMost) && restriction.powerAtMost >= 0 && restriction.powerAtMost <= 999
                || Number.isSafeInteger(restriction.powerAtLeast) && restriction.powerAtLeast >= 0 && restriction.powerAtLeast <= 999)
              && ['permanent', 'artifact', 'creature', 'land', 'nonbasicLand', undefined].includes(restriction.type)),
        }
        : {}),
      ...sharedTurnTracking,
      gameOver: savedTurnState.gameOver === true,
      winnerSeatId: Number.isSafeInteger(savedTurnState.winnerSeatId) ? savedTurnState.winnerSeatId : null,
    }))
  }

  return finalizeHydrated(buildNormalizedTurnState({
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
  }))
}
