import { afterEach, describe, expect, it } from 'vitest'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { io as createSocketClient } from 'socket.io-client'
import { createTableServer } from '../server.mjs'
import { createDefaultSeat } from '../server/table/seat-session.mjs'
import { saveTableState } from '../server/table/table-store.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'

const tempDirs: string[] = []
const activeServers: Array<{ close: () => Promise<void> }> = []
const activeSockets: Array<{ disconnect: () => void }> = []

function makeTempDir() {
  const dir = mkdtempSync(join(tmpdir(), 'multi-table-'))
  tempDirs.push(dir)
  return dir
}

const stubCatalog = {
  findPlayableCardByName: () => null,
  findCardsByType: () => [],
  getCreatureTypes: () => [],
  getStatus: () => ({ ready: false }),
  isImporting: () => false,
  close: () => {},
}

async function connectClient(url: string, query: Record<string, string> = {}) {
  const socket = createSocketClient(url, {
    transports: ['websocket'],
    reconnection: false,
    query,
  })
  activeSockets.push(socket)
  const received: {
    tableSyncs: any[]
    gameLogEntries: any[]
    gameLogHistory: any[][]
    tablesLists: any[][]
    tableMetas: any[]
  } = {
    tableSyncs: [],
    gameLogEntries: [],
    gameLogHistory: [],
    tablesLists: [],
    tableMetas: [],
  }
  socket.on('table-sync', (payload) => received.tableSyncs.push(payload))
  socket.on('game-log-entry', (entry) => received.gameLogEntries.push(entry))
  socket.on('game-log-history', (entries) => received.gameLogHistory.push(entries))
  socket.on('tables-list-updated', (tables) => received.tablesLists.push(tables))
  socket.on('table-meta', (meta) => received.tableMetas.push(meta))

  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Timed out connecting test socket')), 5000)
    socket.once('connect', () => {
      clearTimeout(timer)
      resolve()
    })
    socket.once('connect_error', (err) => {
      clearTimeout(timer)
      reject(err)
    })
  })

  const emitAck = <T = any>(event: string, payload?: unknown): Promise<T> => new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Timeout waiting for ${event}`)), 5000)
    const cb = (res: T) => {
      clearTimeout(timer)
      resolve(res)
    }
    if (payload === undefined) socket.emit(event, cb)
    else socket.emit(event, payload, cb)
  })

  return { socket, received, emitAck }
}

afterEach(async () => {
  while (activeSockets.length > 0) {
    activeSockets.pop()?.disconnect()
  }
  while (activeServers.length > 0) {
    await activeServers.pop()?.close()
  }
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

describe('Multi-table backend lifecycle (Phases 1–3)', () => {
  it('isolates concurrent tables with zero state or event leakage and supports room switching', async () => {
    const dir = makeTempDir()
    const server = await createTableServer({
      port: 0,
      host: '127.0.0.1',
      testMode: true,
      persistState: true,
      loadSavedTableState: false,
      loadSavedDecksFromDisk: false,
      loadSavedPlayersFromDisk: false,
      tableStatePath: join(dir, 'table-state.json'),
      cardCatalog: stubCatalog,
    })
    activeServers.push(server)
    const port = await server.listen(0, '127.0.0.1')
    const url = `http://127.0.0.1:${port}`

    const clientA = await connectClient(url, { clientMode: 'spa' })
    const clientB = await connectClient(url, { clientMode: 'spa' })

    const createdA = await clientA.emitAck('create-table', { id: 'game-a', name: 'Friday Night EDH' })
    const createdB = await clientB.emitAck('create-table', { id: 'game-b', name: 'Cedh Pod' })
    expect(createdA.ok).toBe(true)
    expect(createdB.ok).toBe(true)

    expect((await clientA.emitAck('join-table', { tableId: 'game-a' })).ok).toBe(true)
    expect((await clientB.emitAck('join-table', { tableId: 'game-b' })).ok).toBe(true)

    expect((await clientA.emitAck('claim-seat', { seatId: 1, playerName: 'Alice' })).ok).toBe(true)
    expect((await clientB.emitAck('claim-seat', { seatId: 1, playerName: 'Bob' })).ok).toBe(true)

    const syncCountBBefore = clientB.received.tableSyncs.length
    expect((await clientA.emitAck('adjust-life', -1)).ok).toBe(true)
    await new Promise((r) => setTimeout(r, 50))

    // Table B must NOT receive Table A's table-sync or life change
    expect(clientB.received.tableSyncs.length).toBe(syncCountBBefore)
    expect(server.tableManager.getTable('game-a')!.seats[0].lifeTotal).toBe(39)
    expect(server.tableManager.getTable('game-b')!.seats[0].lifeTotal).toBe(40)

    // Switch Client A to Table B and verify it sees Bob's table cleanly
    expect((await clientA.emitAck('join-table', { tableId: 'game-b' })).ok).toBe(true)
    const latestSyncA = clientA.received.tableSyncs.at(-1)
    expect(latestSyncA.tableId).toBe('game-b')
    expect(latestSyncA.seats[0].playerName).toBe('Bob')
    expect(latestSyncA.seats[0].lifeTotal).toBe(40)
  })

  it('persists multiple tables and full game logs (>200 entries) across restart, and migrates legacy table-state.json', async () => {
    const dir = makeTempDir()
    const legacyPath = join(dir, 'table-state.json')
    const legacySeats = [createDefaultSeat(1), createDefaultSeat(2), createDefaultSeat(3), createDefaultSeat(4)]
    legacySeats[0].playerName = 'LegacyHero'
    legacySeats[0].lifeTotal = 27
    saveTableState(legacyPath, legacySeats)

    const server1 = await createTableServer({
      port: 0,
      host: '127.0.0.1',
      testMode: true,
      persistState: true,
      loadSavedTableState: true,
      loadSavedDecksFromDisk: false,
      loadSavedPlayersFromDisk: false,
      tableStatePath: legacyPath,
      cardCatalog: stubCatalog,
    })
    activeServers.push(server1)

    // Legacy table-state.json migrated to default
    expect(server1.seats[0].playerName).toBe('LegacyHero')
    expect(server1.seats[0].lifeTotal).toBe(27)
    expect(existsSync(join(dir, 'tables', 'default', 'state.json'))).toBe(true)

    // Create a second table and append 250 log entries (above old 200 cap)
    const created = server1.tableManager.createTable({ id: 'long-game', name: 'Long Game' })
    expect(created.ok).toBe(true)
    const longCtx = server1.tableManager.getTable('long-game')!
    for (let i = 1; i <= 250; i += 1) {
      longCtx.log.appendGameLogEntry(`Event #${i}`, 'card', Math.ceil(i / 10))
    }
    longCtx.broadcastTable()
    await server1.close()
    activeServers.pop()

    // Restart server and verify both tables + all 250 log entries survive
    const server2 = await createTableServer({
      port: 0,
      host: '127.0.0.1',
      testMode: true,
      persistState: true,
      loadSavedTableState: true,
      loadSavedDecksFromDisk: false,
      loadSavedPlayersFromDisk: false,
      tableStatePath: legacyPath,
      cardCatalog: stubCatalog,
    })
    activeServers.push(server2)

    expect(server2.seats[0].playerName).toBe('LegacyHero')
    const restoredLong = server2.tableManager.getTable('long-game')!
    expect(restoredLong.log.gameLog.length).toBe(250)
    expect(restoredLong.log.gameLog[0].message).toBe('Event #1')
    expect(restoredLong.log.gameLog[249].message).toBe('Event #250')
  })

  it('pauses and resumes a table, blocks mutations while paused, and reattaches AI bots on resume', async () => {
    const dir = makeTempDir()
    const server = await createTableServer({
      port: 0,
      host: '127.0.0.1',
      testMode: true,
      persistState: true,
      loadSavedTableState: false,
      loadSavedDecksFromDisk: false,
      loadSavedPlayersFromDisk: false,
      tableStatePath: join(dir, 'table-state.json'),
      aiDecksDir: join(dir, 'no-ai-decks'),
      aiStepDelayMs: 40,
      cardCatalog: stubCatalog,
    })
    activeServers.push(server)
    const port = await server.listen(0, '127.0.0.1')
    const url = `http://127.0.0.1:${port}`

    const client = await connectClient(url, { clientMode: 'spa' })
    const created = await client.emitAck('create-table', { id: 'pause-test', name: 'Pause Test' })
    expect(created.ok).toBe(true)
    expect((await client.emitAck('join-table', { tableId: 'pause-test' })).ok).toBe(true)
    expect((await client.emitAck('claim-seat', { seatId: 1, playerName: 'Alice' })).ok).toBe(true)
    expect((await client.emitAck('add-ai-seat', { seatId: 2, deckSource: 'random' })).ok).toBe(true)

    const ctx = server.tableManager.getTable('pause-test')!
    expect(ctx.aiSeatManager.isAiSeat(2)).toBe(true)

    // Pause table
    const pauseRes = await client.emitAck('pause-table', { tableId: 'pause-test' })
    expect(pauseRes.ok).toBe(true)
    expect(pauseRes.table.status).toBe('paused')
    expect(ctx.aiSeatManager.isAiSeat(2)).toBe(false)
    // AI seat state must NOT be wiped
    expect(ctx.seats[1].isAi).toBe(true)
    expect(ctx.seats[1].resumeToken).toBeTruthy()

    // Mutations must be rejected while paused
    const blockedLife = await client.emitAck('adjust-life', -1)
    expect(blockedLife.ok).toBe(false)
    expect(blockedLife.error).toContain('paused')

    // Resume table and verify AI bot reattaches and mutations work again
    const resumeRes = await client.emitAck('resume-table', { tableId: 'pause-test' })
    expect(resumeRes.ok).toBe(true)
    expect(resumeRes.table.status).toBe('active')
    expect(ctx.aiSeatManager.isAiSeat(2)).toBe(true)

    const allowedLife = await client.emitAck('adjust-life', -1)
    expect(allowedLife.ok).toBe(true)
    expect(ctx.seats[0].lifeTotal).toBe(39)
  })

  it('automatically archives completed games as read-only and reveals all hands for post-game review', async () => {
    const dir = makeTempDir()
    const server = await createTableServer({
      port: 0,
      host: '127.0.0.1',
      testMode: true,
      persistState: true,
      loadSavedTableState: false,
      loadSavedDecksFromDisk: false,
      loadSavedPlayersFromDisk: false,
      tableStatePath: join(dir, 'table-state.json'),
      cardCatalog: stubCatalog,
    })
    activeServers.push(server)
    const port = await server.listen(0, '127.0.0.1')
    const url = `http://127.0.0.1:${port}`

    const player1 = await connectClient(url, { clientMode: 'spa' })
    const spectator = await connectClient(url, { clientMode: 'spa' })

    expect((await player1.emitAck('create-table', { id: 'review-game', name: 'Championship' })).ok).toBe(true)
    expect((await player1.emitAck('join-table', { tableId: 'review-game' })).ok).toBe(true)
    expect((await spectator.emitAck('join-table', { tableId: 'review-game' })).ok).toBe(true)

    expect((await player1.emitAck('claim-seat', { seatId: 1, playerName: 'Champion' })).ok).toBe(true)
    const ctx = server.tableManager.getTable('review-game')!
    ctx.seats[0].handCards = [{ id: 'secret-1', name: 'Black Lotus', type_line: 'Artifact', imageUrl: 'https://example.com/lotus.jpg' }]
    ctx.seats[0].handCount = 1
    ctx.broadcastTable()
    await new Promise((r) => setTimeout(r, 40))

    // While active, spectator must NOT see Seat 1's hand cards
    const activeSpectatorSync = spectator.received.tableSyncs.at(-1)
    expect(activeSpectatorSync.seats[0].handCards).toEqual([])
    expect(activeSpectatorSync.seats[0].handCount).toBe(1)

    // Transition gameOver -> true to trigger automatic completion
    ctx.setTurnState({
      ...createRulesRuntimeState(),
      turnNumber: 7,
      gameStarted: true,
      gameOver: true,
      winnerSeatId: 1,
    })
    ctx.broadcastTable()
    await new Promise((r) => setTimeout(r, 40))

    const meta = server.tableManager.getTableMeta('review-game')!
    expect(meta.status).toBe('completed')
    expect(meta.completedAt).toBeTruthy()
    expect(meta.winnerSeatId).toBe(1)
    expect(meta.winnerName).toBe('Champion')

    // Now completed: spectator MUST see Seat 1's hand cards for post-game review
    const completedSpectatorSync = spectator.received.tableSyncs.at(-1)
    expect(completedSpectatorSync.seats[0].handCards).toHaveLength(1)
    expect(completedSpectatorSync.seats[0].handCards[0].name).toBe('Black Lotus')

    // Mutations must be rejected on completed tables
    const blockedReset = await player1.emitAck('reset-board')
    expect(blockedReset.ok).toBe(false)
    expect(blockedReset.error).toContain('read-only')

    const blockedLife = await player1.emitAck('adjust-life', -1)
    expect(blockedLife.ok).toBe(false)
    expect(blockedLife.error).toContain('read-only')
  })
})
