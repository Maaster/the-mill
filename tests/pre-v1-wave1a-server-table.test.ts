import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { io as createSocketClient } from 'socket.io-client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { BACKEND_VERSION, createTableServer } from '../server.mjs'
import { createHttpRequestHandler } from '../server/app/http-routes.mjs'
import { createTableContext } from '../server/app/table-context.mjs'
import { createCardImageStore } from '../server/decks/card-images.mjs'
import {
  getCombatDamageDealtBySeatThisGame,
  getDamageDealtBySeatThisGame,
  getDamageReceivedBySeatThisGame,
  playerWasDealtCombatDamageThisGameByName,
  recordDamageEvent,
} from '../server/engine/damage-history.mjs'
import {
  getPlayerGameStats,
  incrementPlayerGameStat,
  recordEliminationWave,
} from '../server/engine/player-stats.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { serializeSeats, serializeTurnStateForSocket } from '../server/table-view.mjs'
import { buildBoardstateExport } from '../server/table/boardstate-export.mjs'
import { importBoardstateIntoContext } from '../server/table/boardstate-import.mjs'
import {
  millCardFromLibrary,
  moveCardToBattlefield,
  moveCardToCommandZone,
  moveCardToGraveyard,
  moveCardToLibrary,
} from '../server/table/card-movement.mjs'
import { loadPlayerProfiles, upsertPlayerProfile } from '../server/table/player-profiles.mjs'
import { createReplayRecorder, reconstructReplayFrame } from '../server/table/replay-store.mjs'
import { createDefaultSeat } from '../server/table/seat-session.mjs'
import { loadTableSnapshot, saveTableState } from '../server/table/table-store.mjs'
import { cloneWithSymbols as cloneFromUndo } from '../server/table/undo-stack.mjs'
import { writeFileAtomicSync } from '../server/util/atomic-file.mjs'
import { cloneWithSymbols } from '../server/util/clone-with-symbols.mjs'
import { APP_VERSION } from '../server/version.mjs'

const tempDirs: string[] = []
const activeServers: Array<{ close: () => Promise<void> }> = []
const activeSockets: Array<{ disconnect: () => void }> = []

function makeTempDir() {
  const dir = mkdtempSync(join(tmpdir(), 'wave1a-'))
  tempDirs.push(dir)
  return dir
}

const stubCatalog = {
  findPlayableCardByName: (name: string) => {
    if (name === 'Command Tower') {
      return {
        id: 'cat-cmd-tower',
        name: 'Command Tower',
        type_line: 'Land',
        oracle_text: "{T}: Add one mana of any color in your commander's color identity.",
        produced_mana: ['W', 'U', 'B', 'R', 'G'],
      }
    }
    return null
  },
  findCardById: () => null,
  findCardsByType: () => [],
  findPlanarCards: () => [
    {
      id: 'plane-1',
      name: 'Naya',
      type_line: 'Plane — Alara',
      oracle_text: 'You may play any number of lands on each of your turns.',
      scryfall_uri: 'https://scryfall.com/card/opca/55/naya',
      imageUrl: 'https://cards.scryfall.io/grid/front/0/0/00000000-0000-0000-0000-000000000001.webp',
    },
    {
      id: 'plane-2',
      name: 'Bant',
      type_line: 'Plane — Alara',
      oracle_text: 'All creatures have exalted.',
      scryfall_uri: 'https://scryfall.com/card/opca/15/bant',
      imageUrl: 'https://cards.scryfall.io/grid/front/0/0/00000000-0000-0000-0000-000000000002.webp',
    },
  ],
  getCreatureTypes: () => ['Elf', 'Goblin'],
  getStatus: () => ({ ready: true, cardCount: 1, importedAt: null }),
  isImporting: () => false,
  close: () => {},
}

async function connectClient(url: string, query: Record<string, string> = { clientMode: 'spa' }) {
  const socket = createSocketClient(url, {
    transports: ['websocket'],
    reconnection: false,
    query,
  })
  activeSockets.push(socket)
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Socket connect timeout')), 5000)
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
  return { socket, emitAck }
}

afterEach(async () => {
  vi.restoreAllMocks()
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

describe('Wave 1A — 1. Multi-Table Lifecycle Fixes', () => {
  it('rejects deleting DEFAULT_TABLE_ID, prevents deleted table disk resurrection on disconnect, and blocks spectator sabotage of active games', async () => {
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

    // Default table cannot be deleted via manager, HTTP, or socket
    expect(server.tableManager.deleteTable('default').ok).toBe(false)
    const httpDelDefault = await fetch(`${url}/api/tables/default`, { method: 'DELETE' })
    expect(httpDelDefault.status).toBe(400)

    const seatedPlayer = await connectClient(url)
    const spectator = await connectClient(url)

    expect((await seatedPlayer.emitAck('delete-table', { tableId: 'default' })).ok).toBe(false)

    const created = await seatedPlayer.emitAck('create-table', { id: 'pod-1', name: 'Pod One' })
    expect(created.ok).toBe(true)
    expect((await seatedPlayer.emitAck('join-table', { tableId: 'pod-1' })).ok).toBe(true)
    expect((await spectator.emitAck('join-table', { tableId: 'pod-1' })).ok).toBe(true)
    expect((await seatedPlayer.emitAck('claim-seat', { seatId: 1, playerName: 'Alice' })).ok).toBe(true)

    // Unseated spectator cannot sabotage an active table that has a connected human seat
    expect((await spectator.emitAck('pause-table', { tableId: 'pod-1' })).ok).toBe(false)
    expect((await spectator.emitAck('complete-table', { tableId: 'pod-1' })).ok).toBe(false)
    expect((await spectator.emitAck('delete-table', { tableId: 'pod-1' })).ok).toBe(false)
    expect((await spectator.emitAck('rename-table', { tableId: 'pod-1', name: 'Hijacked' })).ok).toBe(false)
    expect(server.tableManager.getTableMeta('pod-1')?.name).toBe('Pod One')

    // Seated player CAN rename and delete the table
    expect((await seatedPlayer.emitAck('rename-table', { tableId: 'pod-1', name: 'Alice Pod' })).ok).toBe(true)
    const podDir = join(dir, 'tables', 'pod-1')
    expect(existsSync(join(podDir, 'state.json'))).toBe(true)

    expect((await seatedPlayer.emitAck('delete-table', { tableId: 'pod-1' })).ok).toBe(true)
    expect(existsSync(podDir)).toBe(false)

    // Stale table-scoped events on the deleted table are rejected cleanly
    const staleAct = await seatedPlayer.emitAck('adjust-life', -1)
    expect(staleAct).toEqual({ ok: false, error: 'Table no longer exists.' })

    // Disconnecting seatedPlayer & spectator must NOT resurrect data/tables/pod-1/state.json!
    seatedPlayer.socket.disconnect()
    spectator.socket.disconnect()
    await new Promise((r) => setTimeout(r, 80))
    expect(existsSync(podDir)).toBe(false)
  })

  it('reattaches AI seats on completed -> active reactivation and clears AI seats cleanly on resetTableState({ preserveClaims: true })', async () => {
    const dir = makeTempDir()
    const server = await createTableServer({
      port: 0,
      host: '127.0.0.1',
      testMode: true,
      persistState: false,
      loadSavedTableState: false,
      loadSavedDecksFromDisk: false,
      loadSavedPlayersFromDisk: false,
      tableStatePath: join(dir, 'table-state.json'),
      aiDecksDir: join(dir, 'no-ai-decks'),
      cardCatalog: stubCatalog,
    })
    activeServers.push(server)
    const port = await server.listen(0, '127.0.0.1')
    const url = `http://127.0.0.1:${port}`

    const client = await connectClient(url)
    expect((await client.emitAck('create-table', { id: 'ai-reactivate', name: 'AI Pod' })).ok).toBe(true)
    expect((await client.emitAck('join-table', { tableId: 'ai-reactivate' })).ok).toBe(true)
    expect((await client.emitAck('claim-seat', { seatId: 1, playerName: 'Alice' })).ok).toBe(true)
    expect((await client.emitAck('add-ai-seat', { seatId: 2, deckSource: 'random' })).ok).toBe(true)

    const ctx = server.tableManager.getTable('ai-reactivate')!
    expect(ctx.aiSeatManager.isAiSeat(2)).toBe(true)

    // Complete table (detaches AI bot)
    expect(server.tableManager.completeTable('ai-reactivate').ok).toBe(true)
    expect(ctx.aiSeatManager.isAiSeat(2)).toBe(false)

    // Reactivate table (gameOver -> false) and verify AI bot reattaches automatically
    ctx.setTurnState({ ...ctx.getTurnState(), gameOver: false })
    ctx.broadcastTable()

    const deadline = Date.now() + 3000
    while (Date.now() < deadline && !ctx.aiSeatManager.isAiSeat(2)) {
      await new Promise((r) => setTimeout(r, 30))
    }
    expect(server.tableManager.getTableMeta('ai-reactivate')?.status).toBe('active')
    expect(ctx.aiSeatManager.isAiSeat(2)).toBe(true)

    // resetTableState({ preserveClaims: true }) keeps human seat 1 claimed while removing AI seat 2 cleanly
    ctx.resetTableState({ preserveClaims: true })
    expect(ctx.seats[0].playerName).toBe('Alice')
    expect(ctx.seats[0].resumeToken).toBeTruthy()
    expect(ctx.seats[1].isAi).toBe(false)
    expect(ctx.seats[1].resumeToken).toBeNull()
    expect(ctx.aiSeatManager.isAiSeat(2)).toBe(false)
  })
})

describe('Wave 1A — 2. Replay Timeline (#11) Fixes', () => {
  it('reconstructs zone counts, supplemental zones, partner commanders, phased-out groups, dynamic card keys, tombstones, in-place turn updates, and undo rewinds', () => {
    const recorder = createReplayRecorder({ tableId: 'r-fix' })
    const seat1 = {
      ...createDefaultSeat(1),
      resumeToken: 'tok-1',
      playerName: 'Alice',
      commanderCount: 2,
      partnerCount: 4,
      hasCityBlessing: true,
      hasEnduringStory: true,
      stickerSheets: ['Eldrazi Guacamole Tightrope'],
      restrictedManaCounters: { powerstone: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 2 } },
      snowManaCounters: { white: 0, blue: 1, black: 0, red: 0, green: 0, colorless: 0 },
      commanderCard: { id: 'cmd-1', name: 'Thrasios, Triton Hero', type_line: 'Legendary Creature — Merfolk Wizard' },
      partnerCommanderCard: { id: 'cmd-2', name: 'Tymna the Weaver', type_line: 'Legendary Creature — Human Cleric' },
      mainDeck: [{ id: 'd-1', name: 'Forest', type_line: 'Basic Land — Forest' }],
      handCards: [{ id: 'h-1', name: 'Island', type_line: 'Basic Land — Island' }],
      graveyardCards: [{ id: 'g-1', name: 'Opt', type_line: 'Instant' }],
      exileCards: [{ id: 'e-1', name: 'Path to Exile', type_line: 'Instant', airbendCastPermission: { seatId: 1 } }],
      sideboardCards: [{ id: 'sb-1', name: 'Rest in Peace', type_line: 'Enchantment' }],
      sideboard: [{ name: 'Rest in Peace', type_line: 'Enchantment', quantity: 1 }],
      attractionPile: [{ id: 'at-1', name: 'Ferris Wheel', type_line: 'Artifact — Attraction' }],
      junkyardCards: [{ id: 'jk-1', name: 'Drop Tower', type_line: 'Artifact — Attraction' }],
      contraptionPile: [{ id: 'cp-1', name: 'Auto-Key', type_line: 'Artifact — Contraption' }],
      scrapyardCards: [{ id: 'sc-1', name: 'Boomflinger', type_line: 'Artifact — Contraption' }],
      battlefieldCards: [
        {
          id: 'bf-1',
          name: 'Willbender',
          type_line: 'Creature — Human Wizard',
          rotation: 0,
          isFlipped: true,
          isMorphedFaceDown: true,
          plusOneCounters: 1,
        },
      ],
      phasedOutPermanentGroups: [
        {
          id: 'grp-1',
          cards: [
            {
              controllerSeatId: 1,
              battlefieldIndex: 0,
              card: { id: 'ph-1', name: 'Teferi, Master of Time', type_line: 'Legendary Planeswalker — Teferi' },
            },
          ],
        },
      ],
    }

    // Initial untap snapshot for Turn 1
    expect(recorder.recordFrame({
      seats: [seat1],
      turnState: { turnNumber: 1, activeSeatId: 1, step: 'untap', gameStarted: true, gameOver: false },
    })).toBe(true)

    // Later in Turn 1: morph flips face up, taps, and exiled card loses `airbendCastPermission` (tombstone test!)
    seat1.battlefieldCards[0].rotation = 90
    seat1.battlefieldCards[0].isFlipped = false
    delete (seat1.battlefieldCards[0] as any).isMorphedFaceDown
    delete (seat1.exileCards[0] as any).airbendCastPermission

    // Same turnKey updates Frame 0 in place (returns false because no new frame slot was appended)
    expect(recorder.recordFrame({
      seats: [seat1],
      turnState: { turnNumber: 1, activeSeatId: 1, step: 'postcombatMain', gameStarted: true, gameOver: false },
    })).toBe(false)
    expect(recorder.frameCount).toBe(1)

    const replay = recorder.toJSON()
    const frame0 = reconstructReplayFrame(replay, 0)!
    expect(frame0.step).toBe('postcombatMain')
    const rSeat = frame0.seats[0]
    expect(rSeat.deckCount).toBe(1)
    expect(rSeat.handCount).toBe(1)
    expect(rSeat.graveyardCount).toBe(1)
    expect(rSeat.exileCount).toBe(1)
    expect(rSeat.commanderCount).toBe(2)
    expect(rSeat.partnerCount).toBe(4)
    expect(rSeat.hasCityBlessing).toBe(true)
    expect(rSeat.hasEnduringStory).toBe(true)
    expect(rSeat.partnerCommanderCard?.name).toBe('Tymna the Weaver')
    expect(rSeat.sideboardCards[0]?.name).toBe('Rest in Peace')
    expect(rSeat.attractionPile[0]?.name).toBe('Ferris Wheel')
    expect(rSeat.junkyardCards[0]?.name).toBe('Drop Tower')
    expect(rSeat.contraptionPile[0]?.name).toBe('Auto-Key')
    expect(rSeat.scrapyardCards[0]?.name).toBe('Boomflinger')
    expect(rSeat.phasedOutPermanentGroups[0]?.cards[0]?.card?.name).toBe('Teferi, Master of Time')
    expect(rSeat.battlefieldCards[0].rotation).toBe(90)
    expect(rSeat.battlefieldCards[0].isMorphedFaceDown).toBeUndefined()
    expect(rSeat.exileCards[0].airbendCastPermission).toBeUndefined()

    // Verify serializeSeats on reconstructed frame never produces NaN/null exileCount
    const serializedView = serializeSeats(frame0.seats, frame0.turnState, null, (v: any) => v, { revealAll: true })
    expect(serializedView[0].exileCount).toBe(1)
    expect(Number.isNaN(serializedView[0].exileCount)).toBe(false)
    expect(serializedView[0].partnerCommanderCard?.name).toBe('Tymna the Weaver')
    expect(serializedView[0].phasedOutCards).toHaveLength(1)

    // Record Turn 2, then rewind back to Turn 1 via rewindTo
    expect(recorder.recordFrame({
      seats: [seat1],
      turnState: { turnNumber: 2, activeSeatId: 1, step: 'upkeep', gameStarted: true, gameOver: false },
    })).toBe(true)
    expect(recorder.frameCount).toBe(2)

    seat1.lifeTotal = 33
    expect(recorder.rewindTo({
      seats: [seat1],
      turnState: { turnNumber: 1, activeSeatId: 1, step: 'endStep', gameStarted: true, gameOver: false },
    })).toBe(true)
    expect(recorder.frameCount).toBe(1)
    expect(reconstructReplayFrame(recorder.toJSON(), 0)!.seats[0].lifeTotal).toBe(33)
  })

  it('persists pre-pause replay turns across pauseTable + evictIfIdle and reloads them on resume', async () => {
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

    const created = server.tableManager.createTable({ id: 'replay-pause', name: 'Replay Pause', rulesEnabled: true })
    expect(created.ok).toBe(true)
    const ctx1 = server.tableManager.getTable('replay-pause')!
    ctx1.seats[0].resumeToken = 'tok-1'
    ctx1.seats[0].playerName = 'Alice'
    ctx1.seats[1].resumeToken = 'tok-2'
    ctx1.seats[1].playerName = 'Bob'

    // Record Turns 1 and 2 before pause
    ctx1.setTurnState({ ...createRulesRuntimeState(), rulesEnabled: true, gameStarted: true, turnNumber: 1, activeSeatId: 1, step: 'precombatMain' })
    ctx1.broadcastTable()
    ctx1.setTurnState({ ...createRulesRuntimeState(), rulesEnabled: true, gameStarted: true, turnNumber: 2, activeSeatId: 2, step: 'precombatMain' })
    ctx1.broadcastTable()

    // Pause + evict from memory
    expect(server.tableManager.pauseTable('replay-pause').ok).toBe(true)
    expect(server.tableManager.evictIfIdle('replay-pause')).toBe(true)
    expect(server.tableManager.isLoaded('replay-pause')).toBe(false)

    // Resume (reloads from disk), play Turn 3 + win
    expect((await server.tableManager.resumeTable('replay-pause')).ok).toBe(true)
    const ctx2 = server.tableManager.getTable('replay-pause')!
    ctx2.setTurnState({ ...createRulesRuntimeState(), rulesEnabled: true, gameStarted: true, turnNumber: 3, activeSeatId: 1, step: 'precombatMain' })
    ctx2.broadcastTable()
    ctx2.setTurnState({ ...createRulesRuntimeState(), rulesEnabled: true, gameStarted: true, turnNumber: 3, activeSeatId: 1, gameOver: true, winnerSeatId: 1 })
    ctx2.broadcastTable()

    const summary = server.tableManager.getTableReplaySummary('replay-pause')!
    expect(summary.frames.map((f: any) => f.turnNumber)).toEqual([1, 2, 3, 3])
  })
})

describe('Wave 1A — 3. Undo Button (#10) Fixes', () => {
  it('exports cloneWithSymbols from both util and undo-stack, flushes pending life logs before capture, and clears undo on priority pass / draw step / planar die', async () => {
    expect(cloneWithSymbols).toBe(cloneFromUndo)

    const dir = makeTempDir()
    const server = await createTableServer({
      port: 0,
      host: '127.0.0.1',
      testMode: true,
      persistState: false,
      loadSavedTableState: false,
      loadSavedDecksFromDisk: false,
      loadSavedPlayersFromDisk: false,
      tableStatePath: join(dir, 'table-state.json'),
      cardCatalog: stubCatalog,
    })
    activeServers.push(server)
    const port = await server.listen(0, '127.0.0.1')
    const url = `http://127.0.0.1:${port}`

    const ctx = server.tableManager.getDefaultTable()!
    ctx.seats[0].resumeToken = 'tok-1'
    ctx.seats[0].ownerSocketId = 'sock-1'
    ctx.seats[0].playerName = 'Alice'
    ctx.seats[0].mainDeck = [
      { id: 'draw-secret', name: 'Topdeck Miracle', type_line: 'Sorcery' },
    ]

    // Buffered life change must be flushed into gameLog BEFORE captureUndoSnapshot
    ctx.log.recordLifeChange(ctx.seats[0], -3)
    ctx.setTurnState({
      ...createRulesRuntimeState(),
      rulesEnabled: true,
      gameStarted: true,
      mulliganWindowOpen: false,
      turnNumber: 2,
      activeSeatId: 1,
      prioritySeatId: 1,
      step: 'upkeep',
      passedPrioritySeatIds: [],
      gameOver: false,
    })
    const snap = ctx.captureUndoSnapshot(ctx.seats[0], 'Upkeep action')
    expect(ctx.log.gameLog.some((e: any) => e.message.includes('lost 3 life'))).toBe(true)
    ctx.commitUndoSnapshot(snap)
    expect(ctx.getUndoState().available).toBe(true)

    // Passing priority from Upkeep -> Draw step draws a card and MUST clear undoStack (no card-peek exploit!)
    const passRes = ctx.applyPassPriorityForSeat(ctx.seats[0])
    expect(passRes.ok).toBe(true)
    expect(ctx.getTurnState().step).toBe('draw')
    expect(ctx.seats[0].handCards.some((c: any) => c.id === 'draw-secret')).toBe(true)
    expect(ctx.getUndoState().available).toBe(false)

    // Planar die roll clears undoStack so players cannot re-roll infinitely via Undo
    ctx.seats[0].ownerSocketId = null
    const client = await connectClient(url, { tableId: 'default' })
    expect((await client.emitAck('resume-seat', 'tok-1')).ok).toBe(true)
    ctx.setTurnState({
      ...ctx.getTurnState(),
      step: 'precombatMain',
      prioritySeatId: 1,
      passedPrioritySeatIds: [],
      planechaseEnabled: true,
      planarControllerSeatId: 1,
      planarDieRollsThisTurn: 0,
      activePlanes: stubCatalog.findPlanarCards().slice(0, 1),
      planarDeck: stubCatalog.findPlanarCards().slice(1),
    })
    ctx.commitUndoSnapshot(ctx.captureUndoSnapshot(ctx.seats[0], 'Tap land'))
    expect(ctx.getUndoState().available).toBe(true)

    const rollRes = await client.emitAck('roll-planar-die')
    expect(rollRes.ok).toBe(true)
    expect(ctx.getUndoState().available).toBe(false)
  })
})

describe('Wave 1A — 4. Player Statistics (#1) Fixes', () => {
  it('persists mid-game stats & damage history across save/load without double-counting, prevents double-recording on reload/import, and skips stats on manual archive', () => {
    const dir = makeTempDir()
    const statePath = join(dir, 'state.json')
    const playersPath = join(dir, 'players.json')
    const profiles = loadPlayerProfiles(playersPath)
    const alice = upsertPlayerProfile(playersPath, profiles, 'Alice')!
    const bob = upsertPlayerProfile(playersPath, profiles, 'Bob')!

    const seats = [createDefaultSeat(1), createDefaultSeat(2), createDefaultSeat(3), createDefaultSeat(4)]
    seats[0].resumeToken = 'tok-1'
    seats[0].playerId = alice.id
    seats[0].playerName = 'Alice'
    seats[1].resumeToken = 'tok-2'
    seats[1].playerId = bob.id
    seats[1].playerName = 'Bob'
    seats[2].resumeToken = 'tok-3'
    seats[2].isAi = true
    seats[2].playerName = 'Bot'

    const ts: Record<string, any> = {
      ...createRulesRuntimeState(),
      rulesEnabled: true,
      gameStarted: true,
      mulliganWindowOpen: false,
      turnNumber: 4,
      activeSeatId: 1,
      prioritySeatId: 1,
      step: 'precombatMain',
      gameOver: false,
      winnerSeatId: null,
    }
    recordDamageEvent(ts, {
      sourceName: 'Gollum, Obsessed Stalker',
      sourceControllerSeatId: 1,
      targetSeatId: 2,
      amount: 7,
      combatDamage: true,
    })
    incrementPlayerGameStat(ts, 1, 'spellsCast', 3)
    incrementPlayerGameStat(ts, 1, 'landsPlayed', 4)
    recordEliminationWave(ts, [3])

    saveTableState(statePath, seats, ts, [])

    const loaded = loadTableSnapshot(statePath, [createDefaultSeat(1), createDefaultSeat(2), createDefaultSeat(3), createDefaultSeat(4)])
    // Hydrated turnState must NOT leak persisted* string keys publicly
    expect('persistedPlayerGameStats' in loaded.turnState).toBe(false)
    expect('persistedGameDamageHistory' in loaded.turnState).toBe(false)
    const pubTs = serializeTurnStateForSocket(loaded.seats, loaded.turnState, null)
    expect('persistedPlayerGameStats' in pubTs).toBe(false)

    // Symbols and damage totals restored without double-counting!
    expect(getDamageDealtBySeatThisGame(loaded.turnState)).toEqual({ 1: 7 })
    expect(getCombatDamageDealtBySeatThisGame(loaded.turnState)).toEqual({ 1: 7 })
    expect(getDamageReceivedBySeatThisGame(loaded.turnState)).toEqual({ 2: 7 })
    expect(playerWasDealtCombatDamageThisGameByName(loaded.turnState, 2, 'Gollum, Obsessed Stalker')).toBe(true)
    const restoredStats = getPlayerGameStats(loaded.turnState)
    expect(restoredStats.eliminationOrder).toEqual([[3]])
    expect(restoredStats.bySeatId[1]).toMatchObject({
      damageDealt: 7,
      combatDamageDealt: 7,
      spellsCast: 3,
      landsPlayed: 4,
    })

    // Finish the game after reload and verify stats record ONCE
    const makeCtx = (loadFromDisk: boolean) => createTableContext({
      backendVersion: APP_VERSION,
      testMode: true,
      tableStatePath: statePath,
      savedDecksPath: join(dir, 'saved-decks.json'),
      playersPath,
      staticDir: dir,
      crPath: undefined,
      persistState: true,
      loadSavedTableState: loadFromDisk,
      persistSavedDecks: false,
      persistPlayers: true,
      defaultAutoPassEnabled: false,
      autoPassDelayMs: 25,
      cardCatalog: stubCatalog,
      cardImageStore: { resolveCardImagesInValue: (v: unknown) => v },
      savedDecks: [],
      playerProfiles: profiles,
      zoneViewers: { clear: () => {}, list: () => [], remove: () => {} },
    })

    const ctx1 = makeCtx(true)
    const endTs = ctx1.getTurnState()
    recordEliminationWave(endTs, [2])
    endTs.gameOver = true
    endTs.winnerSeatId = 1
    ctx1.setTurnState(endTs)
    ctx1.broadcastTable()
    ctx1.persistTableState()

    expect(profiles.find((p) => p.id === alice.id)!.stats).toMatchObject({
      gamesPlayed: 1,
      gamesWon: 1,
      totalDamageDealt: 7,
      spellsCast: 3,
    })

    // Reloading a persisted gameOver: true table from disk and broadcasting must NOT double-record!
    const ctxReloaded = makeCtx(true)
    ctxReloaded.broadcastTable()
    expect(profiles.find((p) => p.id === alice.id)!.stats.gamesPlayed).toBe(1)

    // Importing a gameOver: true boardstate must NOT double-record!
    const exported = buildBoardstateExport(ctxReloaded)
    importBoardstateIntoContext(ctxReloaded, exported)
    expect(profiles.find((p) => p.id === alice.id)!.stats.gamesPlayed).toBe(1)
  })

  it('does NOT record a completed game or Draw into players.json when manually archiving an unfinished table', async () => {
    const dir = makeTempDir()
    const playersPath = join(dir, 'players.json')
    const server = await createTableServer({
      port: 0,
      host: '127.0.0.1',
      testMode: true,
      persistState: true,
      persistPlayers: true,
      loadSavedTableState: false,
      loadSavedDecksFromDisk: false,
      loadSavedPlayersFromDisk: true,
      playersPath,
      tableStatePath: join(dir, 'table-state.json'),
      cardCatalog: stubCatalog,
    })
    activeServers.push(server)

    const created = server.tableManager.createTable({ id: 'manual-archive', name: 'Unfinished Pod', rulesEnabled: true })
    expect(created.ok).toBe(true)
    const ctx = server.tableManager.getTable('manual-archive')!
    const alice = upsertPlayerProfile(playersPath, ctx.playerProfiles, 'Alice')!
    ctx.seats[0].resumeToken = 'tok-1'
    ctx.seats[0].playerId = alice.id
    ctx.seats[0].playerName = 'Alice'
    ctx.setTurnState({ ...createRulesRuntimeState(), rulesEnabled: true, gameStarted: true, turnNumber: 2, activeSeatId: 1 })

    expect(server.tableManager.completeTable('manual-archive').ok).toBe(true)
    const reloadedProfiles = loadPlayerProfiles(playersPath)
    expect(reloadedProfiles.find((p) => p.id === alice.id)!.stats).toMatchObject({
      gamesPlayed: 0,
      gamesWon: 0,
      draws: 0,
    })
  })
})

describe('Wave 1A — 5. HTTP, Persistence, Startup Hydration & Sandbox Fixes', () => {
  it('returns 500 JSON on unexpected HTTP errors, guards null cardCatalog stmts, and includes CORS headers on /api/card-images/*', async () => {
    expect(BACKEND_VERSION).toBe(APP_VERSION)
    const dir = makeTempDir()
    const imagesDir = join(dir, 'images')
    mkdirSync(imagesDir, { recursive: true })
    const imageStore = createCardImageStore(imagesDir)

    const brokenCatalog = {
      getStatus: () => { throw new TypeError("Cannot read properties of null (reading 'cardCount')") },
      isImporting: () => true,
      findPlayableCardByName: () => { throw new TypeError('stmts is null') },
      findCardsByNameFragment: () => { throw new TypeError('stmts is null') },
    }

    const handler = createHttpRequestHandler(
      {
        tableManager: null,
        backendVersion: BACKEND_VERSION,
        testMode: true,
        savedDecksPath: join(dir, 'saved.json'),
        persistSavedDecks: false,
        staticDir: dir,
        crPath: join(dir, 'missing-cr.txt'),
        cardCatalog: brokenCatalog,
        cardImageStore: imageStore,
        withLocalImages: (v: unknown) => v,
        savedDecks: [],
        playerProfiles: [],
      },
      async (req: any) => {
        if (req.url?.startsWith('/api/test/boom')) {
          throw new Error('Unexpected route explosion')
        }
        return false
      },
    )

    function invokeHttp(url: string, headers: Record<string, string> = {}) {
      let status = 0
      let resHeaders: Record<string, any> = {}
      let body = ''
      const req: any = { method: 'GET', url, headers }
      const res: any = {
        req,
        headersSent: false,
        writableEnded: false,
        setHeader(k: string, v: string) { resHeaders[k] = v },
        writeHead(s: number, h: Record<string, any> = {}) {
          status = s
          resHeaders = { ...resHeaders, ...h }
          this.headersSent = true
          return this
        },
        end(chunk = '') {
          body += String(chunk)
          this.writableEnded = true
        },
      }
      return handler(req, res).then(() => ({ status, headers: resHeaders, body }))
    }

    // 1. Unexpected async error returns 500 JSON instead of crashing
    const boom = await invokeHttp('/api/test/boom')
    expect(boom.status).toBe(500)
    expect(JSON.parse(boom.body)).toMatchObject({ ok: false, error: 'Internal server error.' })

    // 2. Null stmts during Windows SQLite swap degrades gracefully
    const catStatus = await invokeHttp('/api/card-catalog/status')
    expect(catStatus.status).toBe(200)
    expect(JSON.parse(catStatus.body)).toMatchObject({ ready: false, cardCount: 0, importing: true })

    const cardNamed = await invokeHttp('/api/cards/named?exact=Forest')
    expect(cardNamed.status).toBe(200)
    expect(JSON.parse(cardNamed.body)).toEqual({ ready: false, card: null })

    // 3. /api/card-images/* includes CORS headers
    const imgRes = await invokeHttp(
      '/api/card-images/front/a/b/ab123456-1234-1234-1234-1234567890ab.webp',
      { origin: 'http://localhost:5173', host: 'localhost:3001' },
    )
    expect(imgRes.status).toBe(302)
    expect(imgRes.headers['Access-Control-Allow-Origin']).toBe('http://localhost:5173')
  })

  it('cleans up .tmp files on atomic write failure, hydrates partner/sideboard/phased lands, supports partner sandbox moves, preserves card.id on mill, and exports revealed conspiracy agendas', () => {
    const dir = makeTempDir()
    // Directory at target path causes renameSync(file, dir) to fail -> .tmp must be cleaned up!
    const occupiedDirTarget = join(dir, 'occupied-as-dir')
    mkdirSync(occupiedDirTarget, { recursive: true })
    expect(() => writeFileAtomicSync(occupiedDirTarget, 'hello')).toThrow()
    const leftoverTmp = readdirSync(dir).filter((f) => f.endsWith('.tmp'))
    expect(leftoverTmp).toEqual([])

    // Startup hydration for partnerCommanderCard, sideboardCards, and phasedOutPermanentGroups
    const statePath = join(dir, 'hydrate-state.json')
    const savedSeats = [createDefaultSeat(1), createDefaultSeat(2), createDefaultSeat(3), createDefaultSeat(4)]
    savedSeats[0].partnerCommanderCard = { id: 'p-land', name: 'Command Tower', type_line: 'Land' } as any
    savedSeats[0].sideboardCards = [{ id: 'sb-land', name: 'Command Tower', type_line: 'Land' }] as any
    savedSeats[0].phasedOutPermanentGroups = [
      {
        id: 'phased-g1',
        cards: [{ controllerSeatId: 1, battlefieldIndex: 0, card: { id: 'ph-land', name: 'Command Tower', type_line: 'Land' } }],
      },
    ] as any
    writeFileSync(statePath, JSON.stringify({ schemaVersion: 2, seats: savedSeats, turnState: null, gameLog: [] }))

    const ctx = createTableContext({
      backendVersion: APP_VERSION,
      testMode: true,
      tableStatePath: statePath,
      savedDecksPath: join(dir, 'saved.json'),
      playersPath: join(dir, 'players.json'),
      staticDir: dir,
      crPath: undefined,
      persistState: false,
      loadSavedTableState: true,
      persistSavedDecks: false,
      persistPlayers: false,
      defaultAutoPassEnabled: false,
      autoPassDelayMs: 25,
      cardCatalog: stubCatalog,
      cardImageStore: { resolveCardImagesInValue: (v: unknown) => v },
      savedDecks: [],
      playerProfiles: [],
      zoneViewers: { clear: () => {}, list: () => [], remove: () => {} },
    })
    expect(ctx.seats[0].partnerCommanderCard.produced_mana).toEqual(['W', 'U', 'B', 'R', 'G'])
    expect(ctx.seats[0].sideboardCards[0].produced_mana).toEqual(['W', 'U', 'B', 'R', 'G'])
    expect(ctx.seats[0].phasedOutPermanentGroups[0].cards[0].card.produced_mana).toEqual(['W', 'U', 'B', 'R', 'G'])

    // Partner commander sandbox moves + deckCount updates + millCardFromLibrary preserving card.id
    const s1 = createDefaultSeat(1)
    s1.commanderIds = ['cmd-1', 'partner-1']
    s1.commanderCard = { id: 'cmd-1', name: 'Thrasios' } as any
    s1.partnerCommanderCard = { id: 'partner-1', name: 'Tymna' } as any
    s1.mainDeck = [
      { id: 'lib-1', name: 'Forest', type_line: 'Land' },
      { id: 'lib-2', name: 'Island', type_line: 'Land' },
    ] as any
    s1.deckCount = 2
    const seats = [s1]

    expect(moveCardToBattlefield(seats, { id: 'partner-1', targetSeatId: 1, x: 40, y: 40 }).ok).toBe(true)
    expect(s1.partnerCommanderCard).toBeNull()
    expect(moveCardToCommandZone(seats, { id: 'partner-1', targetSeatId: 1, zone: 'companion' }).ok).toBe(true)
    expect(s1.partnerCommanderCard?.id).toBe('partner-1')
    expect(moveCardToLibrary(seats, { id: 'partner-1', targetSeatId: 1, position: 'top' }).ok).toBe(true)
    expect(s1.partnerCommanderCard).toBeNull()
    expect(s1.deckCount).toBe(3)

    // millCardFromLibrary preserves card.id ('partner-1') and decrements deckCount
    const milled = millCardFromLibrary(s1)
    expect(milled.ok).toBe(true)
    expect(s1.deckCount).toBe(2)
    expect(s1.graveyardCards.at(-1)?.id).toBe('partner-1')

    // Return partner to command zone, then move to graveyard
    expect(moveCardToCommandZone(seats, { id: 'partner-1', targetSeatId: 1, zone: 'partner' }).ok).toBe(true)
    expect(moveCardToGraveyard(seats, { id: 'partner-1', targetSeatId: 1 }).ok).toBe(true)
    expect(s1.partnerCommanderCard).toBeNull()

    // Library moveCardToBattlefield updates deckCount
    expect(moveCardToBattlefield(seats, { id: 'lib-1', targetSeatId: 1, x: 20, y: 20 }).ok).toBe(true)
    expect(s1.deckCount).toBe(1)

    // Conspiracy agenda export: revealed preserved, hidden stripped
    ctx.seats[0].battlefieldCards = [
      {
        id: 'consp-rev',
        name: 'Brago\'s Favor',
        type_line: 'Conspiracy',
        oracle_text: 'Hidden agenda',
        conspiracyAgenda: { type: 'hidden', chosenNames: ['Sol Ring'], revealed: true },
      },
      {
        id: 'consp-hid',
        name: 'Unexpected Potential',
        type_line: 'Conspiracy',
        oracle_text: 'Hidden agenda',
        conspiracyAgenda: { type: 'hidden', chosenNames: ['Mana Crypt'], revealed: false },
      },
    ]
    const exported = buildBoardstateExport(ctx)
    const expBf = exported.seats[0].battlefieldCards
    expect(expBf.find((c: any) => c.id === 'consp-rev')?.conspiracyAgenda).toEqual({
      type: 'hidden',
      chosenNames: ['Sol Ring'],
      revealed: true,
    })
    expect(expBf.find((c: any) => c.id === 'consp-hid')?.conspiracyAgenda).toBeUndefined()
  })
})
