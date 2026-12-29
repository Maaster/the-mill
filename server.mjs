import { createServer } from 'node:http'
import { randomBytes, timingSafeEqual } from 'node:crypto'
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { Server } from 'socket.io'
import { bootstrapServerExternalData } from './server/bootstrap-external-data.mjs'
import { createCardCatalog } from './server/card-catalog.mjs'
import { resolveDefaultCrPath } from './server/comp-rules.mjs'
import { createCardImageStore } from './server/decks/card-images.mjs'
import { loadPlayerProfiles } from './server/table/player-profiles.mjs'
import { loadSavedDecks } from './server/decks/saved-decks.mjs'
import { disconnectSeat } from './server/table/seat-session.mjs'
import {
  createHttpRequestHandler,
  createSocketIoCorsOptions,
  isAllowedCorsOrigin,
} from './server/app/http-routes.mjs'
import { createSiteAuth, createSlidingRateLimiter } from './server/app/site-auth.mjs'
import { createTableManager, DEFAULT_TABLE_ID } from './server/app/table-manager.mjs'
import { createTestRouteHandler } from './server/app/test-routes.mjs'
import { registerTableSocketHandlers, respond } from './server/app/sockets/index.mjs'
import { APP_VERSION as BACKEND_VERSION } from './server/version.mjs'

export { BACKEND_VERSION }

const serverDir = dirname(fileURLToPath(import.meta.url))
const staticFilesPath = join(serverDir, 'dist')

const PAUSED_ALLOWED_EVENTS = new Set(['zone-view', 'ask-judge', 'resume-seat', 'disconnect'])
const COMPLETED_ALLOWED_EVENTS = new Set(['zone-view', 'ask-judge', 'disconnect'])

function isLoopbackAddress(addr) {
  return addr === '127.0.0.1' || addr === '::1' || addr === '::ffff:127.0.0.1'
}

export async function createTableServer(options = {}) {
  const testMode = options.testMode ?? process.env.TEST_MODE === '1'
  const {
    port = Number(process.env.SOCKET_PORT ?? 3001),
    host = '0.0.0.0',
    tableStatePath = process.env.TABLE_STATE_PATH ?? join(serverDir, 'data', 'table-state.json'),
    tablesDir = options.tablesDir ?? process.env.TABLES_DIR ?? join(dirname(tableStatePath), 'tables'),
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
    autoBootstrapData,
    bootstrapFetchImpl = globalThis.fetch,
    sitePassword = testMode ? '' : (process.env.SITE_PASSWORD ?? ''),
    trustProxy = process.env.TRUST_PROXY !== '0',
    enableResetVote = !testMode && persistState,
  } = options

  const resolvedCrPath = crPath ?? resolveDefaultCrPath({ dataDir: dirname(tableStatePath) })
  const shouldAutoBootstrap = autoBootstrapData ?? (
    !testMode
    && persistState
    && !providedCardCatalog
    && process.env.AUTO_BOOTSTRAP_DATA !== '0'
  )

  const siteAuth = createSiteAuth({ sitePassword, trustProxy })
  const internalAiToken = randomBytes(32).toString('hex')
  const internalAiTokenBuf = Buffer.from(internalAiToken, 'utf8')
  const isInternalAiSocket = (socket) => {
    const provided = socket?.handshake?.auth?.internalAiToken
    if (typeof provided !== 'string' || provided.length !== internalAiToken.length) return false
    if (!isLoopbackAddress(socket?.request?.socket?.remoteAddress)) return false
    return timingSafeEqual(Buffer.from(provided, 'utf8'), internalAiTokenBuf)
  }

  const ownsCardCatalog = !providedCardCatalog
  const cardCatalog = providedCardCatalog ?? await createCardCatalog(cardDatabasePath)
  const cardImageStore = providedCardImageStore ?? createCardImageStore(cardImagesDir, {
    fetchImpl: imageFetchImpl,
    ...(typeof imageSyncDelayMs === 'number' ? { defaultDelayMs: imageSyncDelayMs } : {}),
  })
  const savedDecks = loadSavedDecksFromDisk ? loadSavedDecks(savedDecksPath) : []
  const playerProfiles = loadSavedPlayersFromDisk ? loadPlayerProfiles(playersPath) : []
  const withLocalImages = (value) => cardImageStore.resolveCardImagesInValue(value)

  let httpServer = null

  const tableManager = createTableManager({
    tablesDir,
    legacyTableStatePath: tableStatePath,
    backendVersion: BACKEND_VERSION,
    testMode,
    enableResetVote,
    savedDecksPath,
    playersPath,
    staticDir,
    crPath: resolvedCrPath,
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
    judgeFetchImpl,
    judgeConfig,
    aiDecksDir: options.aiDecksDir ?? join(serverDir, 'data', 'ai-decks'),
    aiStepDelayMs: options.aiStepDelayMs,
    internalAiToken,
    getServerUrl: () => {
      const address = httpServer?.address?.()
      const boundPort = typeof address === 'object' && address ? address.port : port
      return boundPort ? `http://127.0.0.1:${boundPort}` : null
    },
  })

  const defaultCtx = tableManager.getDefaultTable()

  const testRouteHandler = testMode ? createTestRouteHandler(tableManager) : null
  httpServer = createServer(createHttpRequestHandler({
    tableManager,
    backendVersion: BACKEND_VERSION,
    testMode,
    savedDecksPath,
    persistSavedDecks,
    staticDir,
    crPath: resolvedCrPath,
    cardCatalog,
    cardImageStore,
    withLocalImages,
    savedDecks,
    playerProfiles,
    siteAuth,
    trustProxy,
  }, testRouteHandler))
  httpServer.headersTimeout = 20_000
  httpServer.requestTimeout = 60_000
  httpServer.keepAliveTimeout = 5_000

  const io = new Server(httpServer, {
    maxHttpBufferSize: testMode ? 1_000_000 : 512 * 1024,
    cors: createSocketIoCorsOptions(),
    allowRequest: (request, callback) => {
      if (isAllowedCorsOrigin(request?.headers?.origin, request)) {
        callback(null, true)
        return
      }
      callback('Origin not allowed', false)
    },
  })
  io.use((socket, next) => {
    if (!siteAuth.isAuthenticated(socket.request) && !isInternalAiSocket(socket)) {
      next(new Error('authentication-required'))
      return
    }
    next()
  })
  tableManager.setIo(io)

  io.on('connection', (socket) => {
    const rawSocketOn = socket.on.bind(socket)
    const rawSocketOff = socket.off.bind(socket)
    const socketEventLimiter = testMode
      ? null
      : createSlidingRateLimiter({ windowMs: 5_000, maxRequests: 150, maxBuckets: 4 })
    let currentCtx = null
    let tableListeners = []

    function wrapSafeHandler(eventName, handler, guardCtx = null) {
      return (...args) => {
        const maybeAck = typeof args[args.length - 1] === 'function' ? args[args.length - 1] : undefined
        if (socketEventLimiter && eventName !== 'disconnect' && !socketEventLimiter.allow('events').allowed) {
          respond(maybeAck, { ok: false, error: 'Too many actions in a short period. Please slow down.' })
          return
        }
        if (guardCtx && eventName !== 'disconnect') {
          const meta = guardCtx.getTableMeta?.()
          if (guardCtx.tableId !== DEFAULT_TABLE_ID && !meta) {
            respond(maybeAck, { ok: false, error: 'Table no longer exists.' })
            return
          }
          const status = meta?.status
          if (status === 'paused' && !PAUSED_ALLOWED_EVENTS.has(eventName)) {
            respond(maybeAck, { ok: false, error: 'This table is paused. Resume it to continue playing.' })
            return
          }
          if (status === 'completed' && !COMPLETED_ALLOWED_EVENTS.has(eventName)) {
            respond(maybeAck, { ok: false, error: 'This table is completed and read-only.' })
            return
          }
        }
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
      }
    }

    const DISCONNECT_GRACE_MS = 30_000

    function checkActiveTableSocketPermission(tableId, actionLabel) {
      if (typeof tableId !== 'string' || !tableId) return null
      const targetMeta = tableManager.getTableMeta(tableId)
      if (!targetMeta || targetMeta.status !== 'active') return null
      const targetCtx = tableManager.isLoaded(tableId) ? tableManager.getTable(tableId) : null
      if (!targetCtx) return null
      const getSeatSocketId = (seat) => seat?.ownerSocketId ?? seat?.socketId ?? null
      const now = Date.now()
      const hasActiveOrGraceHuman = targetCtx.seats.some((seat) =>
        seat.isAi !== true
        && (Boolean(getSeatSocketId(seat))
          || (Boolean(seat.resumeToken)
            && Number.isFinite(seat.lastDisconnectedAt)
            && now - seat.lastDisconnectedAt < DISCONNECT_GRACE_MS)))
      if (!hasActiveOrGraceHuman) return null
      const isSeatedCaller = targetCtx.seats.some((seat) =>
        getSeatSocketId(seat) === socket.id
        || (Boolean(seat.resumeToken) && seat.lastDisconnectedSocketId === socket.id))
      if (!isSeatedCaller) {
        return {
          ok: false,
          error: `Only a seated player can ${actionLabel} an active table with connected players.`,
        }
      }
      return null
    }

    function detachFromCurrentTable({ isDisconnecting = false } = {}) {
      if (!currentCtx) return
      const prevCtx = currentCtx
      currentCtx = null
      socket.data.tableId = null

      for (const [eventName, listener] of tableListeners) {
        rawSocketOff(eventName, listener)
      }
      tableListeners = []

      if (!isDisconnecting) {
        socket.leave(prevCtx.roomName)
      }
      if (!prevCtx.isShuttingDown?.()) {
        prevCtx.zoneViewers.remove(socket.id)
        prevCtx.emitToTable('zone-viewers', prevCtx.zoneViewers.list())
        const seat = prevCtx.getSocketSeat(socket.id)
        if (seat) {
          const disconnected = disconnectSeat(seat, socket.id, { recordGrace: isDisconnecting })
          if (disconnected) prevCtx.broadcastTable()
        }
      }
      tableManager.evictIfIdle(prevCtx.tableId)
    }

    function attachToTable(targetCtx) {
      if (currentCtx?.tableId === targetCtx.tableId) {
        targetCtx.emitTableSyncToSocket(socket)
        const meta = targetCtx.getTableMeta?.()
        if (meta) socket.emit('table-meta', meta)
        socket.emit('zone-viewers', targetCtx.zoneViewers.list())
        socket.emit('game-log-history', targetCtx.log.gameLog)
        socket.emit('judge-status', targetCtx.judgeService.getStatus())
        socket.emit('judge-public-history', targetCtx.judgeService.getPublicHistory())
        return
      }

      detachFromCurrentTable()
      currentCtx = targetCtx
      socket.data.tableId = targetCtx.tableId
      socket.join(targetCtx.roomName)

      const scopedSocket = new Proxy(socket, {
        get(target, prop, receiver) {
          if (prop === 'on') {
            return (eventName, handler) => {
              const wrapped = wrapSafeHandler(eventName, handler, targetCtx)
              tableListeners.push([eventName, wrapped])
              rawSocketOn(eventName, wrapped)
              return scopedSocket
            }
          }
          const value = Reflect.get(target, prop, receiver)
          return typeof value === 'function' ? value.bind(target) : value
        },
      })

      registerTableSocketHandlers(scopedSocket, targetCtx)

      targetCtx.emitTableSyncToSocket(socket)
      const meta = targetCtx.getTableMeta?.()
      if (meta) socket.emit('table-meta', meta)
      socket.emit('zone-viewers', targetCtx.zoneViewers.list())
      socket.emit('game-log-history', targetCtx.log.gameLog)
      socket.emit('judge-status', targetCtx.judgeService.getStatus())
      socket.emit('judge-public-history', targetCtx.judgeService.getPublicHistory())
    }

    // Global & lobby socket events (persist across table switches)
    rawSocketOn('list-tables', wrapSafeHandler('list-tables', (acknowledge) => {
      respond(acknowledge, { ok: true, tables: tableManager.listTables() })
    }))

    rawSocketOn('create-table', wrapSafeHandler('create-table', (payload, acknowledge) => {
      if (typeof payload === 'function') {
        acknowledge = payload
        payload = {}
      }
      const res = tableManager.createTable({
        id: typeof payload?.id === 'string' ? payload.id : undefined,
        name: typeof payload?.name === 'string' ? payload.name : undefined,
        rulesEnabled: payload?.rulesEnabled === true,
        planechaseEnabled: payload?.planechaseEnabled === true,
      })
      respond(acknowledge, res.ok ? { ok: true, table: res.table } : { ok: false, error: res.error })
    }))

    rawSocketOn('rename-table', wrapSafeHandler('rename-table', (payload, acknowledge) => {
      if (typeof payload === 'function') {
        acknowledge = payload
        payload = {}
      }
      const tableId = typeof payload?.tableId === 'string' ? payload.tableId : currentCtx?.tableId
      const denied = checkActiveTableSocketPermission(tableId, 'rename')
      if (denied) return respond(acknowledge, denied)
      const res = tableManager.renameTable(tableId, payload?.name)
      respond(acknowledge, res)
    }))

    rawSocketOn('delete-table', wrapSafeHandler('delete-table', (payload, acknowledge) => {
      if (typeof payload === 'function') {
        acknowledge = payload
        payload = {}
      }
      const tableId = typeof payload === 'string' ? payload : payload?.tableId
      const denied = checkActiveTableSocketPermission(tableId, 'delete')
      if (denied) return respond(acknowledge, denied)
      const res = tableManager.deleteTable(tableId)
      respond(acknowledge, res)
    }))

    rawSocketOn('pause-table', wrapSafeHandler('pause-table', (payload, acknowledge) => {
      if (typeof payload === 'function') {
        acknowledge = payload
        payload = {}
      }
      const tableId = typeof payload === 'string'
        ? payload
        : (typeof payload?.tableId === 'string' ? payload.tableId : currentCtx?.tableId ?? DEFAULT_TABLE_ID)
      const denied = checkActiveTableSocketPermission(tableId, 'pause')
      if (denied) return respond(acknowledge, denied)
      const res = tableManager.pauseTable(tableId)
      respond(acknowledge, res)
    }))

    rawSocketOn('resume-table', wrapSafeHandler('resume-table', async (payload, acknowledge) => {
      if (typeof payload === 'function') {
        acknowledge = payload
        payload = {}
      }
      const tableId = typeof payload === 'string'
        ? payload
        : (typeof payload?.tableId === 'string' ? payload.tableId : currentCtx?.tableId ?? DEFAULT_TABLE_ID)
      const res = await tableManager.resumeTable(tableId)
      respond(acknowledge, res)
    }))

    rawSocketOn('complete-table', wrapSafeHandler('complete-table', (payload, acknowledge) => {
      if (typeof payload === 'function') {
        acknowledge = payload
        payload = {}
      }
      const tableId = typeof payload === 'string'
        ? payload
        : (typeof payload?.tableId === 'string' ? payload.tableId : currentCtx?.tableId ?? DEFAULT_TABLE_ID)
      const denied = checkActiveTableSocketPermission(tableId, 'complete')
      if (denied) return respond(acknowledge, denied)
      const res = tableManager.completeTable(tableId)
      respond(acknowledge, res)
    }))

    rawSocketOn('join-table', wrapSafeHandler('join-table', (payload, acknowledge) => {
      const tableId = typeof payload === 'string'
        ? payload.trim()
        : (typeof payload?.tableId === 'string' ? payload.tableId.trim() : '')
      if (!tableId) {
        return respond(acknowledge, { ok: false, error: 'Specify a tableId to join.' })
      }
      const targetCtx = tableManager.getTable(tableId)
        ?? (tableId === DEFAULT_TABLE_ID ? tableManager.getDefaultTable() : null)
      if (!targetCtx) {
        return respond(acknowledge, { ok: false, error: `Table "${tableId}" was not found.` })
      }
      attachToTable(targetCtx)
      respond(acknowledge, { ok: true, table: targetCtx.getTableMeta() })
    }))

    rawSocketOn('leave-table', wrapSafeHandler('leave-table', (acknowledge) => {
      detachFromCurrentTable()
      respond(acknowledge, { ok: true })
    }))

    rawSocketOn('disconnect', () => {
      detachFromCurrentTable({ isDisconnecting: true })
    })

    socket.emit('server-version', {
      backendVersion: BACKEND_VERSION,
      ...(testMode ? { testMode: true } : {}),
    })
    socket.emit('tables-list-updated', tableManager.listTables())

    const query = socket.handshake?.query ?? {}
    const isLobbyOnly = query.clientMode === 'spa' || query.lobby === '1'
    const requestedTableId = typeof query.tableId === 'string' && query.tableId.trim()
      ? query.tableId.trim()
      : null

    if (requestedTableId) {
      const targetCtx = tableManager.getTable(requestedTableId)
        ?? (requestedTableId === DEFAULT_TABLE_ID ? tableManager.getDefaultTable() : null)
      if (targetCtx) attachToTable(targetCtx)
    } else if (!isLobbyOnly) {
      const fallbackCtx = tableManager.getDefaultTable()
      if (fallbackCtx) attachToTable(fallbackCtx)
    }
  })

  let bootstrapTasks = null

  async function listen(listenPort = port, listenHost = host) {
    await new Promise((resolveListen, rejectListen) => {
      httpServer.once('error', rejectListen)
      httpServer.listen(listenPort, listenHost, () => {
        httpServer.off('error', rejectListen)
        resolveListen()
      })
    })
    const address = httpServer.address()
    const boundPort = typeof address === 'object' && address ? address.port : listenPort
    if (shouldAutoBootstrap && !bootstrapTasks) {
      bootstrapTasks = bootstrapServerExternalData({
        cardCatalog,
        crPath: resolvedCrPath,
        io,
        fetchImpl: bootstrapFetchImpl,
      })
    }
    void tableManager.reattachActiveAiSeats()
    return boundPort
  }

  async function close() {
    cardImageStore.cancelSync()
    tableManager.closeAll()
    await new Promise((resolveClose) => io.close(() => resolveClose()))
    if (httpServer.listening) {
      await new Promise((resolveClose) => httpServer.close(() => resolveClose()))
    }
    if (bootstrapTasks) {
      try {
        await bootstrapTasks.done
      } catch {
        // Bootstrap promises already settle cleanly.
      }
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
    tableManager,
    seats: defaultCtx.seats,
    cardCatalog,
    cardImageStore,
    getTurnState: () => tableManager.getDefaultTable()?.getTurnState() ?? defaultCtx.getTurnState(),
    setTurnState: (nextTurnState) => (tableManager.getDefaultTable() ?? defaultCtx).setTurnState(nextTurnState),
    broadcastTable: () => (tableManager.getDefaultTable() ?? defaultCtx).broadcastTable(),
    flushPendingSave: () => tableManager.flushAllPendingSaves(),
    flushTableStateSave: () => tableManager.flushAllPendingSaves(),
    serializeSeats: (socketId) => (tableManager.getDefaultTable() ?? defaultCtx).serializeSeats(socketId),
    serializeTurnStateForSocket: (socketId) => (tableManager.getDefaultTable() ?? defaultCtx).serializeTurnStateForSocket(socketId),
    judgeService: defaultCtx.judgeService,
    getBootstrapTasks: () => bootstrapTasks,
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
