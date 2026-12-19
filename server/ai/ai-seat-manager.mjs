// Server-side AI seat manager (#359).
// Connects each AI seat through a loopback Socket.IO client so the AI ONLY ever
// sees its own seat's redacted `table-state` / `turn-state` from `server/table-view.mjs`
// and submits every move through the normal rules-validated server handlers.

import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { loadDeckPool, parseFlexibleDecklist, resolveDeckFromCatalog } from './deck-loader.mjs'
import { createRng } from './bot-core.mjs'
import {
  buildStateFingerprint,
  connectBotSocket,
  emitAck,
  executeActionWithRetries,
  selectBotAction,
} from './socket-bot-driver.mjs'

const BUILTIN_FALLBACK_CARDS = {
  'omnath, locus of mana': {
    name: 'Omnath, Locus of Mana',
    type_line: 'Legendary Creature — Elemental',
    mana_cost: '{2}{G}',
    cmc: 3,
    power: '1',
    toughness: '1',
    oracle_text: "You don't lose unspent green mana as steps and phases end.\nOmnath, Locus of Mana gets +1/+1 for each unspent green mana you have.",
  },
  forest: {
    name: 'Forest',
    type_line: 'Basic Land — Forest',
    cmc: 0,
    oracle_text: '({T}: Add {G}.)',
  },
  'llanowar elves': {
    name: 'Llanowar Elves',
    type_line: 'Creature — Elf Druid',
    mana_cost: '{G}',
    cmc: 1,
    power: '1',
    toughness: '1',
    oracle_text: '{T}: Add {G}.',
  },
  'grizzly bears': {
    name: 'Grizzly Bears',
    type_line: 'Creature — Bear',
    mana_cost: '{1}{G}',
    cmc: 2,
    power: '2',
    toughness: '2',
    oracle_text: '',
  },
  'leatherback baloth': {
    name: 'Leatherback Baloth',
    type_line: 'Creature — Beast',
    mana_cost: '{G}{G}{G}',
    cmc: 3,
    power: '4',
    toughness: '5',
    oracle_text: '',
  },
  'krenko, mob boss': {
    name: 'Krenko, Mob Boss',
    type_line: 'Legendary Creature — Goblin Warrior',
    mana_cost: '{2}{R}{R}',
    cmc: 4,
    power: '3',
    toughness: '3',
    oracle_text: '{T}: Create X 1/1 red Goblin creature tokens, where X is the number of Goblins you control.',
  },
  mountain: {
    name: 'Mountain',
    type_line: 'Basic Land — Mountain',
    cmc: 0,
    oracle_text: '({T}: Add {R}.)',
  },
  'goblin piker': {
    name: 'Goblin Piker',
    type_line: 'Creature — Goblin Warrior',
    mana_cost: '{1}{R}',
    cmc: 2,
    power: '2',
    toughness: '1',
    oracle_text: '',
  },
  'lightning bolt': {
    name: 'Lightning Bolt',
    type_line: 'Instant',
    mana_cost: '{R}',
    cmc: 1,
    oracle_text: 'Lightning Bolt deals 3 damage to any target.',
  },
  'shivan dragon': {
    name: 'Shivan Dragon',
    type_line: 'Creature — Dragon',
    mana_cost: '{4}{R}{R}',
    cmc: 6,
    power: '5',
    toughness: '5',
    keywords: ['Flying'],
    oracle_text: 'Flying\n{R}: Shivan Dragon gets +1/+0 until end of turn.',
  },
}

const BUILTIN_FALLBACK_DECK_SPECS = [
  {
    deckName: 'Mono-Green Baseline',
    decklist: `
Commander
1 Omnath, Locus of Mana

Deck
40 Forest
15 Llanowar Elves
24 Grizzly Bears
20 Leatherback Baloth
`,
  },
  {
    deckName: 'Mono-Red Baseline',
    decklist: `
Commander
1 Krenko, Mob Boss

Deck
40 Mountain
24 Goblin Piker
15 Lightning Bolt
20 Shivan Dragon
`,
  },
]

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
  onSeatMutated = null,
}) {
  const activeBots = new Map()
  const pendingSeatAdditions = new Set()
  let cachedPoolDecks = null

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

  function getBuiltinFallbackDecks() {
    const fallbackCatalog = {
      findPlayableCardByName(name) {
        const fromCatalog = typeof cardCatalog?.findPlayableCardByName === 'function'
          ? cardCatalog.findPlayableCardByName(name)
          : null
        if (fromCatalog) return fromCatalog
        return BUILTIN_FALLBACK_CARDS[String(name ?? '').trim().toLowerCase()] ?? null
      },
    }
    return BUILTIN_FALLBACK_DECK_SPECS.map((spec) =>
      resolveDeckFromCatalog(parseFlexibleDecklist(spec.decklist), fallbackCatalog, {
        deckName: spec.deckName,
      }))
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
      for (const d of getBuiltinFallbackDecks()) {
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
        ?? getBuiltinFallbackDecks().find((d) => d.deckName === cleanName)
      if (!found) return { ok: false, error: 'Selected AI deck was not found.' }
      return { ok: true, deck: found }
    }

    // Random: prefer Commander-ready decks from pool first, then savedDecks, then built-in fallback baselines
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
        : getBuiltinFallbackDecks().filter(isCommanderReadyDeck)
    if (candidates.length === 0) {
      return { ok: false, error: 'No Commander-ready deck available in data/ai-decks/ or Saved Decks.' }
    }
    const picked = candidates[Math.floor(Math.random() * candidates.length)]
    return { ok: true, deck: picked }
  }

  async function addAiSeat({
    seatId,
    deckSource = 'random',
    deckId = null,
    aiName = null,
    policy = 'v1',
    stepDelayMs = defaultStepDelayMs,
    seed = null,
  } = {}) {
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
    if (ts?.gameStarted || (ts?.rulesEnabled && (ts?.turnNumber ?? 0) > 0)) {
      return { ok: false, error: 'Add AI opponents before starting the game.' }
    }

    const deckRes = resolveDeckSelection({ deckSource, deckId })
    if (!deckRes.ok) return deckRes
    const deck = deckRes.deck

    const serverUrl = getServerUrl()
    if (!serverUrl) {
      return { ok: false, error: 'Server is not listening yet.' }
    }

    pendingSeatAdditions.add(id)
    try {
    let bot = null
    let scheduleTick = () => {}

    let conn
    try {
      conn = await connectBotSocket(serverUrl, {
        timeoutMs: 5000,
        tableId,
        onStateChange: () => scheduleTick(),
        onDisconnect: () => {
          if (!bot) return
          bot.stopped = true
          if (bot.timer) {
            clearTimeout(bot.timer)
            bot.timer = null
          }
          activeBots.delete(id)
        },
      })
    } catch (err) {
      return { ok: false, error: `Unable to connect AI seat: ${err instanceof Error ? err.message : String(err)}` }
    }

    const { socket, state } = conn

    bot = {
      seatId: id,
      socket,
      policy,
      stepDelayMs: Math.max(10, Number(stepDelayMs ?? defaultStepDelayMs) || 450),
      rng: createRng(seed ?? Date.now() + id * 997),
      timer: null,
      busy: false,
      stopped: false,
      lastTurnNumber: -1,
      actionsThisTurn: 0,
      lastFp: '',
      failedActionKeys: new Set(),
      activationCounts: new Map(),
      mulligansTaken: 0,
    }

    const runStep = async () => {
      if (bot.stopped || bot.busy) return
      const sView = state.seats
      const tView = state.turnState
      if (!sView || !tView || tView.gameOver) return
      if (!tView.gameStarted && !tView.rulesEnabled) return

      const turnNum = tView.turnNumber ?? 0
      if (turnNum !== bot.lastTurnNumber) {
        bot.lastTurnNumber = turnNum
        bot.actionsThisTurn = 0
        bot.activationCounts.clear()
      }

      const fp = buildStateFingerprint(sView, tView, id)
      if (fp !== bot.lastFp) {
        bot.lastFp = fp
        bot.failedActionKeys.clear()
      }

      const action = selectBotAction({
        seats: sView,
        turnState: tView,
        seatId: id,
        rng: bot.rng,
        policy: bot.policy,
        failedActionKeys: bot.failedActionKeys,
        activationCounts: bot.activationCounts,
        mulligansTaken: bot.mulligansTaken,
        forcePass: bot.actionsThisTurn >= 60,
      })
      if (!action) return

      bot.busy = true
      try {
        bot.actionsThisTurn += 1
        if (action.kind === 'mulligan') bot.mulligansTaken += 1
        if (action.capKey) {
          bot.activationCounts.set(action.capKey, (bot.activationCounts.get(action.capKey) ?? 0) + 1)
        }

        const execRes = await executeActionWithRetries({
          socket,
          clientState: state,
          seatId: id,
          action,
          rng: bot.rng,
          isStopped: () => bot.stopped,
        })
        if (!execRes.ok && action.actionKey) {
          bot.failedActionKeys.add(action.actionKey)
        }
      } finally {
        bot.busy = false
        if (!bot.stopped) scheduleTick()
      }
    }

    scheduleTick = () => {
      if (bot.stopped || bot.busy || bot.timer) return
      bot.timer = setTimeout(() => {
        bot.timer = null
        void runStep()
      }, bot.stepDelayMs)
    }

    // Mark seat as AI BEFORE import-deck so server skips saving duplicate saved-decks entries
    const claimRes = await emitAck(socket, 'claim-seat', id)
    if (!claimRes?.ok) {
      socket.disconnect()
      return { ok: false, error: claimRes?.error ?? 'AI could not claim seat.' }
    }
    seat.isAi = true
    seat.aiConfig = {
      policy,
      stepDelayMs: Math.max(10, Number(stepDelayMs ?? defaultStepDelayMs) || 450),
      deckName: deck.deckName,
    }
    const cleanName = typeof aiName === 'string' && aiName.trim()
      ? aiName.trim().slice(0, 32)
      : `AI (${deck.deckName})`.slice(0, 32)
    seat.playerName = cleanName

    const importRes = await emitAck(socket, 'import-deck', {
      deckName: deck.deckName,
      mainDeck: deck.mainDeck,
      commanderCards: deck.commanderCards ?? [],
      sideboard: deck.sideboard ?? [],
    })
    if (!importRes?.ok) {
      await emitAck(socket, 'leave-seat')
      seat.isAi = false
      socket.disconnect()
      return { ok: false, error: `AI failed to load deck "${deck.deckName}": ${importRes?.error}` }
    }

    activeBots.set(id, bot)
    if (onSeatMutated) onSeatMutated()

    return {
      ok: true,
      seatId: id,
      playerName: seat.playerName,
      deckName: deck.deckName,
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

    pendingSeatAdditions.add(id)
    try {
      let bot = null
      let scheduleTick = () => {}

      let conn
      try {
        conn = await connectBotSocket(serverUrl, {
          timeoutMs: 5000,
          tableId,
          onStateChange: () => scheduleTick(),
          onDisconnect: () => {
            if (!bot) return
            bot.stopped = true
            if (bot.timer) {
              clearTimeout(bot.timer)
              bot.timer = null
            }
            activeBots.delete(id)
          },
        })
      } catch (err) {
        return { ok: false, error: `Unable to reconnect AI seat: ${err instanceof Error ? err.message : String(err)}` }
      }

      const { socket, state } = conn
      const policy = typeof seat.aiConfig?.policy === 'string' ? seat.aiConfig.policy : 'v1'
      const stepDelayMs = Math.max(10, Number(seat.aiConfig?.stepDelayMs ?? defaultStepDelayMs) || 450)

      bot = {
        seatId: id,
        socket,
        policy,
        stepDelayMs,
        rng: createRng(Date.now() + id * 997),
        timer: null,
        busy: false,
        stopped: false,
        lastTurnNumber: -1,
        actionsThisTurn: 0,
        lastFp: '',
        failedActionKeys: new Set(),
        activationCounts: new Map(),
        mulligansTaken: 0,
      }

      const runStep = async () => {
        if (bot.stopped || bot.busy) return
        const sView = state.seats
        const tView = state.turnState
        if (!sView || !tView || tView.gameOver) return
        if (!tView.gameStarted && !tView.rulesEnabled) return

        const turnNum = tView.turnNumber ?? 0
        if (turnNum !== bot.lastTurnNumber) {
          bot.lastTurnNumber = turnNum
          bot.actionsThisTurn = 0
          bot.activationCounts.clear()
        }

        const fp = buildStateFingerprint(sView, tView, id)
        if (fp !== bot.lastFp) {
          bot.lastFp = fp
          bot.failedActionKeys.clear()
        }

        const action = selectBotAction({
          seats: sView,
          turnState: tView,
          seatId: id,
          rng: bot.rng,
          policy: bot.policy,
          failedActionKeys: bot.failedActionKeys,
          activationCounts: bot.activationCounts,
          mulligansTaken: bot.mulligansTaken,
          forcePass: bot.actionsThisTurn >= 60,
        })
        if (!action) return

        bot.busy = true
        try {
          bot.actionsThisTurn += 1
          if (action.kind === 'mulligan') bot.mulligansTaken += 1
          if (action.capKey) {
            bot.activationCounts.set(action.capKey, (bot.activationCounts.get(action.capKey) ?? 0) + 1)
          }
          const execRes = await executeActionWithRetries({
            socket,
            clientState: state,
            seatId: id,
            action,
            rng: bot.rng,
            isStopped: () => bot.stopped,
          })
          if (!execRes.ok && action.actionKey) {
            bot.failedActionKeys.add(action.actionKey)
          }
        } finally {
          bot.busy = false
          if (!bot.stopped) scheduleTick()
        }
      }

      scheduleTick = () => {
        if (bot.stopped || bot.busy || bot.timer) return
        bot.timer = setTimeout(() => {
          bot.timer = null
          void runStep()
        }, bot.stepDelayMs)
      }

      const resumeRes = await emitAck(socket, 'resume-seat', seat.resumeToken)
      if (!resumeRes?.ok) {
        socket.disconnect()
        return { ok: false, error: resumeRes?.error ?? 'AI could not resume seat.' }
      }
      seat.isAi = true
      activeBots.set(id, bot)
      scheduleTick()
      return { ok: true, seatId: id, playerName: seat.playerName }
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
