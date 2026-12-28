// Server-side AI seat manager (#359).
// Connects each AI seat through a loopback Socket.IO client so the AI ONLY ever
// sees its own seat's redacted `table-state` / `turn-state` from `server/table-view.mjs`
// and submits every move through the normal rules-validated server handlers.

import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { getBuiltinFallbackDecks, loadDeckPool } from './deck-loader.mjs'
import { createRng, resolveAiSeatConfig } from './bot-core.mjs'
import {
  buildStateFingerprint,
  connectBotSocket,
  emitAck,
  executeActionWithRetries,
  selectBotAction,
  selectBotActionAsync,
} from './socket-bot-driver.mjs'

const MAX_SAME_FP_ATTEMPTS = 25

function isCommanderReadyDeck(deck) {
  const cmdCount = deck?.commanderCards?.length ?? 0
  const expectedMain = cmdCount === 2 ? 98 : 99
  return cmdCount > 0 && (deck?.mainDeck?.length ?? 0) === expectedMain
}

export function createAiSeatManager({
  tableId = 'default',
  getServerUrl,
  seats,
  getTurnState,
  savedDecks,
  cardCatalog,
  aiDecksDir = resolve('data/ai-decks'),
  defaultStepDelayMs = 450,
  internalAiToken = null,
  onSeatMutated = null,
}) {
  const activeBots = new Map()
  const pendingSeatAdditions = new Set()
  let cachedPoolDecks = null
  let lifecycleEpoch = 0

  function getPoolDecks(forceReload = false) {
    if (!forceReload && cachedPoolDecks !== null) return cachedPoolDecks
    if (!aiDecksDir || !existsSync(aiDecksDir)) {
      cachedPoolDecks = []
      return cachedPoolDecks
    }
    const { decks } = loadDeckPool({
      decksDir: aiDecksDir,
      catalog: cardCatalog,
      allowPartial: true,
    })
    cachedPoolDecks = decks
    return cachedPoolDecks
  }

  function listAvailableDecks() {
    const items = []
    const pool = getPoolDecks(true)
    for (const d of pool) {
      const cmdCount = d.commanderCards?.length ?? 0
      items.push({
        id: `pool:${d.deckName}`,
        source: 'pool',
        deckName: d.deckName,
        commanderName: d.commanderCards?.[0]?.name ?? null,
        cardCount: (d.mainDeck?.length ?? 0) + cmdCount,
        commanderReady: isCommanderReadyDeck(d),
      })
    }
    for (const d of savedDecks ?? []) {
      const cmdCount = d.commanderCards?.length ?? 0
      items.push({
        id: `saved:${d.id}`,
        source: 'saved',
        savedDeckId: d.id,
        deckName: d.name,
        commanderName: d.commanderCards?.[0]?.name ?? null,
        cardCount: (d.mainDeck?.length ?? 0) + cmdCount,
        commanderReady: isCommanderReadyDeck(d),
      })
    }
    if (!items.some((item) => item.commanderReady)) {
      for (const d of getBuiltinFallbackDecks(cardCatalog)) {
        const cmdCount = d.commanderCards?.length ?? 0
        items.push({
          id: `pool:${d.deckName}`,
          source: 'pool',
          deckName: d.deckName,
          commanderName: d.commanderCards?.[0]?.name ?? null,
          cardCount: (d.mainDeck?.length ?? 0) + cmdCount,
          commanderReady: isCommanderReadyDeck(d),
        })
      }
    }
    return items
  }

  function resolveDeckSelection({ deckSource = 'random', deckId = null } = {}) {
    if (deckSource === 'saved' && deckId) {
      const cleanId = String(deckId).replace(/^saved:/, '')
      const found = (savedDecks ?? []).find((d) => d.id === cleanId)
      if (!found) return { ok: false, error: 'Selected saved deck was not found.' }
      return {
        ok: true,
        deck: {
          deckName: found.name,
          mainDeck: found.mainDeck,
          commanderCards: found.commanderCards ?? [],
          sideboard: found.sideboard ?? [],
        },
      }
    }

    if (deckSource === 'pool' && deckId) {
      const cleanName = String(deckId).replace(/^pool:/, '')
      const found = getPoolDecks(true).find((d) => d.deckName === cleanName)
        ?? getBuiltinFallbackDecks(cardCatalog).find((d) => d.deckName === cleanName)
      if (!found) return { ok: false, error: 'Selected AI deck was not found.' }
      return { ok: true, deck: found }
    }

    const poolReady = getPoolDecks(true).filter(isCommanderReadyDeck)
    const savedReady = (savedDecks ?? [])
      .filter(isCommanderReadyDeck)
      .map((d) => ({
        deckName: d.name,
        mainDeck: d.mainDeck,
        commanderCards: d.commanderCards ?? [],
        sideboard: d.sideboard ?? [],
      }))

    const candidates = poolReady.length > 0
      ? poolReady
      : savedReady.length > 0
        ? savedReady
        : getBuiltinFallbackDecks(cardCatalog).filter(isCommanderReadyDeck)
    if (candidates.length === 0) {
      return { ok: false, error: 'No Commander-ready deck available in data/ai-decks/ or Saved Decks.' }
    }
    const picked = candidates[Math.floor(Math.random() * candidates.length)]
    return { ok: true, deck: picked }
  }

  async function connectAndCreateBotSession({
    seatId,
    serverUrl,
    policy = 'v1',
    stepDelayMs = defaultStepDelayMs,
    seed = null,
    startEpoch,
    connectErrorPrefix = 'Unable to connect AI seat',
  }) {
    let bot = null
    let scheduleTick = () => {}

    let conn
    try {
      conn = await connectBotSocket(serverUrl, {
        timeoutMs: 5000,
        tableId,
        auth: internalAiToken ? { internalAiToken } : null,
        onStateChange: (nextState) => {
          if (!bot || !bot.ready || bot.stopped || startEpoch !== lifecycleEpoch) return
          if (bot.halted) {
            const nextFp = buildStateFingerprint(nextState.seats, nextState.turnState, seatId)
            const fpChanged = Boolean(nextFp) && nextFp !== bot.haltedFp
            const seqAdvanced = typeof nextState.stateSeq === 'number'
              && nextState.stateSeq > bot.haltedStateSeq
              && bot.sameFpCount < MAX_SAME_FP_ATTEMPTS
            if (!fpChanged && !seqAdvanced) return
            bot.halted = false
            if (!fpChanged && seqAdvanced) {
              bot.failedActionKeys.clear()
              bot.consecutiveRejections = 0
            }
          }
          scheduleTick()
        },
        onDisconnect: () => {
          if (!bot) return
          bot.stopped = true
          if (bot.timer) {
            clearTimeout(bot.timer)
            bot.timer = null
          }
          if (activeBots.get(seatId) === bot) {
            activeBots.delete(seatId)
          }
        },
      })
    } catch (err) {
      return {
        ok: false,
        error: `${connectErrorPrefix}: ${err instanceof Error ? err.message : String(err)}`,
      }
    }

    if (startEpoch !== lifecycleEpoch) {
      conn.socket.disconnect()
      return { ok: false, cancelled: true, error: 'AI seat lifecycle cancelled during connection.' }
    }

    const { socket, state } = conn
    const resolvedDelay = Math.max(10, Number(stepDelayMs ?? defaultStepDelayMs) || 450)

    bot = {
      seatId,
      socket,
      state,
      policy,
      stepDelayMs: resolvedDelay,
      rng: createRng(seed ?? Date.now() + seatId * 997),
      ready: false,
      timer: null,
      busy: false,
      stopped: false,
      lastTurnNumber: -1,
      actionsThisTurn: 0,
      lastFp: '',
      sameFpCount: 0,
      consecutiveRejections: 0,
      halted: false,
      haltedFp: '',
      haltedStateSeq: 0,
      failedActionKeys: new Set(),
      activationCounts: new Map(),
      payCostAttempts: new Map(),
      mulligansTaken: 0,
    }

    const getVersionTag = () => `${state.stateSeq ?? 0}:${state.seatsVersion ?? 0}:${state.turnVersion ?? 0}`
    const haltUntilNewState = (fp) => {
      bot.halted = true
      bot.haltedFp = fp
      bot.haltedStateSeq = state.stateSeq ?? 0
    }

    const runStep = async () => {
      if (bot.stopped || bot.halted || bot.busy || !bot.ready || startEpoch !== lifecycleEpoch) return
      const sView = state.seats
      const tView = state.turnState
      if (!sView || !tView || tView.gameOver) return
      if (!tView.gameStarted && !tView.rulesEnabled) return

      const turnNum = tView.turnNumber ?? 0
      if (turnNum !== bot.lastTurnNumber) {
        bot.lastTurnNumber = turnNum
        bot.actionsThisTurn = 0
        bot.activationCounts.clear()
        bot.payCostAttempts.clear()
      }

      const fp = buildStateFingerprint(sView, tView, seatId)
      if (fp !== bot.lastFp) {
        bot.lastFp = fp
        bot.sameFpCount = 0
        bot.consecutiveRejections = 0
        bot.failedActionKeys.clear()
      }

      if (bot.sameFpCount >= MAX_SAME_FP_ATTEMPTS) {
        haltUntilNewState(fp)
        return
      }

      bot.busy = true
      const preVersionTag = getVersionTag()
      try {
        const action = await selectBotActionAsync({
          seats: sView,
          turnState: tView,
          seatId,
          rng: bot.rng,
          policy: bot.policy,
          failedActionKeys: bot.failedActionKeys,
          activationCounts: bot.activationCounts,
          payCostAttempts: bot.payCostAttempts,
          mulligansTaken: bot.mulligansTaken,
          forcePass: bot.actionsThisTurn >= 60,
        })
        if (bot.stopped || startEpoch !== lifecycleEpoch) return
        if (getVersionTag() !== preVersionTag) return
        if (!action) {
          if (bot.consecutiveRejections > 0 || bot.failedActionKeys.size > 0) {
            haltUntilNewState(fp)
          }
          return
        }

        bot.sameFpCount += 1
        bot.actionsThisTurn += 1
        if (action.kind === 'mulligan') bot.mulligansTaken += 1
        if (action.capKey) {
          bot.activationCounts.set(action.capKey, (bot.activationCounts.get(action.capKey) ?? 0) + 1)
        }

        const execRes = await executeActionWithRetries({
          socket,
          clientState: state,
          seatId,
          action,
          rng: bot.rng,
          isStopped: () => bot.stopped || startEpoch !== lifecycleEpoch,
        })

        if (action.payCostDecisionId && (!execRes.ok || !execRes.pendingReplacementOrder)) {
          bot.payCostAttempts.set(
            action.payCostDecisionId,
            (bot.payCostAttempts.get(action.payCostDecisionId) ?? 0) + 1,
          )
        }

        if (execRes.ok) {
          bot.consecutiveRejections = 0
        } else {
          bot.consecutiveRejections += 1
          if (
            action.kind === 'pass-priority'
            && (tView.step === 'declareAttackers' || tView.step === 'declareBlockers')
            && /\b(must attack|attack alone|must block|blocked by)\b/i.test(String(execRes.error ?? ''))
          ) {
            bot.failedActionKeys.add('pass-priority:combat-decl')
          }
          if (action.actionKey) {
            bot.failedActionKeys.add(action.actionKey)
          }
          if (!bot.stopped && startEpoch === lifecycleEpoch && getVersionTag() === preVersionTag) {
            const remainingAction = selectBotAction({
              seats: state.seats,
              turnState: state.turnState,
              seatId,
              rng: bot.rng,
              policy: bot.policy,
              failedActionKeys: bot.failedActionKeys,
              activationCounts: bot.activationCounts,
              payCostAttempts: bot.payCostAttempts,
              mulligansTaken: bot.mulligansTaken,
              forcePass: bot.actionsThisTurn >= 60,
            })
            if (!remainingAction || (!action.actionKey && bot.consecutiveRejections >= 3)) {
              haltUntilNewState(fp)
            }
          }
        }
      } finally {
        bot.busy = false
        if (!bot.stopped && !bot.halted && bot.ready && startEpoch === lifecycleEpoch) {
          scheduleTick()
        }
      }
    }

    scheduleTick = () => {
      if (!bot || !bot.ready || bot.stopped || bot.halted || bot.busy || bot.timer || startEpoch !== lifecycleEpoch) {
        return
      }
      bot.timer = setTimeout(() => {
        bot.timer = null
        void runStep()
      }, bot.stepDelayMs)
    }

    const activate = () => {
      bot.ready = true
      activeBots.set(seatId, bot)
      if (state.seats && state.turnState) {
        scheduleTick()
      }
    }

    return { ok: true, bot, socket, state, activate }
  }

  async function addAiSeat({
    seatId,
    deckSource = 'random',
    deckId = null,
    aiName = null,
    difficulty = undefined,
    policy = undefined,
    stepDelayMs = defaultStepDelayMs,
    seed = null,
  } = {}) {
    const { policy: resolvedPolicy, difficulty: resolvedDifficulty } = resolveAiSeatConfig({
      difficulty,
      policy,
    })
    const id = Number(seatId)
    if (!Number.isInteger(id) || id < 1 || id > seats.length) {
      return { ok: false, error: 'Choose a valid seat (1-4).' }
    }
    const seat = seats.find((s) => s.id === id)
    if (!seat) return { ok: false, error: 'That seat does not exist.' }
    if (seat.resumeToken || activeBots.has(id) || pendingSeatAdditions.has(id)) {
      return { ok: false, error: `Seat ${id} is already occupied.` }
    }
    const ts = getTurnState()
    if (ts?.gameStarted) {
      return { ok: false, error: 'Add AI opponents before starting the game.' }
    }

    const deckRes = resolveDeckSelection({ deckSource, deckId })
    if (!deckRes.ok) return deckRes
    const deck = deckRes.deck

    const serverUrl = getServerUrl()
    if (!serverUrl) {
      return { ok: false, error: 'Server is not listening yet.' }
    }

    const startEpoch = lifecycleEpoch
    const previousPlayerName = seat.playerName
    pendingSeatAdditions.add(id)
    try {
      const sessionRes = await connectAndCreateBotSession({
        seatId: id,
        serverUrl,
        policy: resolvedPolicy,
        stepDelayMs,
        seed,
        startEpoch,
        connectErrorPrefix: 'Unable to connect AI seat',
      })
      if (!sessionRes.ok) return sessionRes

      const { socket, activate } = sessionRes

      const claimRes = await emitAck(socket, 'claim-seat', id)
      if (startEpoch !== lifecycleEpoch) {
        socket.disconnect()
        return { ok: false, cancelled: true, error: 'AI seat setup cancelled.' }
      }
      if (!claimRes?.ok) {
        socket.disconnect()
        return { ok: false, error: claimRes?.error ?? 'AI could not claim seat.' }
      }

      // Mark seat as AI BEFORE import-deck so server skips saving duplicate saved-decks entries
      const appliedAiConfig = {
        policy: resolvedPolicy,
        difficulty: resolvedDifficulty,
        stepDelayMs: Math.max(10, Number(stepDelayMs ?? defaultStepDelayMs) || 450),
        deckName: deck.deckName,
      }
      seat.isAi = true
      seat.aiConfig = appliedAiConfig
      const cleanName = typeof aiName === 'string' && aiName.trim()
        ? aiName.trim().slice(0, 32)
        : `AI (${deck.deckName})`.slice(0, 32)
      seat.playerName = cleanName

      const restoreDirtySeat = () => {
        if (seat.aiConfig === appliedAiConfig || seat.isAi === true) {
          seat.isAi = false
          seat.aiConfig = null
          seat.playerName = previousPlayerName
        }
      }

      const importRes = await emitAck(socket, 'import-deck', {
        deckName: deck.deckName,
        mainDeck: deck.mainDeck,
        commanderCards: deck.commanderCards ?? [],
        sideboard: deck.sideboard ?? [],
      })
      if (startEpoch !== lifecycleEpoch) {
        restoreDirtySeat()
        socket.disconnect()
        return { ok: false, cancelled: true, error: 'AI seat setup cancelled.' }
      }
      if (!importRes?.ok) {
        await emitAck(socket, 'leave-seat')
        restoreDirtySeat()
        socket.disconnect()
        return { ok: false, error: `AI failed to load deck "${deck.deckName}": ${importRes?.error}` }
      }

      activate()
      if (onSeatMutated) onSeatMutated()

      return {
        ok: true,
        seatId: id,
        playerName: seat.playerName,
        deckName: deck.deckName,
        policy: resolvedPolicy,
        difficulty: resolvedDifficulty,
      }
    } finally {
      pendingSeatAdditions.delete(id)
    }
  }

  async function removeAiSeat(seatId) {
    const id = Number(seatId)
    const seat = seats.find((s) => s.id === id)
    const bot = activeBots.get(id)
    if (!bot && !seat?.isAi) {
      return { ok: false, error: `Seat ${id} is not controlled by an AI.` }
    }
    if (bot) {
      bot.stopped = true
      if (bot.timer) {
        clearTimeout(bot.timer)
        bot.timer = null
      }
      activeBots.delete(id)
      try {
        await emitAck(bot.socket, 'leave-seat', undefined, 1500)
      } catch {
        // Ignore disconnect race
      }
      bot.socket.disconnect()
    }
    if (seat) {
      seat.isAi = false
      seat.aiConfig = null
    }
    if (onSeatMutated) onSeatMutated()
    return { ok: true, seatId: id }
  }

  function detachAllAiSeats() {
    lifecycleEpoch += 1
    for (const [id, bot] of [...activeBots.entries()]) {
      bot.stopped = true
      if (bot.timer) {
        clearTimeout(bot.timer)
        bot.timer = null
      }
      bot.socket.disconnect()
      activeBots.delete(id)
    }
  }

  function removeAllAiSeats() {
    detachAllAiSeats()
    for (const seat of seats) {
      if (seat.isAi) seat.isAi = false
      if (seat.aiConfig) seat.aiConfig = null
    }
  }

  async function reattachAiSeat(seat) {
    const id = Number(seat?.id)
    if (!seat || seat.isAi !== true || !seat.resumeToken) {
      return { ok: false, error: 'Seat is not a persisted AI seat.' }
    }
    if (activeBots.has(id) || pendingSeatAdditions.has(id)) {
      return { ok: true, seatId: id, alreadyAttached: true }
    }
    const serverUrl = getServerUrl()
    if (!serverUrl) {
      return { ok: false, error: 'Server is not listening yet.' }
    }

    const startEpoch = lifecycleEpoch
    pendingSeatAdditions.add(id)
    try {
      const { policy, difficulty } = resolveAiSeatConfig({
        difficulty: seat.aiConfig?.difficulty,
        policy: typeof seat.aiConfig?.policy === 'string' ? seat.aiConfig.policy : 'v1',
      })
      const stepDelayMs = Math.max(10, Number(seat.aiConfig?.stepDelayMs ?? defaultStepDelayMs) || 450)
      if (seat.aiConfig && typeof seat.aiConfig === 'object') {
        seat.aiConfig = { ...seat.aiConfig, policy, difficulty }
      }

      const sessionRes = await connectAndCreateBotSession({
        seatId: id,
        serverUrl,
        policy,
        stepDelayMs,
        startEpoch,
        connectErrorPrefix: 'Unable to reconnect AI seat',
      })
      if (!sessionRes.ok) return sessionRes

      const { socket, activate } = sessionRes
      const resumeRes = await emitAck(socket, 'resume-seat', seat.resumeToken)
      if (startEpoch !== lifecycleEpoch) {
        socket.disconnect()
        return { ok: false, cancelled: true, error: 'AI seat reattach cancelled.' }
      }
      if (!resumeRes?.ok) {
        socket.disconnect()
        return { ok: false, error: resumeRes?.error ?? 'AI could not resume seat.' }
      }

      seat.isAi = true
      activate()
      return { ok: true, seatId: id, playerName: seat.playerName, policy, difficulty }
    } finally {
      pendingSeatAdditions.delete(id)
    }
  }

  async function reattachAllAiSeats() {
    const results = []
    for (const seat of seats) {
      if (seat.isAi === true && seat.resumeToken && !activeBots.has(seat.id)) {
        const res = await reattachAiSeat(seat)
        results.push({ seatId: seat.id, ...res })
      }
    }
    return results
  }

  return {
    listAvailableDecks,
    addAiSeat,
    removeAiSeat,
    detachAllAiSeats,
    removeAllAiSeats,
    reattachAiSeat,
    reattachAllAiSeats,
    isAiSeat: (seatId) => activeBots.has(Number(seatId)),
    getAiSeatIds: () => [...activeBots.keys()],
  }
}
