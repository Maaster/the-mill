import { resolveCascade, resolveLandcycling } from './library-actions.mjs'

export function getSocketOwnedSeat(seats, socketId) {
  return seats.find((seat) => seat.ownerSocketId === socketId)
}

function getActiveControlledPlayer(seats, turnState) {
  const control = turnState?.controlledPlayerTurn
  if (!Number.isSafeInteger(control?.controllerSeatId)
    || !Number.isSafeInteger(control?.targetSeatId)
    || turnState.activeSeatId !== control.targetSeatId) return null
  const controllerSeat = seats.find((seat) => seat.id === control.controllerSeatId
    && seat.resumeToken && !seat.isEliminated && typeof seat.ownerSocketId === 'string')
  const targetSeat = seats.find((seat) => seat.id === control.targetSeatId
    && seat.resumeToken && !seat.isEliminated)
  return controllerSeat && targetSeat ? { controllerSeat, targetSeat } : null
}

export function isSeatControlledBySocket(seats, turnState, socketId, targetSeatId) {
  const control = getActiveControlledPlayer(seats, turnState)
  return control?.targetSeat.id === targetSeatId
    && control.controllerSeat.ownerSocketId === socketId
}

export function isSeatUnderPlayerControl(seats, turnState, targetSeatId) {
  return getActiveControlledPlayer(seats, turnState)?.targetSeat.id === targetSeatId
}

function seatHasDirectPendingInteraction(seat, turnState) {
  if (!seat) return false
  return Boolean(
    turnState?.pendingKeywordChoice?.chooserSeatId === seat.id
    || turnState?.pendingWardPayment?.payerSeatId === seat.id
    || seat.pendingDiscover
    || seat.pendingCascade
    || seat.pendingMadness
    || seat.pendingLandcycling
    || seat.pendingInspection,
  )
}

export function getActingSeatForSocket(seats, turnState, socketId) {
  const ownedSeat = getSocketOwnedSeat(seats, socketId)
  if (!ownedSeat) return undefined
  const control = getActiveControlledPlayer(seats, turnState)
  if (!control || control.controllerSeat.id === control.targetSeat.id) return ownedSeat
  if (ownedSeat.id === control.targetSeat.id) return undefined
  if (ownedSeat.id !== control.controllerSeat.id) return ownedSeat
  if (seatHasDirectPendingInteraction(control.controllerSeat, turnState)) return control.controllerSeat
  if (seatHasDirectPendingInteraction(control.targetSeat, turnState)) return control.targetSeat
  const decisionSeatId = Number.isSafeInteger(turnState.prioritySeatId)
    ? turnState.prioritySeatId
    : turnState.activeSeatId
  return decisionSeatId === control.targetSeat.id ? control.targetSeat : ownedSeat
}

export function getNextTurnPlayerControlState(seats, turnState, nextSeatId, nextTurnNumber) {
  const hasControlState = (turnState.pendingPlayerControlEffects?.length ?? 0) > 0
    || turnState.controlledPlayerTurn != null
  if (!hasControlState) return {}
  const activeSeatIds = new Set(seats
    .filter((seat) => seat.resumeToken && !seat.isEliminated)
    .map((seat) => seat.id))
  const pending = (turnState.pendingPlayerControlEffects ?? []).filter((effect) =>
    Number.isSafeInteger(effect?.controllerSeatId)
    && Number.isSafeInteger(effect?.targetSeatId)
    && Number.isSafeInteger(effect?.afterTurnNumber)
    && effect.afterTurnNumber >= 0
    && activeSeatIds.has(effect.controllerSeatId)
    && activeSeatIds.has(effect.targetSeatId))
  const nextTurnEffects = pending.filter((effect) =>
    effect.phase !== 'combat' && effect.targetSeatId === nextSeatId && effect.afterTurnNumber < nextTurnNumber)
  const selected = nextTurnEffects.at(-1)
  return {
    pendingPlayerControlEffects: pending.filter((effect) => !nextTurnEffects.includes(effect)),
    controlledPlayerTurn: selected
      ? {
        controllerSeatId: selected.controllerSeatId,
        targetSeatId: selected.targetSeatId,
        ...(selected.extraTurnAfter === true ? { extraTurnAfter: true } : {}),
      }
      : null,
  }
}

export function adjustCommandCounter(seat, zone, delta) {
  const field = zone === 'commander' ? 'commanderCount' : zone === 'partner' ? 'partnerCount' : null
  if (!field) return { ok: false, error: 'Choose a valid command zone.' }
  if (delta !== 2 && delta !== -2) return { ok: false, error: 'Command counters change two points at a time.' }

  seat[field] = Math.max(0, seat[field] + delta)
  return { ok: true }
}

export function adjustManaCounter(seat, color, delta) {
  if (!['white', 'blue', 'black', 'red', 'green', 'colorless'].includes(color)) {
    return { ok: false, error: 'Choose a valid mana color.' }
  }
  if (delta !== 1 && delta !== -1) return { ok: false, error: 'Mana counters change one point at a time.' }

  seat.manaCounters ??= { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  seat.manaCounters[color] = Math.max(0, seat.manaCounters[color] + delta)
  seat.snowManaCounters ??= { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
  seat.snowManaCounters[color] = Math.min(
    seat.snowManaCounters[color],
    seat.manaCounters[color],
  )
  if (delta < 0 && Array.isArray(seat.landManaProvenance)) {
    const index = seat.landManaProvenance.findLastIndex((entry) => entry.color === color)
    if (index >= 0) seat.landManaProvenance.splice(index, 1)
  }
  return { ok: true }
}

export function adjustCommanderDamage(seat, sourceSeatId, source, delta, sourceSeat = null) {
  if (!Number.isSafeInteger(sourceSeatId) || sourceSeatId === seat?.id
    || !['commander', 'partner'].includes(source)
    || (delta !== 1 && delta !== -1)) {
    return { ok: false, error: 'Choose a valid commander damage counter.' }
  }

  seat.commanderDamage ??= {}
  const sourceDamage = seat.commanderDamage[sourceSeatId] ?? { commander: 0, partner: 0 }
  const currentDamage = sourceDamage[source]
  if (!Number.isSafeInteger(currentDamage) || currentDamage < 0) sourceDamage[source] = 0
  sourceDamage[source] = Math.max(0, sourceDamage[source] + delta)
  seat.commanderDamage[sourceSeatId] = sourceDamage

  if (sourceSeat && typeof sourceSeat === 'object') {
    const cmdCardId = source === 'partner'
      ? (sourceSeat.partnerCommanderCard?.id ?? sourceSeat.commanderIds?.[1])
      : (sourceSeat.commanderCard?.id ?? sourceSeat.commanderIds?.[0])
    if (typeof cmdCardId === 'string' && cmdCardId.length > 0) {
      seat.commanderDamageByCardId ??= {}
      if (sourceDamage[source] > 0) {
        seat.commanderDamageByCardId[cmdCardId] = sourceDamage[source]
      } else {
        delete seat.commanderDamageByCardId[cmdCardId]
      }
    }
  }
  return { ok: true }
}

export function advanceTurn(seats, turnState, departingSeatId = null) {
  const activeSeats = seats
    .filter((seat) => seat.resumeToken && seat.id !== departingSeatId)
    .sort((first, second) => first.id - second.id)
  if (activeSeats.length === 0) {
    return {
      turnNumber: 0,
      activeSeatId: null,
      mulliganWindowOpen: turnState.mulliganWindowOpen === true,
      ...getNextTurnPlayerControlState(seats, turnState, null, 0),
    }
  }

  const nextSeat = activeSeats.find((seat) => seat.id > turnState.activeSeatId) ?? activeSeats[0]
  const nextTurnNumber = turnState.turnNumber + 1
  const playerControl = getNextTurnPlayerControlState(
    seats, turnState, nextSeat.id, nextTurnNumber,
  )
  return {
    turnNumber: nextTurnNumber,
    activeSeatId: nextSeat.id,
    gameStarted: turnState.gameStarted === true,
    mulliganWindowOpen: false,
    ...playerControl,
  }
}

export function disconnectSeat(seat, socketId, { recordGrace = true } = {}) {
  if (seat.ownerSocketId !== socketId) return false

  seat.ownerSocketId = null
  seat.lastDisconnectedSocketId = socketId
  seat.lastDisconnectedAt = recordGrace ? Date.now() : null
  return true
}

export function createDefaultSeat(id) {
  return {
    id,
    ownerSocketId: null,
    resumeToken: null,
    playerName: null,
    playerId: null,
    isAi: false,
    autoPassEnabled: false,
    priorityPassTarget: null,
    isEliminated: false,
    mainDeck: [],
    sideboard: [],
    sideboardCards: [],
    fetchableBasicLands: [],
    pendingDiscover: null,
    pendingCascade: null,
    pendingMadness: null,
    pendingLandcycling: null,
    pendingRulesChoice: null,
    attractionPile: [],
    contraptionPile: [],
    commanderCard: null,
    partnerCommanderCard: null,
    commanderIds: [],
    commanderCastCounts: {},
    companionCard: null,
    companionHasBeenCast: false,
    commanderCount: 0,
    partnerCount: 0,
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
    endOfTurnManaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
    snowManaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
    restrictedManaCounters: {},
    landManaProvenance: [],
    commanderDamage: {},
    commanderDamageByCardId: {},
    lifeTotal: 40,
    poisonCounters: 0,
    energyCounters: 0,
    radCounters: 0,
    experienceCounters: 0,
    ticketCounters: 0,
    speed: 0,
    stickerSheets: [],
    junkyardCards: [],
    lastAttractionRoll: null,
    scrapyardCards: [],
    crankSprocket: null,
    planarDeck: [],
    planarGraveyard: [],
    hasCityBlessing: false,
    hasEnduringStory: false,
    handCount: 0,
    handCards: [],
    graveyardCount: 0,
    graveyardCards: [],
    exileCount: 0,
    exileCards: [],
    battlefieldCards: [],
    phasedOutPermanentGroups: [],
    pendingInspection: null,
    pendingInspectionCount: 0,
  }
}

export function releaseSeat(seat, seats = [seat]) {
  seat.ownerSocketId = null
  seat.resumeToken = null
  delete seat.lastDisconnectedAt
  seat.playerName = null
  seat.playerId = null
  seat.isAi = false
  seat.priorityPassTarget = null
  seat.isEliminated = false
  delete seat.openingHandLockedIn
  seat.pendingInspection = null
  seat.pendingInspectionCount = 0
  if (seat.pendingDiscover) {
    seat.handCards.push(seat.pendingDiscover.card)
    seat.handCount = seat.handCards.length
  }
  seat.pendingDiscover = null
  if (seat.pendingCascade) resolveCascade(seat, 'bottom')
  seat.pendingCascade = null
  if (seat.pendingMadness) {
    seat.graveyardCards.push(seat.pendingMadness.card)
    seat.graveyardCount = seat.graveyardCards.length
    seat.pendingMadness = null
  }
  if (seat.pendingLandcycling) resolveLandcycling(seat, null, Math.random, false, undefined, seats)
}

export function resetSeat(seat) {
  releaseSeat(seat)
  const id = seat.id
  const name = seat.name
  for (const key of Object.keys(seat)) {
    delete seat[key]
  }
  Object.assign(seat, createDefaultSeat(id))
  if (name !== undefined) seat.name = name
}

export function resumeSeat(seats, socketId, resumeToken) {
  if (typeof resumeToken !== 'string' || !resumeToken) {
    return { ok: false, error: 'The seat resume token is invalid.' }
  }

  const seat = seats.find((item) => item.resumeToken === resumeToken)
  if (!seat) return { ok: false, error: 'That seat can no longer be resumed.' }
  if (seat.ownerSocketId && seat.ownerSocketId !== socketId) {
    return { ok: false, error: 'That seat is still connected in another tab.' }
  }

  seat.ownerSocketId = socketId
  delete seat.lastDisconnectedAt
  return { ok: true }
}

const VALID_VIEWED_ZONES = new Set(['library', 'graveyard', 'exile'])

export function createZoneViewers() {
  const viewers = new Map()

  return {
    set(socketId, viewerSeatId, targetSeatId, zone) {
      if (!VALID_VIEWED_ZONES.has(zone)
        || !Number.isSafeInteger(viewerSeatId)
        || !Number.isSafeInteger(targetSeatId)) return false
      viewers.set(`${socketId}:${zone}`, { viewerSeatId, targetSeatId, zone })
      return true
    },
    remove(socketId, zone) {
      if (zone) {
        viewers.delete(`${socketId}:${zone}`)
        return
      }
      for (const key of viewers.keys()) {
        if (key.startsWith(`${socketId}:`)) viewers.delete(key)
      }
    },
    clear() {
      viewers.clear()
    },
    list() {
      return [...viewers.values()]
    },
  }
}