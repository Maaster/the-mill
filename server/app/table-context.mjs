import { arrangeAiBattlefield, findBattlefieldSlot } from '../table/battlefield-layout.mjs'
import {
  getBattlefieldTriggeredAbilities,
  getCardLandRulesDefinitions,
  refreshBattlefieldRuleEffects,
} from '../card-rules.mjs'
import {
  advanceCombatStep,
  advanceTurnWithCombat,
  getCombatStepLabel,
  passPriority,
  resolveCombatDamage,
} from '../combat-rules.mjs'
import { getDamageDealtBySeatThisGame } from '../engine/damage-history.mjs'
import { getPlayerGameStats } from '../engine/player-stats.mjs'
import { landPlayOrigin } from '../engine/entry-origin.mjs'
import { getRedactedFaceDownStackLabel, isFaceDownStackItem } from '../faces/face-down-identity.mjs'
import { normalizeCreatureType } from '../rules-mana/mana-restrictions.mjs'
import { recordGameResultForPlayers } from '../table/player-profiles.mjs'
import { evaluateSeatAutoPass, shouldClearPassTarget } from '../table/priority-automation.mjs'
import { withDerivationCache } from '../rules-characteristics.mjs'
import { getLandRulesDefinition, queueTriggeredAbilities } from '../rules-engine.mjs'
import {
  createDefaultSeat,
  getActingSeatForSocket,
  getSocketOwnedSeat,
  isSeatControlledBySocket,
  releaseSeat,
  resetSeat,
} from '../table/seat-session.mjs'
import { loadGameLog, loadTableState, loadTurnState, saveTableState } from '../table/table-store.mjs'
import { cloneWithSymbols, createUndoStack } from '../table/undo-stack.mjs'
import {
  createReplayRecorder,
  getReplaySummary as buildReplaySummary,
  loadReplayGzipped,
  reconstructReplayFrame,
} from '../table/replay-store.mjs'
import {
  serializeSeats as serializeSeatsView,
  serializeTurnStateForSocket as serializeTurnStateView,
} from '../table-view.mjs'
import { createGameLog } from './game-log.mjs'

export function tableRoom(tableId) {
  return `table:${tableId}`
}

export function createDefaultSeats() {
  return Array.from({ length: 4 }, (_, index) => createDefaultSeat(index + 1))
}

export function createDefaultTurnState() {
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
    gameOver: false,
    winnerSeatId: null,
    planechaseEnabled: false,
    planechaseSharedDeck: true,
    activePlanes: [],
    planarDieRollsThisTurn: 0,
    lastPlanarDieRoll: null,
  }
}

export function createTableContext({
  tableId = 'default',
  getTableMeta = null,
  onTableMutated = null,
  onTableReset = null,
  onGameOver = null,
  releasePersistedAiSeatsOnLoad = false,
  backendVersion,
  testMode,
  tableStatePath,
  replayPath = null,
  savedDecksPath,
  playersPath,
  staticDir,
  crPath,
  persistState,
  loadSavedTableState,
  persistSavedDecks,
  persistPlayers,
  defaultAutoPassEnabled,
  autoPassDelayMs,
  saveDebounceMs = 50,
  cardCatalog,
  cardImageStore,
  savedDecks,
  playerProfiles,
  zoneViewers,
}) {
  const withLocalImages = (value) => cardImageStore.resolveCardImagesInValue(value)
  let io = null
  let judgeService = null
  let aiSeatManager = null
  let priorityAutomationTimer = null
  let gameStatsRecorded = false
  let pendingSaveTimer = null
  let pendingSaveArgs = null
  let shuttingDown = false
  let stateSeq = 1
  const undoStack = createUndoStack()
  const replayRecorder = createReplayRecorder({ tableId })
  let cachedReplay = null
  const roomName = tableRoom(tableId)

  function emitToTable(event, ...args) {
    io?.to(roomName).emit(event, ...args)
  }

  function clearPendingSaveTimer() {
    if (pendingSaveTimer) {
      clearTimeout(pendingSaveTimer)
      pendingSaveTimer = null
    }
  }

  function cancelPendingSave() {
    clearPendingSaveTimer()
    pendingSaveArgs = null
  }

  function persistTableState(nextSeats = seats, nextTurnState = turnState, nextGameLog = log.gameLog) {
    clearPendingSaveTimer()
    pendingSaveArgs = null
    if (!persistState || shuttingDown) return
    saveTableState(tableStatePath, nextSeats, nextTurnState, nextGameLog)
  }

  function flushPendingSave() {
    if (!pendingSaveTimer && !pendingSaveArgs) return false
    const args = pendingSaveArgs
    clearPendingSaveTimer()
    pendingSaveArgs = null
    if (!persistState || !args) return false
    saveTableState(tableStatePath, args.seats, args.turnState, args.gameLog ?? log.gameLog)
    return true
  }

  function beginShutdown() {
    if (shuttingDown) return false
    shuttingDown = true
    stopPriorityAutomation()
    return flushPendingSave()
  }

  function scheduleTableStateSave(nextSeats = seats, nextTurnState = turnState, nextGameLog = log.gameLog) {
    if (!persistState || shuttingDown) return
    pendingSaveArgs = { seats: nextSeats, turnState: nextTurnState, gameLog: nextGameLog }
    if (pendingSaveTimer) return
    const delayMs = Number.isFinite(saveDebounceMs) && saveDebounceMs >= 0 ? saveDebounceMs : 50
    pendingSaveTimer = setTimeout(() => {
      pendingSaveTimer = null
      const args = pendingSaveArgs
      pendingSaveArgs = null
      if (!persistState || shuttingDown || !args) return
      try {
        saveTableState(tableStatePath, args.seats, args.turnState, args.gameLog ?? log.gameLog)
      } catch (error) {
        console.error('Unable to persist table state:', error)
      }
    }, delayMs)
    pendingSaveTimer.unref?.()
  }

  const seats = loadTableState(loadSavedTableState ? tableStatePath : null, createDefaultSeats())
  if (releasePersistedAiSeatsOnLoad) {
    for (const seat of seats) {
      if (seat.isAi === true) {
        releaseSeat(seat, seats)
        seat.isAi = false
      }
    }
  }

  function hydrateLandRules(card) {
    if (!card || typeof card.type_line !== 'string' || !/\bLand\b/i.test(card.type_line)) return
    const catalogCard = cardCatalog.findPlayableCardByName(card.name)
    if (!catalogCard) return
    card.produced_mana = catalogCard.produced_mana ?? []
    card.landRulesDefinitions = getCardLandRulesDefinitions(catalogCard)
    card.landRulesDefinition = card.landRulesDefinitions[0] ?? null
  }

  function getCreatureTypeChoiceError(card, position) {
    const definition = getLandRulesDefinition(card)
    if (definition?.chooseCreatureTypeOnEntry !== true) return null
    const chosenCreatureType = normalizeCreatureType(position?.chosenCreatureType)
    const knownCreatureTypes = cardCatalog.getCreatureTypes()
    const isKnownCreatureType = knownCreatureTypes.some((type) =>
      normalizeCreatureType(type) === chosenCreatureType)
    const isAllowedCreatureType = !Array.isArray(definition.chooseCreatureTypeOptions)
      || definition.chooseCreatureTypeOptions.some((type) =>
        normalizeCreatureType(type) === chosenCreatureType)
    return isKnownCreatureType && isAllowedCreatureType
      ? null
      : `Choose a creature type supported by the local card catalog for ${card.name}.`
  }

  // Startup hydration: land rules + Planeswalker loyalty / Battle defense backfill.
  for (const seat of seats) {
    const cardGroups = [
      seat.mainDeck,
      seat.sideboard,
      seat.handCards,
      seat.graveyardCards,
      seat.exileCards,
      seat.battlefieldCards,
      [seat.commanderCard, seat.companionCard],
      ...(seat.phasedOutPermanentGroups ?? []).map((group) => group.cards),
    ]
    for (const cards of cardGroups) {
      if (Array.isArray(cards)) {
        for (const card of cards) hydrateLandRules(card)
      }
    }
    for (const card of seat.battlefieldCards) {
      if (typeof card.type_line !== 'string') continue
      const missingLoyalty = /\bPlaneswalker\b/i.test(card.type_line) && typeof card.loyalty !== 'string'
      const missingDefense = /\bBattle\b/i.test(card.type_line) && typeof card.defense !== 'string'
      if (!missingLoyalty && !missingDefense) continue
      const catalogCard = cardCatalog.findPlayableCardByName(card.name)
      if (missingLoyalty && typeof catalogCard?.loyalty === 'string') card.loyalty = catalogCard.loyalty
      if (missingDefense && typeof catalogCard?.defense === 'string') card.defense = catalogCard.defense
    }
  }

  let turnState = loadTurnState(loadSavedTableState ? tableStatePath : null, seats)
  if (turnState.rulesEnabled) refreshBattlefieldRuleEffects(seats, turnState)
  let knownBattlefieldCardIds = new Set(seats.flatMap((seat) => seat.battlefieldCards.map((card) => card.id)))
  const initialGameLog = loadSavedTableState ? loadGameLog(tableStatePath) : []

  const log = createGameLog({
    getIo: () => io,
    emitToTable,
    getSeats: () => seats,
    getTurnState: () => turnState,
    initialEntries: initialGameLog,
    onLogMutated: () => {
      if (!shuttingDown) scheduleTableStateSave(seats, turnState, log.gameLog)
    },
  })

  function getOwnedSeat(socketId) {
    return getActingSeatForSocket(seats, turnState, socketId)
  }

  function getSocketSeat(socketId) {
    return getSocketOwnedSeat(seats, socketId)
  }

  function isGameOngoing() {
    return (turnState.gameStarted === true
      || (turnState.rulesEnabled === true && turnState.turnNumber > 0))
      && turnState.gameOver !== true
  }

  function requireActiveSeatedPlayer(socketId, actionLabel) {
    const seat = getOwnedSeat(socketId)
    if (!seat) return { ok: false, error: `Take a seat before ${actionLabel}.` }
    if (seat.isEliminated && isGameOngoing()) {
      return { ok: false, error: 'Eliminated players cannot influence an ongoing game.' }
    }
    return { ok: true, seat }
  }

  function canViewerSeeSeat(socketId, seat) {
    return seat.ownerSocketId === socketId
      || isSeatControlledBySocket(seats, turnState, socketId, seat.id)
  }

  function clearPlayerControlForSeat(seatId) {
    turnState.pendingPlayerControlEffects = (turnState.pendingPlayerControlEffects ?? [])
      .filter((effect) => effect.controllerSeatId !== seatId && effect.targetSeatId !== seatId)
    if (turnState.controlledPlayerTurn?.controllerSeatId === seatId
      || turnState.controlledPlayerTurn?.targetSeatId === seatId) {
      turnState.controlledPlayerTurn = null
    }
  }

  function clearCommanderDamageFromSeat(sourceSeatId) {
    for (const seat of seats) delete seat.commanderDamage?.[sourceSeatId]
  }

  function queueLandEntryTriggers(seat, cardId, additionalEvents = [], sourceZone = 'hand') {
    const card = seat.battlefieldCards.find((item) => item.id === cardId)
    if (!card) return 0
    const events = [...additionalEvents, {
      type: 'permanent-entered',
      cardId,
      seatId: seat.id,
      ownerSeatId: seat.id,
      name: card.name,
      scryfallUri: card.scryfall_uri,
      typeLine: card.type_line,
      keywords: card.keywords ?? [],
      keywordValues: card.keywordValues,
      tokens: card.tokens ?? [],
      sourceZone,
      // R1B: a played land enters from the zone it was played from (server/engine/entry-origin.mjs).
      ...(landPlayOrigin(sourceZone) ? { enteredFromZone: landPlayOrigin(sourceZone), enteredFromSeatId: card.ownerSeatId ?? seat.id } : {}),
      ...(Number.isSafeInteger(card.loreCounters)
        ? { chapterNumber: card.loreCounters }
        : {}),
    }, {
      type: 'land-played',
      cardId,
      seatId: seat.id,
      ownerSeatId: seat.id,
      name: card.name,
      typeLine: card.type_line,
      sourceZone,
    }]
    return queueTriggeredAbilities(
      seats,
      turnState,
      events,
      getBattlefieldTriggeredAbilities(seats, events, turnState),
    )
  }

  function serializeSeats(socketId) {
    const revealAll = getTableMeta?.()?.status === 'completed'
    return serializeSeatsView(seats, turnState, socketId, withLocalImages, { revealAll })
  }

  function serializeTurnStateForSocket(socketId) {
    const revealAll = getTableMeta?.()?.status === 'completed'
    const base = serializeTurnStateView(seats, turnState, socketId, withLocalImages, { revealAll })
    if (!base || typeof base !== 'object') return base
    return {
      ...base,
      undoState: undoStack.getState(),
    }
  }

  function captureUndoSnapshot(seat, actionLabel) {
    if (!seat || !Number.isSafeInteger(seat.id)) return null
    return undoStack.capture(seat.id, actionLabel, {
      seats,
      turnState,
      gameLog: log.gameLog,
    })
  }

  function commitUndoSnapshot(snapshot) {
    return undoStack.push(snapshot)
  }

  function clearUndoStack() {
    undoStack.clear()
  }

  function getUndoState() {
    return undoStack.getState()
  }

  function undoLastAction(seat) {
    if (!seat || !Number.isSafeInteger(seat.id)) {
      return { ok: false, error: 'Take a seat before undoing an action.' }
    }
    const popped = undoStack.popForSeat(seat.id)
    if (!popped.ok) return popped
    const { snapshot } = popped
    undoStack.restoreSeatsInPlace(seats, snapshot.seats)
    turnState = cloneWithSymbols(snapshot.turnState)
    log.restoreGameLog(snapshot.gameLog)
    syncKnownBattlefieldCardIds()
    broadcastTable()
    return { ok: true, actionLabel: snapshot.actionLabel }
  }

  function syncKnownBattlefieldCardIds() {
    knownBattlefieldCardIds = new Set(seats.flatMap((seat) => seat.battlefieldCards.map((card) => card.id)))
  }

  function resetTableState({
    preserveClaims = false,
    removeAiSeats = !preserveClaims,
    clearZoneViewers = true,
    initialTurnState = null,
  } = {}) {
    if (removeAiSeats && aiSeatManager) aiSeatManager.removeAllAiSeats()
    const savedClaims = preserveClaims
      ? seats.map((seat) => ({
        ownerSocketId: seat.ownerSocketId,
        resumeToken: seat.resumeToken,
        playerName: seat.playerName,
        playerId: seat.playerId ?? null,
        autoPassEnabled: seat.autoPassEnabled === true,
      }))
      : null
    log.clearGameLog()
    judgeService?.resetAll()
    emitToTable('judge-public-cleared')
    seats.forEach((seat, index) => {
      resetSeat(seat)
      if (savedClaims?.[index]) {
        seat.ownerSocketId = savedClaims[index].ownerSocketId
        seat.resumeToken = savedClaims[index].resumeToken
        seat.playerName = savedClaims[index].playerName
        seat.playerId = savedClaims[index].playerId
        seat.autoPassEnabled = savedClaims[index].autoPassEnabled
      } else {
        seat.autoPassEnabled = false
      }
      seat.priorityPassTarget = null
    })
    gameStatsRecorded = false
    undoStack.clear()
    replayRecorder.reset()
    cachedReplay = null
    turnState = initialTurnState ? { ...initialTurnState } : createDefaultTurnState()
    knownBattlefieldCardIds = new Set()
    if (clearZoneViewers) {
      zoneViewers.clear()
      emitToTable('zone-viewers', zoneViewers.list())
    }
    try {
      onTableReset?.()
    } catch (error) {
      console.error('Unable to reset table lifecycle metadata:', error)
    }
  }

  function broadcastTable() {
    if (shuttingDown) return
    log.logPublicReveals()
    if (turnState.rulesEnabled) refreshBattlefieldRuleEffects(seats, turnState)
    const currentBattlefieldCardIds = new Set()
    for (const seat of seats) {
      if (shouldClearPassTarget(seat.priorityPassTarget, turnState)) {
        seat.priorityPassTarget = null
      }
      for (const card of seat.battlefieldCards) {
        currentBattlefieldCardIds.add(card.id)
        if (!knownBattlefieldCardIds.has(card.id)) card.enteredTurnNumber = turnState.turnNumber
        if (!Number.isFinite(card.x) || !Number.isFinite(card.y)) {
          const pos = findBattlefieldSlot(seat, card)
          card.x = pos.x
          card.y = pos.y
        }
      }
      if (seat.isAi === true) {
        arrangeAiBattlefield(seat)
      }
    }
    knownBattlefieldCardIds = currentBattlefieldCardIds

    if (turnState?.gameStarted === true || turnState?.gameOver === true) {
      try {
        replayRecorder.recordFrame({ seats, turnState, gameLog: log.gameLog })
      } catch (error) {
        console.error('Unable to record replay frame:', error)
      }
    }

    if (turnState.gameOver === true && !gameStatsRecorded) {
      gameStatsRecorded = true
      undoStack.clear()
      try {
        recordGameResultForPlayers(
          playersPath,
          playerProfiles,
          {
            seats,
            winnerSeatId: turnState.winnerSeatId,
            damageDealtBySeatId: getDamageDealtBySeatThisGame(turnState),
            gameStats: getPlayerGameStats(turnState),
          },
          { persist: persistPlayers },
        )
      } catch (error) {
        console.error('Unable to persist player game stats:', error)
      }
      try {
        onGameOver?.()
      } catch (error) {
        console.error('Unable to archive completed table:', error)
      }
    } else if (turnState.gameOver !== true) {
      gameStatsRecorded = false
    }

    try {
      onTableMutated?.()
    } catch (error) {
      console.error('Unable to update table index metadata:', error)
    }

    try {
      scheduleTableStateSave(seats, turnState, log.gameLog)
    } catch (error) {
      console.error('Unable to persist table state:', error)
    }

    if (io) {
      stateSeq += 1
      const seq = stateSeq
      const roomSockets = io.sockets.adapter.rooms.get(roomName)
      if (roomSockets && roomSockets.size > 0) {
        withDerivationCache(seats, turnState, () => {
          for (const clientId of roomSockets) {
            const client = io.sockets.sockets.get(clientId)
            if (client) emitTableSyncToSocketUncached(client, seq)
          }
        })
      }
    }

    schedulePriorityAutomation()
  }

  function emitTableSyncToSocketUncached(client, seq = stateSeq) {
    const serializedTurnState = serializeTurnStateForSocket(client.id)
    const serializedSeats = serializeSeats(client.id)
    const tableMeta = getTableMeta?.() ?? undefined
    client.emit('table-sync', {
      seats: serializedSeats,
      turnState: serializedTurnState,
      stateSeq: seq,
      tableId,
      ...(tableMeta ? { tableMeta } : {}),
    })
    client.emit('turn-state', serializedTurnState)
    client.emit('table-state', serializedSeats)
  }

  function emitTableSyncToSocket(client) {
    withDerivationCache(seats, turnState, () => {
      emitTableSyncToSocketUncached(client, stateSeq)
    })
  }

  function applyPassPriorityForSeat(seat) {
    if (seats.some((item) => item.pendingMadness)) {
      return { ok: false, error: 'Resolve the pending Madness choice before passing priority.' }
    }
    const response = passPriority(seats, turnState, seat.id, getBattlefieldTriggeredAbilities)
    if (!response.ok) {
      if (
        Number.isSafeInteger(response.attackerCorrectionSeatId)
        && seat.id !== response.attackerCorrectionSeatId
      ) {
        turnState = {
          ...turnState,
          prioritySeatId: response.attackerCorrectionSeatId,
          passedPrioritySeatIds: [],
          attackerCorrectionRequired: true,
        }
        if (response.error) log.appendGameLogEntry(response.error, 'card')
        broadcastTable()
        return {
          ok: true,
          warning: response.error,
          attackerCorrectionRequired: true,
        }
      }
      return response
    }
    turnState = response.turnState
    for (let index = 0; index < (response.drawnCount ?? (response.drewCard ? 1 : 0)); index += 1) {
      log.recordCardMove(seat, undefined, 'library', 'hand', true)
    }
    if (response.warning) log.appendGameLogEntry(response.warning, 'card')
    const { eliminatedSeatIds } = log.logRulesResolutionEvents(response, {
      actingSeat: seat,
      logStackResolution: Boolean(response.stackObject),
      logTurnTransition: Boolean(response.stackObject),
      logGameOver: true,
      includeEvents: Boolean(response.stackObject),
    })
    if (!turnState.gameOver && !response.stackObject && !response.pendingKeywordChoice
      && turnState.step && !response.blockerCorrectionRequired) {
      log.appendGameLogEntry(
        `${log.getGameLogPlayerName(seats.find((item) => item.id === turnState.activeSeatId))} advanced to ${getCombatStepLabel(turnState.step)}.`,
        'card',
      )
    }
    if (response.stackObject || response.turnEnded || turnState.gameOver) {
      undoStack.clear()
    }
    broadcastTable()
    return {
      ok: true,
      warning: response.warning,
      eliminatedSeatIds,
      queuedTriggerCount: response.queuedTriggerCount ?? 0,
      ...(response.waitingForChoice || response.pendingKeywordChoice ? { waitingForChoice: true } : {}),
      ...(response.stackObject ? {
        stackResolution: {
          label: isFaceDownStackItem(response.stackObject) && response.stackObject.controllerSeatId !== seat.id
            ? getRedactedFaceDownStackLabel(response.stackObject)
            : response.stackObject.label,
          queuedTriggerCount: response.queuedTriggerCount ?? 0,
          events: (response.events ?? []).map((event) => ({ type: event.type })),
        },
      } : {}),
    }
  }

  function stopPriorityAutomation() {
    if (priorityAutomationTimer) {
      clearTimeout(priorityAutomationTimer)
      priorityAutomationTimer = null
    }
  }

  function schedulePriorityAutomation() {
    stopPriorityAutomation()
    if (shuttingDown) return
    const status = getTableMeta?.()?.status
    if (status && status !== 'active') return
    if (!turnState?.rulesEnabled || turnState.gameOver
      || turnState.mulliganWindowOpen === true
      || turnState.pregameWindow) {
      return
    }
    const isUnresolvedCombatDamage = (turnState.step === 'firstStrikeDamage' || turnState.step === 'combatDamage')
      && !turnState.damageResolved
    const actingSeatId = turnState.step === 'untap' || isUnresolvedCombatDamage
      ? turnState.activeSeatId
      : turnState.prioritySeatId
    if (!Number.isSafeInteger(actingSeatId)) return
    const actingSeat = seats.find((seat) => seat.id === actingSeatId)
    if (!actingSeat || !actingSeat.resumeToken || actingSeat.isEliminated || actingSeat.isAi === true) return
    if (!actingSeat.ownerSocketId) return
    if (!actingSeat.priorityPassTarget && actingSeat.autoPassEnabled !== true) return

    priorityAutomationTimer = setTimeout(() => {
      priorityAutomationTimer = null
      try {
        runPriorityAutomationStep()
      } catch (error) {
        console.error('Priority automation error:', error)
      }
    }, autoPassDelayMs)
  }

  function runPriorityAutomationStep() {
    if (!turnState?.rulesEnabled || turnState.gameOver) return
    const isUnresolvedCombatDamage = (turnState.step === 'firstStrikeDamage' || turnState.step === 'combatDamage')
      && !turnState.damageResolved
    const actingSeatId = turnState.step === 'untap' || isUnresolvedCombatDamage
      ? turnState.activeSeatId
      : turnState.prioritySeatId
    if (!Number.isSafeInteger(actingSeatId)) return
    const actingSeat = seats.find((seat) => seat.id === actingSeatId)
    if (!actingSeat || !actingSeat.resumeToken || actingSeat.isEliminated || actingSeat.isAi === true) return
    if (!actingSeat.ownerSocketId) return
    if (!actingSeat.priorityPassTarget && actingSeat.autoPassEnabled !== true) return

    const serialized = serializeSeats(actingSeat.ownerSocketId)
    const verdict = evaluateSeatAutoPass(serialized, turnState, actingSeat)
    if (verdict.clearPassTarget && actingSeat.priorityPassTarget) {
      actingSeat.priorityPassTarget = null
      if (!verdict.shouldPass) {
        broadcastTable()
        return
      }
    }
    if (!verdict.shouldPass) return

    if (verdict.viaUntap) {
      const response = advanceCombatStep(seats, turnState, getBattlefieldTriggeredAbilities, [])
      if (!response.ok) {
        actingSeat.priorityPassTarget = null
        broadcastTable()
        return
      }
      turnState = response.turnState
      for (let index = 0; index < (response.drawnCount ?? (response.drewCard ? 1 : 0)); index += 1) {
        log.recordCardMove(actingSeat, undefined, 'library', 'hand', true)
      }
      if (response.warning) log.appendGameLogEntry(response.warning, 'card')
      log.logRulesResolutionEvents(response, {
        actingSeat,
        logTurnTransition: true,
        logGameOver: true,
      })
      if (!turnState.gameOver && turnState.step) {
        log.appendGameLogEntry(
          `${log.getGameLogPlayerName(seats.find((item) => item.id === turnState.activeSeatId))} advanced to ${getCombatStepLabel(turnState.step)}.`,
          'card',
        )
      }
      broadcastTable()
      return
    }

    if (verdict.viaCombatDamage) {
      const response = resolveCombatDamage(seats, turnState, getBattlefieldTriggeredAbilities)
      if (!response.ok) {
        actingSeat.priorityPassTarget = null
        broadcastTable()
        return
      }
      if (response.pendingKeywordChoice) {
        turnState = {
          ...turnState,
          prioritySeatId: null,
          passedPrioritySeatIds: [],
        }
        broadcastTable()
        return
      }
      turnState = response.turnEnded
        ? advanceTurnWithCombat(seats, { ...turnState, damageResolved: true })
        : {
          ...turnState,
          step: response.gameOver ? null : turnState.step,
          activeSeatId: response.gameOver ? null : turnState.activeSeatId,
          damageResolved: true,
          prioritySeatId: response.gameOver ? null : turnState.activeSeatId,
          passedPrioritySeatIds: [],
          gameOver: response.gameOver,
          winnerSeatId: response.winnerSeatId,
        }
      log.logRulesResolutionEvents(response, {
        actingSeat,
        logTurnTransition: true,
        logGameOver: true,
      })
      broadcastTable()
      return
    }

    const passed = applyPassPriorityForSeat(actingSeat)
    if (!passed.ok) {
      actingSeat.priorityPassTarget = null
      broadcastTable()
    }
  }

  function saveReplayGzipped() {
    if (!persistState || !replayPath) return null
    try {
      replayRecorder.recordFrame({ seats, turnState, gameLog: log.gameLog, force: replayRecorder.frameCount === 0 })
      const stats = replayRecorder.saveGzippedSync(replayPath)
      cachedReplay = null
      return stats
    } catch (error) {
      console.error('Unable to persist gzipped replay:', error)
      return null
    }
  }

  function loadOrGetReplay() {
    if (cachedReplay) return cachedReplay
    if (replayPath) {
      const fromDisk = loadReplayGzipped(replayPath)
      if (fromDisk) {
        cachedReplay = fromDisk
        return fromDisk
      }
    }
    if (replayRecorder.frameCount > 0) {
      return replayRecorder.toJSON()
    }
    return null
  }

  function getReplaySummary() {
    const replay = loadOrGetReplay()
    return buildReplaySummary(replay)
  }

  function getReplayFrame(frameIndex) {
    const replay = loadOrGetReplay()
    if (!replay) return null
    const frame = reconstructReplayFrame(replay, frameIndex)
    if (!frame) return null
    return {
      ...frame,
      frameCount: replay.frames.length,
      seats: serializeSeatsView(frame.seats, frame.turnState, null, withLocalImages, { revealAll: true }),
      turnState: serializeTurnStateView(frame.seats, frame.turnState, null, withLocalImages, { revealAll: true }),
    }
  }

  return {
    tableId,
    roomName,
    emitToTable,
    getTableMeta: () => getTableMeta?.() ?? null,
    backendVersion,
    testMode,
    tableStatePath,
    savedDecksPath,
    playersPath,
    staticDir,
    crPath,
    persistSavedDecks,
    persistPlayers,
    defaultAutoPassEnabled,
    cardCatalog,
    cardImageStore,
    withLocalImages,
    savedDecks,
    playerProfiles,
    zoneViewers,
    seats,
    log,
    get io() { return io },
    set io(nextIo) { io = nextIo },
    get judgeService() { return judgeService },
    set judgeService(nextJudgeService) { judgeService = nextJudgeService },
    get aiSeatManager() { return aiSeatManager },
    set aiSeatManager(nextAiSeatManager) { aiSeatManager = nextAiSeatManager },
    getTurnState: () => turnState,
    setTurnState: (nextTurnState) => { turnState = nextTurnState },
    persistTableState,
    flushPendingSave,
    flushTableStateSave: flushPendingSave,
    beginShutdown,
    cancelPendingSave,
    isShuttingDown: () => shuttingDown,
    hydrateLandRules,
    getCreatureTypeChoiceError,
    getOwnedSeat,
    getSocketSeat,
    isGameOngoing,
    requireActiveSeatedPlayer,
    canViewerSeeSeat,
    clearPlayerControlForSeat,
    clearCommanderDamageFromSeat,
    queueLandEntryTriggers,
    serializeSeats,
    serializeTurnStateForSocket,
    captureUndoSnapshot,
    commitUndoSnapshot,
    clearUndoStack,
    getUndoState,
    undoLastAction,
    saveReplayGzipped,
    getReplaySummary,
    getReplayFrame,
    emitTableSyncToSocket,
    syncKnownBattlefieldCardIds,
    resetTableState,
    broadcastTable,
    applyPassPriorityForSeat,
    schedulePriorityAutomation,
    stopPriorityAutomation,
  }
}
