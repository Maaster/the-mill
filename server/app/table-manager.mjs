import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { createAiSeatManager } from '../ai/ai-seat-manager.mjs'
import { createJudgeService } from '../judge/judge-service.mjs'
import { createZoneViewers } from '../table/seat-session.mjs'
import { writeFileAtomicSync } from '../util/atomic-file.mjs'
import { createDefaultTurnState, createTableContext, tableRoom } from './table-context.mjs'

export const DEFAULT_TABLE_ID = 'default'
const TABLE_INDEX_SCHEMA_VERSION = 1

const VALID_TABLE_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,47}$/
const WINDOWS_RESERVED_TABLE_ID_RE = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i
const VALID_TABLE_STATUSES = new Set(['active', 'paused', 'completed'])
const MAX_TABLES = 100

function isValidTableId(tableId) {
  return typeof tableId === 'string'
    && VALID_TABLE_ID_RE.test(tableId)
    && !WINDOWS_RESERVED_TABLE_ID_RE.test(tableId)
}

function sanitizeTableName(name, fallback = 'Untitled Table') {
  if (typeof name !== 'string') return fallback
  const trimmed = name.trim().replace(/\s+/g, ' ').slice(0, 64)
  return trimmed.length > 0 ? trimmed : fallback
}

function extractSeatSummaries(seats) {
  if (!Array.isArray(seats)) return []
  return seats.map((seat) => ({
    id: seat.id,
    occupied: Boolean(seat.resumeToken || seat.ownerSocketId),
    isAi: seat.isAi === true,
    aiDifficulty: seat.isAi === true ? (seat.aiConfig?.difficulty ?? null) : null,
    playerName: typeof seat.playerName === 'string' && seat.playerName.trim() ? seat.playerName : null,
    commanderName: typeof seat.commanderCard?.name === 'string' ? seat.commanderCard.name : null,
    lifeTotal: Number.isFinite(seat.lifeTotal) ? seat.lifeTotal : 40,
    isEliminated: seat.isEliminated === true,
  }))
}

function resolveWinnerName(seats, winnerSeatId) {
  if (!Number.isSafeInteger(winnerSeatId)) return null
  const seat = (seats ?? []).find((s) => s.id === winnerSeatId)
  if (!seat) return null
  return seat.playerName || `Seat ${seat.id}`
}

function createEmptyMeta(tableId, { name, status = 'active', rulesEnabled = false, planechaseEnabled = false } = {}) {
  const now = new Date().toISOString()
  return {
    id: tableId,
    name: sanitizeTableName(name, tableId === DEFAULT_TABLE_ID ? 'Main Table' : `Table ${tableId.slice(0, 8)}`),
    status: VALID_TABLE_STATUSES.has(status) ? status : 'active',
    createdAt: now,
    updatedAt: now,
    pausedAt: null,
    completedAt: null,
    rulesEnabled: rulesEnabled === true,
    planechaseEnabled: planechaseEnabled === true,
    turnNumber: 0,
    gameStarted: false,
    gameOver: false,
    winnerSeatId: null,
    winnerName: null,
    seats: [],
  }
}

export function createTableManager({
  tablesDir,
  legacyTableStatePath = null,
  backendVersion,
  testMode,
  enableResetVote = !testMode,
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
  judgeFetchImpl = globalThis.fetch,
  judgeConfig = {},
  aiDecksDir,
  aiStepDelayMs,
  internalAiToken = null,
  getServerUrl,
}) {
  const indexPath = join(tablesDir, 'index.json')
  const loadedTables = new Map()
  const tableMetas = new Map()
  let io = null
  let indexSaveTimer = null
  let closing = false

  function getTableDir(tableId) {
    return join(tablesDir, tableId)
  }

  function getTableStatePath(tableId) {
    return join(tablesDir, tableId, 'state.json')
  }

  function getTableReplayPath(tableId) {
    return join(tablesDir, tableId, 'replay.json.gz')
  }

  function persistIndexImmediate() {
    if (indexSaveTimer) {
      clearTimeout(indexSaveTimer)
      indexSaveTimer = null
    }
    if (!persistState) return
    try {
      const payload = {
        schemaVersion: TABLE_INDEX_SCHEMA_VERSION,
        tables: Object.fromEntries(tableMetas.entries()),
      }
      writeFileAtomicSync(indexPath, JSON.stringify(payload, null, 2))
    } catch (error) {
      console.error('Unable to persist tables index:', error)
    }
  }

  function scheduleIndexSave() {
    if (!persistState || closing) return
    if (indexSaveTimer) return
    indexSaveTimer = setTimeout(() => {
      indexSaveTimer = null
      persistIndexImmediate()
    }, Math.max(25, Number.isFinite(saveDebounceMs) ? saveDebounceMs : 50))
    indexSaveTimer.unref?.()
  }

  function listTables() {
    return [...tableMetas.values()]
      .map((meta) => ({
        ...meta,
        seats: Array.isArray(meta.seats) ? meta.seats.map((s) => ({ ...s })) : [],
      }))
      .sort((a, b) => {
        const order = { active: 0, paused: 1, completed: 2 }
        const statusDiff = (order[a.status] ?? 3) - (order[b.status] ?? 3)
        if (statusDiff !== 0) return statusDiff
        return String(b.updatedAt ?? '').localeCompare(String(a.updatedAt ?? ''))
      })
  }

  function broadcastTablesList() {
    if (!io || closing) return
    io.emit('tables-list-updated', listTables())
  }

  function syncMetaFromContext(tableId, ctx, { touchUpdatedAt = true } = {}) {
    const meta = tableMetas.get(tableId)
    if (!meta || !ctx) return null
    const ts = ctx.getTurnState()
    meta.rulesEnabled = ts?.rulesEnabled === true
    meta.planechaseEnabled = ts?.planechaseEnabled === true
    meta.turnNumber = Number.isSafeInteger(ts?.turnNumber) ? ts.turnNumber : 0
    meta.gameStarted = ts?.gameStarted === true
    meta.gameOver = ts?.gameOver === true
    meta.winnerSeatId = Number.isSafeInteger(ts?.winnerSeatId)
      ? ts.winnerSeatId
      : (ts?.gameOver === true ? meta.winnerSeatId : null)
    meta.winnerName = resolveWinnerName(ctx.seats, meta.winnerSeatId)
    meta.seats = extractSeatSummaries(ctx.seats)
    if (touchUpdatedAt) {
      meta.updatedAt = new Date().toISOString()
    }
    scheduleIndexSave()
    return meta
  }

  function buildContextForTable(tableId, { loadFromDisk = loadSavedTableState } = {}) {
    const statePath = getTableStatePath(tableId)
    const zoneViewers = createZoneViewers()

    const ctx = createTableContext({
      tableId,
      getTableMeta: () => {
        const meta = tableMetas.get(tableId)
        return meta ? { ...meta, seats: meta.seats.map((s) => ({ ...s })) } : null
      },
      onTableMutated: () => {
        const meta = tableMetas.get(tableId)
        const ts = ctx.getTurnState()
        const reactivated = Boolean(meta && meta.status === 'completed' && ts?.gameOver !== true)
        if (reactivated) {
          meta.status = 'active'
          meta.pausedAt = null
          meta.completedAt = null
          meta.winnerSeatId = null
          meta.winnerName = null
        }
        syncMetaFromContext(tableId, ctx, { touchUpdatedAt: true })
        if (reactivated) {
          persistIndexImmediate()
          ctx.emitToTable('table-meta', getTableMeta(tableId))
          void ctx.aiSeatManager?.reattachAllAiSeats?.()?.catch?.((error) => {
            console.error(`Unable to reattach AI seats after reactivating table ${tableId}:`, error)
          })
        }
        broadcastTablesList()
      },
      onTableReset: () => {
        const meta = tableMetas.get(tableId)
        if (meta) {
          const wasNonActive = meta.status !== 'active'
          meta.status = 'active'
          meta.pausedAt = null
          meta.completedAt = null
          meta.winnerSeatId = null
          meta.winnerName = null
          syncMetaFromContext(tableId, ctx, { touchUpdatedAt: true })
          if (wasNonActive) {
            persistIndexImmediate()
            ctx.emitToTable('table-meta', getTableMeta(tableId))
          }
          broadcastTablesList()
        }
      },
      onGameOver: () => {
        const meta = tableMetas.get(tableId)
        if (meta && meta.status !== 'completed') {
          completeTableInternal(tableId, ctx, { fromGameOver: true })
        }
      },
      releasePersistedAiSeatsOnLoad: false,
      backendVersion,
      testMode,
      enableResetVote,
      tableStatePath: statePath,
      replayPath: getTableReplayPath(tableId),
      savedDecksPath,
      playersPath,
      staticDir,
      crPath,
      persistState,
      loadSavedTableState: loadFromDisk && existsSync(statePath),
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
    ctx.io = io

    const aiSeatManager = createAiSeatManager({
      tableId,
      getServerUrl,
      seats: ctx.seats,
      getTurnState: () => ctx.getTurnState(),
      savedDecks,
      cardCatalog,
      aiDecksDir,
      defaultStepDelayMs: aiStepDelayMs ?? (testMode ? 35 : 450),
      internalAiToken,
      onSeatMutated: () => {
        ctx.broadcastTable()
      },
    })
    ctx.aiSeatManager = aiSeatManager

    loadedTables.set(tableId, ctx)
    syncMetaFromContext(tableId, ctx, { touchUpdatedAt: false })
    return ctx
  }

  function completeTableInternal(tableId, ctx, { fromGameOver = false } = {}) {
    const meta = tableMetas.get(tableId)
    if (!meta) return { ok: false, error: 'Table not found.' }
    if (meta.status === 'completed') {
      return { ok: true, table: { ...meta, seats: meta.seats.map((s) => ({ ...s })) } }
    }
    const targetCtx = ctx ?? getTable(tableId)
    if (!targetCtx) return { ok: false, error: 'Table not found.' }

    targetCtx.stopPriorityAutomation()
    targetCtx.log.flushAllLifeLogs()
    targetCtx.log.clearPendingTimers()
    targetCtx.aiSeatManager?.detachAllAiSeats()

    const now = new Date().toISOString()
    meta.status = 'completed'
    meta.pausedAt = null
    meta.completedAt = now
    meta.updatedAt = now
    const ts = targetCtx.getTurnState()
    if (!fromGameOver) {
      targetCtx.markGameStatsRecorded?.(true)
      if (ts && ts.gameOver !== true) {
        targetCtx.setTurnState({ ...ts, gameOver: true })
      }
    }
    syncMetaFromContext(tableId, targetCtx, { touchUpdatedAt: false })
    targetCtx.persistTableState(targetCtx.seats, targetCtx.getTurnState(), targetCtx.log.gameLog)
    targetCtx.saveReplayGzipped?.()
    persistIndexImmediate()

    const summary = { ...meta, seats: meta.seats.map((s) => ({ ...s })) }
    targetCtx.emitToTable('table-meta', summary)
    if (!fromGameOver) {
      targetCtx.broadcastTable()
    }
    broadcastTablesList()
    return { ok: true, table: summary }
  }

  // Load existing index or migrate legacy data/table-state.json
  function initializeFromDisk() {
    if (loadSavedTableState && existsSync(indexPath)) {
      try {
        const parsed = JSON.parse(readFileSync(indexPath, 'utf8'))
        if (parsed && typeof parsed.tables === 'object' && parsed.tables !== null) {
          for (const [id, rawMeta] of Object.entries(parsed.tables)) {
            if (!isValidTableId(id) || !rawMeta || typeof rawMeta !== 'object') continue
            tableMetas.set(id, {
              ...createEmptyMeta(id, {
                name: rawMeta.name,
                status: rawMeta.status,
                rulesEnabled: rawMeta.rulesEnabled,
                planechaseEnabled: rawMeta.planechaseEnabled,
              }),
              createdAt: typeof rawMeta.createdAt === 'string' ? rawMeta.createdAt : new Date().toISOString(),
              updatedAt: typeof rawMeta.updatedAt === 'string' ? rawMeta.updatedAt : new Date().toISOString(),
              pausedAt: typeof rawMeta.pausedAt === 'string' ? rawMeta.pausedAt : null,
              completedAt: typeof rawMeta.completedAt === 'string' ? rawMeta.completedAt : null,
              turnNumber: Number.isSafeInteger(rawMeta.turnNumber) ? rawMeta.turnNumber : 0,
              gameStarted: rawMeta.gameStarted === true,
              gameOver: rawMeta.gameOver === true,
              winnerSeatId: Number.isSafeInteger(rawMeta.winnerSeatId) ? rawMeta.winnerSeatId : null,
              winnerName: typeof rawMeta.winnerName === 'string' ? rawMeta.winnerName : null,
              seats: Array.isArray(rawMeta.seats) ? rawMeta.seats : [],
            })
          }
        }
      } catch (error) {
        console.error('Unable to read tables index, rebuilding:', error)
      }
    }

    // Legacy migration: data/table-state.json -> data/tables/default/state.json
    const defaultStatePath = getTableStatePath(DEFAULT_TABLE_ID)
    if (loadSavedTableState && legacyTableStatePath && existsSync(legacyTableStatePath) && !existsSync(defaultStatePath)) {
      try {
        mkdirSync(getTableDir(DEFAULT_TABLE_ID), { recursive: true })
        copyFileSync(legacyTableStatePath, defaultStatePath)
        if (!tableMetas.has(DEFAULT_TABLE_ID)) {
          tableMetas.set(DEFAULT_TABLE_ID, createEmptyMeta(DEFAULT_TABLE_ID, { name: 'Main Table' }))
        }
      } catch (error) {
        console.error('Unable to migrate legacy table-state.json:', error)
      }
    }

    // Ensure default table exists if no tables exist yet (or always ensure default for legacy routes)
    if (!tableMetas.has(DEFAULT_TABLE_ID)) {
      tableMetas.set(DEFAULT_TABLE_ID, createEmptyMeta(DEFAULT_TABLE_ID, { name: 'Main Table' }))
    }

    // Eagerly load active tables (especially 'default'); paused/completed can be lazy-loaded on demand
    for (const [id, meta] of tableMetas.entries()) {
      if (meta.status === 'active' || id === DEFAULT_TABLE_ID) {
        buildContextForTable(id, { loadFromDisk: loadSavedTableState })
      }
    }

    persistIndexImmediate()
  }

  initializeFromDisk()

  function getTable(tableId = DEFAULT_TABLE_ID) {
    const id = typeof tableId === 'string' && tableId.length > 0 ? tableId : DEFAULT_TABLE_ID
    if (!isValidTableId(id)) return null
    if (loadedTables.has(id)) return loadedTables.get(id)
    if (!tableMetas.has(id)) return null
    return buildContextForTable(id, { loadFromDisk: true })
  }

  function getDefaultTable() {
    if (!tableMetas.has(DEFAULT_TABLE_ID)) {
      const created = createTable({ id: DEFAULT_TABLE_ID, name: 'Main Table' })
      if (!created.ok) return null
    }
    return getTable(DEFAULT_TABLE_ID)
  }

  function getTableMeta(tableId) {
    const meta = tableMetas.get(tableId)
    return meta ? { ...meta, seats: meta.seats.map((s) => ({ ...s })) } : null
  }

  function createTable({ id = null, name = '', rulesEnabled = false, planechaseEnabled = false } = {}) {
    if (tableMetas.size >= MAX_TABLES && (id === null || id === undefined || !tableMetas.has(id))) {
      return {
        ok: false,
        error: `Maximum number of tables (${MAX_TABLES}) reached. Delete completed tables before creating a new one.`,
      }
    }
    let tableId
    if (id !== null && id !== undefined && id !== '') {
      if (!isValidTableId(id)) {
        return { ok: false, error: 'Table ID must be 1–48 letters, digits, hyphens, or underscores.' }
      }
      if (tableMetas.has(id)) {
        return { ok: false, error: `A table with ID "${id}" already exists.` }
      }
      tableId = id
    } else {
      do {
        tableId = `table-${randomUUID().slice(0, 8)}`
      } while (tableMetas.has(tableId))
    }

    const meta = createEmptyMeta(tableId, {
      name: sanitizeTableName(name, `Game ${tableMetas.size + 1}`),
      status: 'active',
      rulesEnabled: rulesEnabled === true,
      planechaseEnabled: planechaseEnabled === true,
    })
    tableMetas.set(tableId, meta)

    const ctx = buildContextForTable(tableId, { loadFromDisk: false })
    if (rulesEnabled === true || planechaseEnabled === true) {
      ctx.setTurnState({
        ...createDefaultTurnState(),
        rulesEnabled: rulesEnabled === true,
        planechaseEnabled: planechaseEnabled === true,
      })
    }
    syncMetaFromContext(tableId, ctx, { touchUpdatedAt: true })
    ctx.persistTableState(ctx.seats, ctx.getTurnState(), ctx.log.gameLog)
    persistIndexImmediate()
    broadcastTablesList()

    return { ok: true, table: getTableMeta(tableId), ctx }
  }

  function renameTable(tableId, name) {
    const meta = tableMetas.get(tableId)
    if (!meta) return { ok: false, error: 'Table not found.' }
    const nextName = sanitizeTableName(name, '')
    if (!nextName) return { ok: false, error: 'Enter a valid table name.' }
    meta.name = nextName
    meta.updatedAt = new Date().toISOString()
    persistIndexImmediate()
    const summary = getTableMeta(tableId)
    const ctx = loadedTables.get(tableId)
    ctx?.emitToTable('table-meta', summary)
    broadcastTablesList()
    return { ok: true, table: summary }
  }

  function deleteTable(tableId) {
    if (tableId === DEFAULT_TABLE_ID) {
      return { ok: false, error: 'The default table cannot be deleted.' }
    }
    if (!tableMetas.has(tableId)) {
      return { ok: false, error: 'Table not found.' }
    }
    const ctx = loadedTables.get(tableId)
    if (ctx) {
      ctx.stopPriorityAutomation()
      ctx.cancelPendingSave()
      ctx.beginShutdown({ flush: false })
      ctx.log.clearPendingTimers()
      ctx.aiSeatManager?.removeAllAiSeats()
      ctx.emitToTable('table-deleted', { tableId })
      loadedTables.delete(tableId)
    }
    tableMetas.delete(tableId)
    if (persistState) {
      try {
        rmSync(getTableDir(tableId), { recursive: true, force: true })
      } catch (error) {
        console.error(`Unable to remove table directory for ${tableId}:`, error)
      }
    }
    persistIndexImmediate()
    broadcastTablesList()
    return { ok: true, tableId }
  }

  function pauseTable(tableId) {
    const meta = tableMetas.get(tableId)
    if (!meta) return { ok: false, error: 'Table not found.' }
    if (meta.status === 'completed') {
      return { ok: false, error: 'Completed tables cannot be paused.' }
    }
    if (meta.status === 'paused') {
      return { ok: true, table: getTableMeta(tableId) }
    }
    const ctx = getTable(tableId)
    if (!ctx) return { ok: false, error: 'Table not found.' }

    ctx.stopPriorityAutomation()
    ctx.log.flushAllLifeLogs()
    ctx.log.clearPendingTimers()
    ctx.aiSeatManager?.detachAllAiSeats()

    const now = new Date().toISOString()
    meta.status = 'paused'
    meta.pausedAt = now
    meta.updatedAt = now
    syncMetaFromContext(tableId, ctx, { touchUpdatedAt: false })
    ctx.persistTableState(ctx.seats, ctx.getTurnState(), ctx.log.gameLog)
    ctx.saveReplayGzipped?.({ recordCurrent: false })
    persistIndexImmediate()

    const summary = getTableMeta(tableId)
    ctx.emitToTable('table-meta', summary)
    ctx.broadcastTable()
    broadcastTablesList()
    return { ok: true, table: summary }
  }

  async function resumeTable(tableId) {
    const meta = tableMetas.get(tableId)
    if (!meta) return { ok: false, error: 'Table not found.' }
    if (meta.status === 'completed') {
      return { ok: false, error: 'Completed tables cannot be resumed.' }
    }
    const ctx = getTable(tableId)
    if (!ctx) return { ok: false, error: 'Table not found.' }
    if (meta.status === 'active') {
      return { ok: true, table: getTableMeta(tableId) }
    }

    const now = new Date().toISOString()
    meta.status = 'active'
    meta.pausedAt = null
    meta.updatedAt = now
    syncMetaFromContext(tableId, ctx, { touchUpdatedAt: false })
    persistIndexImmediate()

    const summary = getTableMeta(tableId)
    ctx.emitToTable('table-meta', summary)
    ctx.broadcastTable()
    broadcastTablesList()

    // Reattach any persisted AI seats after table is active
    let aiReattachResults = []
    if (ctx.aiSeatManager) {
      try {
        aiReattachResults = await ctx.aiSeatManager.reattachAllAiSeats()
        for (const res of aiReattachResults) {
          if (!res?.ok) {
            console.warn(`Failed to reattach AI seat ${res?.seatId} on table ${tableId}:`, res?.error ?? 'unknown error')
          }
        }
        if (aiReattachResults.length > 0) ctx.broadcastTable()
      } catch (error) {
        console.error(`Unable to reattach AI seats for table ${tableId}:`, error)
      }
    }
    ctx.schedulePriorityAutomation()

    return { ok: true, table: getTableMeta(tableId), aiReattachResults }
  }

  function completeTable(tableId) {
    return completeTableInternal(tableId, null, { fromGameOver: false })
  }

  function evictIfIdle(tableId) {
    if (!persistState) return false
    if (tableId === DEFAULT_TABLE_ID) return false
    const meta = tableMetas.get(tableId)
    if (!meta) return false
    const ctx = loadedTables.get(tableId)
    if (!ctx) return false
    const roomSockets = io?.sockets?.adapter?.rooms?.get(tableRoom(tableId))
    if (roomSockets && roomSockets.size > 0) return false
    if (meta.status === 'active') {
      const hasOccupiedSeat = ctx.seats.some((seat) => Boolean(seat.resumeToken || seat.ownerSocketId))
      const ts = ctx.getTurnState()
      if (hasOccupiedSeat || ts?.gameStarted === true) return false
    }
    ctx.stopPriorityAutomation()
    ctx.log.clearPendingTimers()
    ctx.flushPendingSave()
    ctx.saveReplayGzipped?.({ recordCurrent: false })
    ctx.aiSeatManager?.detachAllAiSeats()
    loadedTables.delete(tableId)
    return true
  }

  async function reattachActiveAiSeats() {
    for (const [tableId, ctx] of loadedTables.entries()) {
      const meta = tableMetas.get(tableId)
      if (meta?.status === 'active' && ctx.aiSeatManager) {
        try {
          await ctx.aiSeatManager.reattachAllAiSeats()
        } catch (error) {
          console.error(`Unable to reattach AI seats for table ${tableId} on startup:`, error)
        }
      }
    }
  }

  function setIo(nextIo) {
    io = nextIo
    for (const ctx of loadedTables.values()) {
      ctx.io = nextIo
    }
  }

  function flushAllPendingSaves() {
    let flushed = false
    for (const ctx of loadedTables.values()) {
      if (ctx.flushPendingSave()) flushed = true
    }
    persistIndexImmediate()
    return flushed
  }

  function closeAll() {
    closing = true
    if (indexSaveTimer) {
      clearTimeout(indexSaveTimer)
      indexSaveTimer = null
    }
    for (const ctx of loadedTables.values()) {
      try {
        ctx.beginShutdown()
      } catch (error) {
        console.error(`Unable to flush table ${ctx.tableId} on close:`, error)
      }
      ctx.aiSeatManager?.detachAllAiSeats()
      ctx.log.clearPendingTimers()
      ctx.cancelPendingSave()
      ctx.stopPriorityAutomation()
    }
    persistIndexImmediate()
  }

  function getTableReplaySummary(tableId) {
    const meta = tableMetas.get(tableId)
    if (!meta) return null
    const ctx = getTable(tableId)
    return ctx?.getReplaySummary?.() ?? null
  }

  function getTableReplayFrame(tableId, frameIndex) {
    const meta = tableMetas.get(tableId)
    if (!meta) return null
    const ctx = getTable(tableId)
    return ctx?.getReplayFrame?.(frameIndex) ?? null
  }

  return {
    tablesDir,
    indexPath,
    setIo,
    listTables,
    broadcastTablesList,
    getTable,
    getDefaultTable,
    getTableMeta,
    getTableReplaySummary,
    getTableReplayFrame,
    createTable,
    renameTable,
    deleteTable,
    pauseTable,
    resumeTable,
    completeTable,
    evictIfIdle,
    reattachActiveAiSeats,
    flushAllPendingSaves,
    closeAll,
    hasTable: (tableId) => tableMetas.has(tableId),
    isLoaded: (tableId) => loadedTables.has(tableId),
    getLoadedTableIds: () => [...loadedTables.keys()],
  }
}
