import { createServer } from 'node:http'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { Server } from 'socket.io'
import { createAiSeatManager } from './server/ai/ai-seat-manager.mjs'
import { createCardCatalog } from './server/card-catalog.mjs'
import { createCardImageStore } from './server/decks/card-images.mjs'
import { createJudgeService } from './server/judge/judge-service.mjs'
import { loadPlayerProfiles } from './server/table/player-profiles.mjs'
import { loadSavedDecks } from './server/decks/saved-decks.mjs'
import { createZoneViewers } from './server/table/seat-session.mjs'
import {
  createHttpRequestHandler,
  createSocketIoCorsOptions,
  isAllowedCorsOrigin,
} from './server/app/http-routes.mjs'
import { createTableContext } from './server/app/table-context.mjs'
import { createTestRouteHandler } from './server/app/test-routes.mjs'
import { registerManualSandboxHandlers } from './server/app/sockets/manual-sandbox-handlers.mjs'
import { registerRulesGameplayHandlers } from './server/app/sockets/rules-gameplay-handlers.mjs'
import { registerSessionAndDeckHandlers, respond } from './server/app/sockets/session-and-deck-handlers.mjs'

const serverDir = dirname(fileURLToPath(import.meta.url))
const staticFilesPath = join(serverDir, 'dist')
const packageMetadata = JSON.parse(readFileSync(join(serverDir, 'package.json'), 'utf8'))
export const BACKEND_VERSION = typeof packageMetadata?.version === 'string' ? packageMetadata.version : '0.1.0'

export async function createTableServer(options = {}) {
  const testMode = options.testMode ?? process.env.TEST_MODE === '1'
  const {
    port = Number(process.env.SOCKET_PORT ?? 3001),
    host = '0.0.0.0',
    tableStatePath = process.env.TABLE_STATE_PATH ?? join(serverDir, 'data', 'table-state.json'),
    cardDatabasePath = process.env.CARD_DATABASE_PATH ?? join(dirname(tableStatePath), 'cards.sqlite'),
    cardImagesDir = options.cardImagesDir !== undefined
      ? options.cardImagesDir
      : (testMode ? null : (process.env.CARD_IMAGES_DIR || join(dirname(tableStatePath), 'card-images'))),
    savedDecksPath = options.savedDecksPath !== undefined
      ? options.savedDecksPath
      : (testMode
        ? join(dirname(tableStatePath), 'saved-decks.json')
        : (process.env.SAVED_DECKS_PATH ?? join(dirname(tableStatePath), 'saved-decks.json'))),
    playersPath = process.env.PLAYERS_PATH ?? join(dirname(tableStatePath), 'players.json'),
    cardCatalog: providedCardCatalog,
    cardImageStore: providedCardImageStore,
    persistState = !testMode,
    loadSavedTableState = !testMode,
    loadSavedDecksFromDisk = !testMode,
    persistSavedDecks = Boolean(options.savedDecksPath) || !testMode,
    loadSavedPlayersFromDisk = !testMode,
    persistPlayers = persistState,
    defaultAutoPassEnabled = !testMode && persistState,
    autoPassDelayMs = testMode || !persistState ? 25 : 100,
    saveDebounceMs = 50,
    staticDir = staticFilesPath,
    judgeFetchImpl = globalThis.fetch,
    imageFetchImpl = globalThis.fetch,
    imageSyncDelayMs,
    judgeConfig = {},
    crPath,
  } = options

  const ownsCardCatalog = !providedCardCatalog
  const cardCatalog = providedCardCatalog ?? await createCardCatalog(cardDatabasePath)
  const cardImageStore = providedCardImageStore ?? createCardImageStore(cardImagesDir, {
    fetchImpl: imageFetchImpl,
    ...(typeof imageSyncDelayMs === 'number' ? { defaultDelayMs: imageSyncDelayMs } : {}),
  })
  const savedDecks = loadSavedDecksFromDisk ? loadSavedDecks(savedDecksPath) : []
  const playerProfiles = loadSavedPlayersFromDisk ? loadPlayerProfiles(playersPath) : []
  const zoneViewers = createZoneViewers()

  const ctx = createTableContext({
    backendVersion: BACKEND_VERSION,
    testMode,
    tableStatePath,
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
    saveDebounceMs,
    cardCatalog,
    cardImageStore,
    savedDecks,
    playerProfiles,
    zoneViewers,
  })

  const judgeService = createJudgeService({
    getSeats: () => ctx.seats,
    getTurnState: () => ctx.getTurnState(),
    getGameLog: () => ctx.log.gameLog,
    cardCatalog,
    fetchImpl: judgeFetchImpl,
    config: testMode && judgeConfig.apiKey === undefined ? { ...judgeConfig, apiKey: '' } : judgeConfig,
    ...(crPath ? { crPath } : {}),
  })
  ctx.judgeService = judgeService

  const testRouteHandler = testMode ? createTestRouteHandler(ctx) : null
  const httpServer = createServer(createHttpRequestHandler(ctx, testRouteHandler))
  const io = new Server(httpServer, {
    cors: createSocketIoCorsOptions(),
    allowRequest: (request, callback) => {
      if (isAllowedCorsOrigin(request?.headers?.origin, request)) {
        callback(null, true)
        return
      }
      callback('Origin not allowed', false)
    },
  })
  ctx.io = io

  const aiSeatManager = createAiSeatManager({
    getServerUrl: () => {
      const address = httpServer.address()
      const boundPort = typeof address === 'object' && address ? address.port : port
      return boundPort ? `http://127.0.0.1:${boundPort}` : null
    },
    seats: ctx.seats,
    getTurnState: () => ctx.getTurnState(),
    savedDecks,
    cardCatalog,
    aiDecksDir: options.aiDecksDir ?? join(serverDir, 'data', 'ai-decks'),
    defaultStepDelayMs: options.aiStepDelayMs ?? (testMode ? 35 : 450),
    onSeatMutated: () => {
      ctx.broadcastTable()
    },
  })
  ctx.aiSeatManager = aiSeatManager

  io.on('connection', (socket) => {
    const rawSocketOn = socket.on.bind(socket)
    socket.on = (eventName, handler) => rawSocketOn(eventName, (...args) => {
      const maybeAck = typeof args[args.length - 1] === 'function' ? args[args.length - 1] : undefined
      try {
        const result = handler(...args)
        if (result && typeof result.then === 'function') {
          result.catch((error) => {
            console.error(`Unhandled async error in socket event "${eventName}":`, error)
            respond(maybeAck, { ok: false, error: 'An unexpected server error occurred.' })
          })
        }
      } catch (error) {
        console.error(`Unhandled error in socket event "${eventName}":`, error)
        respond(maybeAck, { ok: false, error: 'An unexpected server error occurred.' })
      }
    })

    socket.emit('server-version', {
      backendVersion: BACKEND_VERSION,
      ...(testMode ? { testMode: true } : {}),
    })
    ctx.emitTableSyncToSocket(socket)
    socket.emit('zone-viewers', zoneViewers.list())
    socket.emit('game-log-history', ctx.log.gameLog)
    socket.emit('judge-status', judgeService.getStatus())
    socket.emit('judge-public-history', judgeService.getPublicHistory())

    registerSessionAndDeckHandlers(socket, ctx)
    registerRulesGameplayHandlers(socket, ctx)
    registerManualSandboxHandlers(socket, ctx)
  })

  async function listen(listenPort = port, listenHost = host) {
    await new Promise((resolveListen, rejectListen) => {
      httpServer.once('error', rejectListen)
      httpServer.listen(listenPort, listenHost, () => {
        httpServer.off('error', rejectListen)
        resolveListen()
      })
    })
    const address = httpServer.address()
    return typeof address === 'object' && address ? address.port : listenPort
  }

  async function close() {
    cardImageStore.cancelSync()
    try {
      ctx.beginShutdown()
    } catch (error) {
      console.error('Unable to flush table state on close:', error)
    }
    aiSeatManager.removeAllAiSeats()
    ctx.log.clearPendingTimers()
    await new Promise((resolveClose) => io.close(() => resolveClose()))
    ctx.cancelPendingSave()
    ctx.stopPriorityAutomation()
    if (httpServer.listening) {
      await new Promise((resolveClose) => httpServer.close(() => resolveClose()))
    }
    if (ownsCardCatalog) {
      try {
        cardCatalog.close?.()
      } catch (error) {
        console.error('Unable to close card catalog on close:', error)
      }
    }
  }

  return {
    httpServer,
    io,
    seats: ctx.seats,
    cardCatalog,
    cardImageStore,
    getTurnState: () => ctx.getTurnState(),
    setTurnState: (nextTurnState) => ctx.setTurnState(nextTurnState),
    broadcastTable: ctx.broadcastTable,
    flushPendingSave: ctx.flushPendingSave,
    flushTableStateSave: ctx.flushPendingSave,
    serializeSeats: ctx.serializeSeats,
    serializeTurnStateForSocket: ctx.serializeTurnStateForSocket,
    judgeService,
    listen,
    close,
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const envFilePath = join(serverDir, '.env')
  if (existsSync(envFilePath)) process.loadEnvFile(envFilePath)
  const tableServer = await createTableServer()
  const boundPort = await tableServer.listen()
  console.log(`Table server listening on port ${boundPort}`)

  let shuttingDown = false
  const shutdown = async (signal) => {
    if (shuttingDown) return
    shuttingDown = true
    console.log(`Received ${signal}, flushing table state and shutting down...`)
    try {
      tableServer.flushPendingSave()
      await tableServer.close()
    } catch (error) {
      console.error('Error during shutdown:', error)
    }
    process.exit(0)
  }
  process.once('SIGTERM', () => { void shutdown('SIGTERM') })
  process.once('SIGINT', () => { void shutdown('SIGINT') })
}
