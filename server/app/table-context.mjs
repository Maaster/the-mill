import { existsSync, rmSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { arrangeAiBattlefield, findBattlefieldSlot } from '../table/battlefield-layout.mjs'
import {
  getBattlefieldTriggeredAbilities,
  getCardLandRulesDefinitions,
  refreshBattlefieldRuleEffects,
} from '../card-rules.mjs'
import { getDamageDealtBySeatThisGame } from '../engine/damage-history.mjs'
import { getPlayerGameStats } from '../engine/player-stats.mjs'
import { landPlayOrigin } from '../engine/entry-origin.mjs'
import { normalizeCreatureType } from '../rules-mana/mana-restrictions.mjs'
import { recordGameResultForPlayers } from '../table/player-profiles.mjs'
import { shouldClearPassTarget } from '../table/priority-automation.mjs'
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
import { loadTableSnapshot, saveTableState } from '../table/table-store.mjs'
import { cloneWithSymbols } from '../util/clone-with-symbols.mjs'
import { createUndoStack } from '../table/undo-stack.mjs'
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
import { createPriorityRunner } from './priority-runner.mjs'

export function tableRoom(tableId) {
  return `table:${tableId}`
}

function createDefaultSeats() {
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
  enableResetVote = !testMode,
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
  const dungeonImageCache = new Map()
  const lookupDungeonImageUrl = (dungeonName) => {
    const key = String(dungeonName ?? '').trim().toLocaleLowerCase('en')
    if (!key) return ''
    if (dungeonImageCache.has(key)) return dungeonImageCache.get(key)
    const candidates = typeof cardCatalog?.findCardsByExactName === 'function'
      ? cardCatalog.findCardsByExactName(dungeonName)
      : []
    const match = candidates.find((candidate) =>
      typeof candidate?.type_line === 'string'
      && candidate.type_line.split('//', 1)[0].trim().toLocaleLowerCase('en').startsWith('dungeon')
      && typeof candidate?.imageUrl === 'string'
      && candidate.imageUrl.length > 0)
    const resolved = match?.imageUrl ?? ''
    if (resolved) dungeonImageCache.set(key, resolved)
    return resolved
  }
  const lookupFallbackTokenImageUrl = (tokenObj) => {
    if (typeof cardCatalog?.findDefaultTokenImage === 'function') {
      return cardCatalog.findDefaultTokenImage(tokenObj)
    }
    const name = String(tokenObj?.name ?? '').trim()
    if (!name || typeof cardCatalog?.findCardsByExactName !== 'function') return ''
    const candidates = cardCatalog.findCardsByExactName(name)
      .filter((c) => /\bToken\b/i.test(String(c?.type_line ?? '')) && typeof c?.imageUrl === 'string' && c.imageUrl.length > 0)
    return candidates.at(-1)?.imageUrl ?? ''
  }
  const hydrateSystemDungeonImages = (value) => {
    if (!value || typeof value !== 'object') return value
    if (Array.isArray(value)) {
      for (const item of value) hydrateSystemDungeonImages(item)
      return value
    }
    if (value.isSystemDungeon === true && !value.imageUrl && typeof value.name === 'string') {
      const url = lookupDungeonImageUrl(value.name)
      if (url) value.imageUrl = url
    }
    if (value.isToken === true && (!value.imageUrl || value.imageUrl === '/card-back.webp') && typeof value.name === 'string') {
      const url = lookupFallbackTokenImageUrl(value)
      if (url) value.imageUrl = url
    }
    for (const child of Object.values(value)) {
      if (child && typeof child === 'object') hydrateSystemDungeonImages(child)
    }
    return value
  }
  const withLocalImages = (value) => cardImageStore.resolveCardImagesInValue(hydrateSystemDungeonImages(value))
  let io = null
  let judgeService = null
  let aiSeatManager = null
  let pendingSaveTimer = null
  let pendingSaveArgs = null
  let shuttingDown = false
  let stateSeq = 1
  const undoStack = createUndoStack()
  const replayRecorder = createReplayRecorder({ tableId })
  let cachedReplay = null
  let pendingResetVote = null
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

  function beginShutdown({ flush = true } = {}) {
    if (shuttingDown) return false
    shuttingDown = true
    stopPriorityAutomation()
    if (!flush) {
      cancelPendingSave()
      return false
    }
    const flushed = flushPendingSave()
    if (persistState && replayPath && replayRecorder.frameCount > 0) {
      try {
        replayRecorder.saveGzippedSync(replayPath)
      } catch (error) {
        console.error('Unable to persist in-progress replay on shutdown:', error)
      }
    }
    return flushed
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

  const snapshot = loadTableSnapshot(
    loadSavedTableState ? tableStatePath : null,
    createDefaultSeats(),
    {
      beforeTurnStateHydrate: (loadedSeats) => {
        if (releasePersistedAiSeatsOnLoad) {
          for (const seat of loadedSeats) {
            if (seat.isAi === true) {
              releaseSeat(seat, loadedSeats)
              seat.isAi = false
            }
          }
        }
      },
    },
  )
  const seats = snapshot.seats
  let turnState = snapshot.turnState
  const initialGameLog = loadSavedTableState ? snapshot.gameLog : []

  if (loadSavedTableState && replayPath && existsSync(replayPath)) {
    const savedReplay = loadReplayGzipped(replayPath)
    if (savedReplay) {
      replayRecorder.hydrateFromJSON(savedReplay)
    }
  }

  function safeFindPlayableCardByName(name) {
    if (typeof cardCatalog?.findPlayableCardByName !== 'function') return null
    try {
      return cardCatalog.findPlayableCardByName(name) ?? null
    } catch {
      return null
    }
  }

  function hydrateLandRules(card) {
    if (!card || typeof card.type_line !== 'string' || !/\bLand\b/i.test(card.type_line)) return
    const catalogCard = safeFindPlayableCardByName(card.name)
    if (!catalogCard) return
    card.produced_mana = catalogCard.produced_mana ?? []
    card.landRulesDefinitions = getCardLandRulesDefinitions(catalogCard)
    card.landRulesDefinition = card.landRulesDefinitions[0] ?? null
  }

  function getCreatureTypeChoiceError(card, position) {
    const definition = getLandRulesDefinition(card)
    if (definition?.chooseCreatureTypeOnEntry !== true) return null
    const chosenCreatureType = normalizeCreatureType(position?.chosenCreatureType)
    let knownCreatureTypes = []
    try {
      knownCreatureTypes = typeof cardCatalog?.getCreatureTypes === 'function'
        ? cardCatalog.getCreatureTypes()
        : []
    } catch {
      knownCreatureTypes = []
    }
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
      seat.sideboardCards,
      seat.handCards,
      seat.graveyardCards,
      seat.exileCards,
      seat.battlefieldCards,
      seat.attractionPile,
      seat.junkyardCards,
      seat.contraptionPile,
      seat.scrapyardCards,
      [seat.commanderCard, seat.partnerCommanderCard, seat.companionCard],
      ...(seat.phasedOutPermanentGroups ?? []).map((group) =>
        (group?.cards ?? []).map((entry) => entry?.card ?? entry)),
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
      const catalogCard = safeFindPlayableCardByName(card.name)
      if (missingLoyalty && typeof catalogCard?.loyalty === 'string') card.loyalty = catalogCard.loyalty
      if (missingDefense && typeof catalogCard?.defense === 'string') card.defense = catalogCard.defense
    }
  }

  if (turnState.rulesEnabled) refreshBattlefieldRuleEffects(seats, turnState)
  let gameStatsRecorded = Boolean(turnState?.gameOver === true || getTableMeta?.()?.status === 'completed')
  let knownBattlefieldCardIds = new Set(seats.flatMap((seat) => seat.battlefieldCards.map((card) => card.id)))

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
    return turnState.gameStarted === true && turnState.gameOver !== true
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
    const sourceSeat = seats.find((candidate) => candidate.id === sourceSeatId)
    const sourceCmdIds = new Set([
      ...(Array.isArray(sourceSeat?.commanderIds) ? sourceSeat.commanderIds : []),
      sourceSeat?.commanderCard?.id,
      sourceSeat?.partnerCommanderCard?.id,
    ].filter((id) => typeof id === 'string'))
    for (const seat of seats) {
      delete seat.commanderDamage?.[sourceSeatId]
      if (seat.commanderDamageByCardId && sourceCmdIds.size > 0) {
        for (const cmdId of sourceCmdIds) delete seat.commanderDamageByCardId[cmdId]
      }
    }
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
    log.flushAllLifeLogs()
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
    replayRecorder.rewindTo({ seats, turnState, gameLog: log.gameLog })
    syncKnownBattlefieldCardIds()
    broadcastTable()
    return { ok: true, actionLabel: snapshot.actionLabel }
  }

  function syncKnownBattlefieldCardIds() {
    knownBattlefieldCardIds = new Set(seats.flatMap((seat) => seat.battlefieldCards.map((card) => card.id)))
  }

  function resetTableState({
    preserveClaims = false,
    removeAiSeats = true,
    clearZoneViewers = true,
    initialTurnState = null,
  } = {}) {
    const savedClaims = preserveClaims
      ? seats.map((seat) => (seat.isAi === true
        ? null
        : {
          ownerSocketId: seat.ownerSocketId,
          resumeToken: seat.resumeToken,
          playerName: seat.playerName,
          playerId: seat.playerId ?? null,
          autoPassEnabled: seat.autoPassEnabled === true,
        }))
      : null
    if (removeAiSeats !== false || preserveClaims) {
      aiSeatManager?.removeAllAiSeats?.()
    }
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
    pendingResetVote = null
    gameStatsRecorded = false
    undoStack.clear()
    replayRecorder.reset()
    cachedReplay = null
    if (persistState && replayPath && existsSync(replayPath)) {
      try {
        rmSync(replayPath, { force: true })
      } catch {
        // Ignore best-effort stale replay cleanup.
      }
    }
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

  const RESET_VOTE_TTL_MS = 60_000

  function getConnectedHumanSeats() {
    return seats.filter((s) => s.isAi !== true && Boolean(s.ownerSocketId))
  }

  function executeConfirmedReset() {
    pendingResetVote = null
    resetTableState({
      preserveClaims: false,
      removeAiSeats: true,
      clearZoneViewers: true,
    })
    broadcastTable()
    emitToTable('board-reset')
  }

  function initiateOrApproveResetVote(callerSeat) {
    const connectedHumans = getConnectedHumanSeats()
    if (!enableResetVote || connectedHumans.length <= 1) {
      executeConfirmedReset()
      return { ok: true, votePending: false }
    }
    if (!callerSeat) {
      return { ok: false, error: 'Only a seated player can reset the board.' }
    }
    if (pendingResetVote && Date.now() >= pendingResetVote.expiresAt) {
      pendingResetVote = null
    }
    if (!pendingResetVote) {
      const initiatorName = log.getGameLogPlayerName(callerSeat)
      pendingResetVote = {
        voteId: randomUUID(),
        initiatorSeatId: callerSeat.id,
        initiatorName,
        approvedSeatIds: new Set([callerSeat.id]),
        expiresAt: Date.now() + RESET_VOTE_TTL_MS,
      }
      emitToTable('reset-board-vote-requested', {
        voteId: pendingResetVote.voteId,
        initiatorSeatId: callerSeat.id,
        initiatorName,
        approvedCount: 1,
        requiredCount: connectedHumans.length,
      })
      return {
        ok: true,
        votePending: true,
        voteId: pendingResetVote.voteId,
      }
    }
    pendingResetVote.approvedSeatIds.add(callerSeat.id)
    if (connectedHumans.every((s) => pendingResetVote.approvedSeatIds.has(s.id))) {
      const resolvedId = pendingResetVote.voteId
      emitToTable('reset-board-vote-resolved', { voteId: resolvedId, approved: true })
      executeConfirmedReset()
      return { ok: true, votePending: false, approved: true }
    }
    return {
      ok: true,
      votePending: true,
      voteId: pendingResetVote.voteId,
    }
  }

  function respondToResetVote(callerSeat, payload = {}) {
    if (!callerSeat) {
      return { ok: false, error: 'Only a seated player can vote on resetting the table.' }
    }
    if (!pendingResetVote || Date.now() >= pendingResetVote.expiresAt) {
      pendingResetVote = null
      return { ok: false, error: 'There is no active table reset vote.' }
    }
    if (typeof payload?.voteId === 'string' && payload.voteId !== pendingResetVote.voteId) {
      return { ok: false, error: 'That table reset vote is no longer active.' }
    }
    const voteId = pendingResetVote.voteId
    if (payload?.approve !== true) {
      const declinedByName = log.getGameLogPlayerName(callerSeat)
      pendingResetVote = null
      emitToTable('reset-board-vote-resolved', {
        voteId,
        approved: false,
        declinedBySeatId: callerSeat.id,
        declinedByName,
      })
      return { ok: true, approved: false }
    }
    pendingResetVote.approvedSeatIds.add(callerSeat.id)
    const connectedHumans = getConnectedHumanSeats()
    if (connectedHumans.every((s) => pendingResetVote.approvedSeatIds.has(s.id))) {
      emitToTable('reset-board-vote-resolved', { voteId, approved: true })
      executeConfirmedReset()
      return { ok: true, approved: true, votePending: false }
    }
    return {
      ok: true,
      votePending: true,
      approvedCount: pendingResetVote.approvedSeatIds.size,
      requiredCount: connectedHumans.length,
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
        cachedReplay = null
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

  function saveReplayGzipped({ recordCurrent = true } = {}) {
    if (!persistState || !replayPath) return null
    try {
      if (recordCurrent && (turnState?.gameStarted === true || turnState?.gameOver === true || replayRecorder.frameCount === 0)) {
        replayRecorder.recordFrame({ seats, turnState, gameLog: log.gameLog, force: replayRecorder.frameCount === 0 })
      }
      if (replayRecorder.frameCount === 0) return null
      const stats = replayRecorder.saveGzippedSync(replayPath)
      cachedReplay = null
      return stats
    } catch (error) {
      console.error('Unable to persist gzipped replay:', error)
      return null
    }
  }

  function loadOrGetReplay() {
    if (replayRecorder.frameCount > 0) {
      return replayRecorder.toJSON()
    }
    if (cachedReplay) return cachedReplay
    if (replayPath) {
      const fromDisk = loadReplayGzipped(replayPath)
      if (fromDisk) {
        cachedReplay = fromDisk
        return fromDisk
      }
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

  let ctxRef = null
  const {
    applyPassPriorityForSeat,
    schedulePriorityAutomation,
    stopPriorityAutomation,
  } = createPriorityRunner({
    getCtx: () => ctxRef,
    autoPassDelayMs,
    isShuttingDown: () => shuttingDown,
    getTableMeta: () => getTableMeta?.() ?? null,
  })

  ctxRef = {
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
    markGameStatsRecorded: (recorded = true) => { gameStatsRecorded = Boolean(recorded) },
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
    initiateOrApproveResetVote,
    respondToResetVote,
    broadcastTable,
    applyPassPriorityForSeat,
    schedulePriorityAutomation,
    stopPriorityAutomation,
  }

  return ctxRef
}
