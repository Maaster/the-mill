import { afterEach, describe, expect, it } from 'vitest'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { io as createClient, type Socket } from 'socket.io-client'
import { createTableServer } from '../server.mjs'
import { createGameLog } from '../server/app/game-log.mjs'
import { createTableContext } from '../server/app/table-context.mjs'
import { createDefaultSeat, resetSeat } from '../server/table/seat-session.mjs'
import {
  deleteBattlefieldCard,
  moveCardToGraveyard,
  moveCardToLibrary,
} from '../server/table/card-movement.mjs'
import { drawCard, resolveInspection } from '../server/table/library-actions.mjs'
import { loadTableState, loadTurnState, saveTableState } from '../server/table/table-store.mjs'
import { fetchMoxfieldDeck } from '../server/decks/external-deck-importers.mjs'
import { recordDamageEvent } from '../server/engine/damage-history.mjs'
import { resetRandomIntForTests, setRandomIntForTests } from '../server/engine/random.mjs'
import { advanceTurnWithCombat } from '../server/combat-rules.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'

const tempDirs: string[] = []
const activeServers: Array<Awaited<ReturnType<typeof createTableServer>>> = []
const activeSockets: Socket[] = []

function makeTempDir() {
  const dir = mkdtempSync(join(tmpdir(), 'remediation-d-'))
  tempDirs.push(dir)
  return dir
}

afterEach(async () => {
  resetRandomIntForTests()
  for (const socket of activeSockets.splice(0)) {
    socket.disconnect()
  }
  for (const server of activeServers.splice(0)) {
    await server.close()
  }
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true })
  }
})

type Ack = { ok: boolean; error?: string; [key: string]: unknown }

async function connectTestClient(url: string) {
  const socket = createClient(url, {
    transports: ['websocket'],
    reconnection: false,
    forceNew: true,
  })
  activeSockets.push(socket)
  const gameLogEntries: Array<{ message: string; kind: string; turnNumber: number }> = []
  socket.on('game-log-history', (entries: Array<{ message: string; kind: string; turnNumber: number }>) => {
    gameLogEntries.splice(0, gameLogEntries.length, ...entries)
  })
  socket.on('game-log-entry', (entry: { message: string; kind: string; turnNumber: number }) => {
    gameLogEntries.push(entry)
  })
  await new Promise<void>((resolve, reject) => {
    socket.once('connect', () => resolve())
    socket.once('connect_error', (err) => reject(err))
  })
  const emitAck = (event: string, ...args: unknown[]) =>
    new Promise<Ack>((resolve) => {
      socket.emit(event, ...args, (ack: Ack) => resolve(ack))
    })
  return { socket, gameLogEntries, emitAck }
}

describe('Remediation D — Server Gameplay, Persistence, Reset, Zone-Exit & Bounded Caches (#416)', () => {
  describe('1. roll-planar-die triggers, duplicate log removal & Planar Atlas reveal log', () => {
    it('queues battlefield/plane chaos triggers with all 4 args and logs planar-die-rolled only once', async () => {
      const dir = makeTempDir()
      const server = await createTableServer({
        port: 0,
        testMode: true,
        persistState: false,
        loadSavedTableState: false,
        loadSavedDecksFromDisk: false,
        loadSavedPlayersFromDisk: false,
        tableStatePath: join(dir, 'table-state.json'),
      })
      activeServers.push(server)
      const port = await server.listen(0, '127.0.0.1')
      const client = await connectTestClient(`http://127.0.0.1:${port}`)

      const claim = await client.emitAck('claim-seat', { seatId: 1, playerName: 'Planeswalker' })
      expect(claim.ok).toBe(true)

      server.seats[0].battlefieldCards = [{
        id: 'ft-1',
        name: 'Feywild Trickster',
        type_line: 'Creature — Gnome Warlock',
        oracle_text: 'Whenever you roll one or more dice, create a 1/1 blue Faerie Dragon creature token with flying.',
        ownerSeatId: 1,
        rotation: 0,
      }]

      server.setTurnState({
        ...createRulesRuntimeState(),
        turnNumber: 1,
        activeSeatId: 1,
        gameStarted: true,
        mulliganWindowOpen: false,
        rulesEnabled: true,
        step: 'precombatMain',
        prioritySeatId: 1,
        passedPrioritySeatIds: [],
        gameOver: false,
        winnerSeatId: null,
        planechaseEnabled: true,
        planechaseSharedDeck: true,
        planarControllerSeatId: 1,
        planarDieRollsThisTurn: 0,
        lastPlanarDieRoll: null,
        activePlanes: [{
          id: 'plane-krosa',
          name: 'Krosa',
          type_line: 'Plane — Dominaria',
          oracle_text: 'All creatures get +2/+2.\nWhenever chaos ensues, you may add {W}{U}{B}{R}{G}.',
        }],
        planarDeck: [{
          id: 'plane-gavony',
          name: 'Gavony',
          type_line: 'Plane — Innistrad',
          oracle_text: 'All creatures have vigilance.',
        }],
      })

      // Force Chaos symbol (index 1)
      setRandomIntForTests(() => 1)
      const roll = await client.emitAck('roll-planar-die')
      expect(roll.ok).toBe(true)
      expect(roll.face).toBe('chaos')

      // Battlefield dice-rolled trigger from Feywild Trickster must be queued on the stack (proving 4-arg queueTriggeredAbilities)
      const turnState = server.getTurnState()
      expect(turnState.stack.length).toBeGreaterThanOrEqual(1)
      expect(turnState.stack.some((item: { sourceCardId?: string }) => item.sourceCardId === 'ft-1')).toBe(true)

      // Exactly one "rolled the planar die" log entry (no duplicate)
      const rollLogs = client.gameLogEntries.filter((e) => e.message.includes('rolled the planar die'))
      expect(rollLogs).toHaveLength(1)
      expect(rollLogs[0].message).toContain('Chaos symbol')
    })

    it('logs Planar Atlas instead of hardcoded Fertile Thicket when resolving planarAtlas inspection', async () => {
      const dir = makeTempDir()
      const server = await createTableServer({
        port: 0,
        testMode: true,
        persistState: false,
        loadSavedTableState: false,
        loadSavedDecksFromDisk: false,
        loadSavedPlayersFromDisk: false,
        tableStatePath: join(dir, 'table-state.json'),
      })
      activeServers.push(server)
      const port = await server.listen(0, '127.0.0.1')
      const client = await connectTestClient(`http://127.0.0.1:${port}`)

      const claim = await client.emitAck('claim-seat', { seatId: 1, playerName: 'Explorer' })
      expect(claim.ok).toBe(true)

      const seat = server.seats[0]
      seat.mainDeck = [
        { id: 'c1', name: 'Lightning Bolt', type_line: 'Instant' },
        { id: 'c2', name: 'Sol Ring', type_line: 'Artifact' },
        { id: 'c3', name: 'Forest', type_line: 'Basic Land — Forest' },
        { id: 'c4', name: 'Mountain', type_line: 'Basic Land — Mountain' },
      ]
      seat.pendingInspection = 'planarAtlas'
      seat.pendingInspectionCount = 4

      const res = await client.emitAck('resolve-inspection', {
        placements: ['top', 'bottom', 'bottom', 'bottom'],
        choiceOrder: [0, 1, 2, 3],
      })
      expect(res.ok).toBe(true)

      const revealLog = client.gameLogEntries.find((e) => e.message.includes('revealed Mountain'))
      expect(revealLog).toBeDefined()
      expect(revealLog?.message).toContain('with Planar Atlas.')
      expect(revealLog?.message).not.toContain('Fertile Thicket')
    })
  })

  describe('2. table-store restart restoration, AI seat cleanup & debounced I/O', () => {
    it('persists and restores gameStarted, mulliganWindowOpen, lifeLostTotalThisTurn, per-player planarDeck/planarGraveyard, and isAi', () => {
      const dir = makeTempDir()
      const filePath = join(dir, 'table-state.json')
      const seats = [createDefaultSeat(1), createDefaultSeat(2)]
      seats[0].resumeToken = 'tok-1'
      seats[0].playerName = 'Alice'
      seats[0].planarDeck = [{ id: 'p1', name: 'Krosa', type_line: 'Plane — Dominaria' }]
      seats[0].planarGraveyard = [{ id: 'p2', name: 'Gavony', type_line: 'Plane — Innistrad' }]
      seats[1].resumeToken = 'tok-ai'
      seats[1].playerName = 'Bot'
      seats[1].isAi = true

      const turnState = {
        ...createRulesRuntimeState(),
        turnNumber: 4,
        activeSeatId: 1,
        gameStarted: true,
        mulliganWindowOpen: false,
        rulesEnabled: true,
        step: 'precombatMain',
        prioritySeatId: 1,
        passedPrioritySeatIds: [],
        lifeLostSeatIdsThisTurn: [2],
        lifeLostTotalThisTurn: 7,
        gameOver: false,
        winnerSeatId: null,
      }

      saveTableState(filePath, seats, turnState)
      const restoredSeats = loadTableState(filePath, [createDefaultSeat(1), createDefaultSeat(2)])
      const restoredTurn = loadTurnState(filePath, restoredSeats)

      expect(restoredSeats[0].planarDeck).toEqual([{ id: 'p1', name: 'Krosa', type_line: 'Plane — Dominaria' }])
      expect(restoredSeats[0].planarGraveyard).toEqual([{ id: 'p2', name: 'Gavony', type_line: 'Plane — Innistrad' }])
      expect(restoredSeats[1].isAi).toBe(true)
      expect(restoredTurn.gameStarted).toBe(true)
      expect(restoredTurn.mulliganWindowOpen).toBe(false)
      expect(restoredTurn.lifeLostTotalThisTurn).toBe(7)
    })

    it('migrates legacy table-state.json into tables/default/state.json and preserves persisted AI seats for reattachment', async () => {
      const dir = makeTempDir()
      const filePath = join(dir, 'table-state.json')
      const seats = [createDefaultSeat(1), createDefaultSeat(2), createDefaultSeat(3), createDefaultSeat(4)]
      seats[0].resumeToken = 'tok-human'
      seats[0].playerName = 'Alice'
      seats[1].resumeToken = 'tok-ai-persisted'
      seats[1].playerName = 'AI Opponent'
      seats[1].isAi = true

      saveTableState(filePath, seats, {
        ...createRulesRuntimeState(),
        turnNumber: 3,
        activeSeatId: 2, // AI seat was active before restart
        gameStarted: true,
        mulliganWindowOpen: false,
        rulesEnabled: true,
        step: 'precombatMain',
        prioritySeatId: 2,
        passedPrioritySeatIds: [],
        gameOver: false,
        winnerSeatId: null,
      })

      const server = await createTableServer({
        port: 0,
        testMode: true,
        persistState: false,
        loadSavedTableState: true,
        loadSavedDecksFromDisk: false,
        loadSavedPlayersFromDisk: false,
        tableStatePath: filePath,
      })
      activeServers.push(server)

      // Persisted AI seat is retained so loopback bot can reattach on listen/resume
      expect(server.seats[1].isAi).toBe(true)
      expect(server.seats[1].resumeToken).toBe('tok-ai-persisted')
      expect(server.seats[1].ownerSocketId).toBeNull()
      expect(existsSync(join(dir, 'tables', 'default', 'state.json'))).toBe(true)
    })

    it('coalesces/debounces broadcastTable writes and flushes synchronously on flushPendingSave() and close()', async () => {
      const dir = makeTempDir()
      const filePath = join(dir, 'table-state.json')
      const defaultStatePath = join(dir, 'tables', 'default', 'state.json')
      const server = await createTableServer({
        port: 0,
        testMode: true,
        persistState: true,
        loadSavedTableState: false,
        loadSavedDecksFromDisk: false,
        loadSavedPlayersFromDisk: false,
        tableStatePath: filePath,
        saveDebounceMs: 500,
      })
      activeServers.push(server)

      server.seats[0].lifeTotal = 35
      server.broadcastTable()
      server.seats[0].lifeTotal = 31
      server.broadcastTable()

      // Debounced: file should not be written synchronously yet
      expect(existsSync(defaultStatePath)).toBe(false)

      // Synchronous flush writes the latest coalesced state immediately
      expect(server.flushPendingSave()).toBe(true)
      expect(existsSync(defaultStatePath)).toBe(true)
      const saved1 = JSON.parse(readFileSync(defaultStatePath, 'utf8'))
      expect(saved1.seats[0].lifeTotal).toBe(31)

      // Another broadcast flushed automatically by server.close()
      server.seats[0].lifeTotal = 22
      server.broadcastTable()
      await server.close()
      activeServers.pop()
      const saved2 = JSON.parse(readFileSync(defaultStatePath, 'utf8'))
      expect(saved2.seats[0].lifeTotal).toBe(22)
    })

    it('preserves seat.isAi on server.close() without dangling disconnect overwrites and reattaches AI seats on restart', async () => {
      const dir = makeTempDir()
      const filePath = join(dir, 'table-state.json')
      const defaultStatePath = join(dir, 'tables', 'default', 'state.json')
      const missingAiDecksDir = join(dir, 'nonexistent-ai-decks')
      const stubCatalog = {
        findPlayableCardByName: () => null,
        findCardsByType: () => [],
        getCreatureTypes: () => [],
        getStatus: () => ({ ready: false }),
        isImporting: () => false,
        close: () => {},
      }

      const server1 = await createTableServer({
        port: 0,
        host: '127.0.0.1',
        testMode: true,
        persistState: true,
        loadSavedTableState: false,
        loadSavedDecksFromDisk: false,
        loadSavedPlayersFromDisk: false,
        tableStatePath: filePath,
        aiDecksDir: missingAiDecksDir,
        aiStepDelayMs: 50,
        saveDebounceMs: 50,
        cardCatalog: stubCatalog,
      })
      activeServers.push(server1)
      const port = await server1.listen(0, '127.0.0.1')
      const client = await connectTestClient(`http://127.0.0.1:${port}`)

      expect((await client.emitAck('claim-seat', { seatId: 1, playerName: 'Alice' })).ok).toBe(true)
      const addRes = await client.emitAck('add-ai-seat', { seatId: 2, deckSource: 'random' })
      expect(addRes.ok).toBe(true)
      expect(server1.seats[1].isAi).toBe(true)

      // Put the game mid-turn with the AI seat active
      server1.setTurnState({
        ...createRulesRuntimeState(),
        turnNumber: 2,
        activeSeatId: 2,
        gameStarted: true,
        mulliganWindowOpen: false,
        rulesEnabled: true,
        step: 'precombatMain',
        prioritySeatId: 2,
        passedPrioritySeatIds: [],
        gameOver: false,
        winnerSeatId: null,
      })
      server1.broadcastTable()

      // Shut down server1 immediately (while debounce timer is still pending and sockets are open)
      await server1.close()
      activeServers.pop()

      // Wait >100ms (> 50ms debounce) to ensure no dangling disconnect save overwrites state.json
      await new Promise((r) => setTimeout(r, 140))

      const persisted = JSON.parse(readFileSync(defaultStatePath, 'utf8'))
      expect(persisted.seats[1].isAi).toBe(true)
      expect(persisted.seats[1].resumeToken).toBeTruthy()

      // Reload into a fresh server and verify the persisted AI seat reattaches when listening
      const server2 = await createTableServer({
        port: 0,
        host: '127.0.0.1',
        testMode: true,
        persistState: false,
        loadSavedTableState: true,
        loadSavedDecksFromDisk: false,
        loadSavedPlayersFromDisk: false,
        tableStatePath: filePath,
        aiDecksDir: missingAiDecksDir,
        aiStepDelayMs: 50,
        cardCatalog: stubCatalog,
      })
      activeServers.push(server2)
      await server2.listen(0, '127.0.0.1')

      // Wait briefly for loopback AI bot to reattach
      const deadline = Date.now() + 3000
      while (!server2.seats[1].ownerSocketId && Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 25))
      }

      expect(server2.seats[1].isAi).toBe(true)
      expect(server2.seats[1].resumeToken).toBeTruthy()
      expect(server2.seats[1].ownerSocketId).toBeTruthy()
    })

    it('defaults legacy mid-game saves without gameStarted to gameStarted: true', () => {
      const dir = makeTempDir()
      const filePath = join(dir, 'table-state.json')
      const seats = [createDefaultSeat(1), createDefaultSeat(2)]
      seats[0].resumeToken = 'tok-legacy'
      seats[0].playerName = 'LegacyPlayer'

      saveTableState(filePath, seats, {
        turnNumber: 3,
        activeSeatId: 1,
        mulliganWindowOpen: false,
        rulesEnabled: true,
        step: 'precombatMain',
      })

      const restoredSeats = loadTableState(filePath, [createDefaultSeat(1), createDefaultSeat(2)])
      const restoredTurn = loadTurnState(filePath, restoredSeats)
      expect(restoredTurn.gameStarted).toBe(true)
    })
  })

  describe('3. resetSeat, zone-exit object cleanup & cloned card UUID ordering', () => {
    it('resetSeat clears all game-state fields including partner, phased-out, commanderIds, city blessing, speed, rad, planar, and top-card permissions', () => {
      const seat: Record<string, unknown> = {
        ...createDefaultSeat(2),
        ownerSocketId: 'sock-2',
        resumeToken: 'tok-2',
        playerName: 'Bob',
        isAi: true,
        partnerCommanderCard: { id: 'partner-1', name: 'Partner' },
        phasedOutPermanentGroups: [{ id: 'g1', cards: [{ controllerSeatId: 2, battlefieldIndex: 0, card: { id: 'c1', name: 'Bear' } }] }],
        commanderIds: ['cmd-1', 'partner-1'],
        commanderCastCounts: { 'cmd-1': 2 },
        pendingRulesChoice: { kind: 'mode' },
        hasCityBlessing: true,
        speed: 4,
        radCounters: 5,
        restrictedManaCounters: { 'instant-or-sorcery': { white: 0, blue: 2, black: 0, red: 0, green: 0, colorless: 0 } },
        planarDeck: [{ id: 'pl-1', name: 'Krosa' }],
        planarGraveyard: [{ id: 'pl-2', name: 'Gavony' }],
        planetariumLookAtTopCardTurnNumber: 3,
        planetariumTopCardPermission: { cardId: 'top-1', turnNumber: 3 },
        temporalAperturePermission: { cardId: 'top-2', turnNumber: 3 },
        aladdinsLampDrawReplacements: [{ amount: 3, turnNumber: 3 }],
        pendingAladdinsLampDraw: { remainingDrawCount: 1 },
      }

      resetSeat(seat)

      expect(seat.id).toBe(2)
      expect(seat.ownerSocketId).toBeNull()
      expect(seat.resumeToken).toBeNull()
      expect(seat.isAi).toBe(false)
      expect(seat.partnerCommanderCard).toBeNull()
      expect(seat.phasedOutPermanentGroups).toEqual([])
      expect(seat.commanderIds).toEqual([])
      expect(seat.commanderCastCounts).toEqual({})
      expect(seat.pendingRulesChoice).toBeNull()
      expect(seat.hasCityBlessing).toBe(false)
      expect(seat.speed).toBe(0)
      expect(seat.radCounters).toBe(0)
      expect(seat.restrictedManaCounters).toEqual({})
      expect(seat.planarDeck).toEqual([])
      expect(seat.planarGraveyard).toEqual([])
      expect(seat.planetariumLookAtTopCardTurnNumber).toBeUndefined()
      expect(seat.planetariumTopCardPermission).toBeUndefined()
      expect(seat.temporalAperturePermission).toBeUndefined()
      expect(seat.aladdinsLampDrawReplacements).toBeUndefined()
      expect(seat.pendingAladdinsLampDraw).toBeUndefined()
    })

    it('runs restoreSculptingSteelCopy and clearBattlefieldCountersAndMarks in moveCardToLibrary and moveCardToGraveyard', () => {
      const makeCopyCard = (id: string) => ({
        id,
        name: 'Sol Ring',
        type_line: 'Artifact',
        mana_cost: '{1}',
        cmc: 1,
        plusOneCounters: 3,
        damageMarked: 2,
        counters: { charge: 4 },
        isTransformed: true,
        sculptingSteelCopied: true,
        sculptingSteelOriginalCharacteristics: {
          name: 'Sculpting Steel',
          type_line: 'Artifact',
          mana_cost: '{3}',
          cmc: 3,
        },
      })

      const seat1 = createDefaultSeat(1)
      seat1.battlefieldCards = [makeCopyCard('copy-to-lib')]
      seat1.battlefieldCount = 1
      expect(moveCardToLibrary([seat1], { id: 'copy-to-lib', targetSeatId: 1, position: 'top' }).ok).toBe(true)
      expect(seat1.battlefieldCount).toBe(0)
      const inLib = seat1.mainDeck[0] as Record<string, unknown>
      expect(inLib.name).toBe('Sculpting Steel')
      expect(inLib.sculptingSteelCopied).toBeUndefined()
      expect(inLib.sculptingSteelOriginalCharacteristics).toBeUndefined()
      expect(inLib.plusOneCounters ?? 0).toBe(0)
      expect(inLib.damageMarked ?? 0).toBe(0)
      expect(inLib.counters).toBeUndefined()
      expect(inLib.isTransformed).toBeUndefined()

      const seat2 = createDefaultSeat(1)
      seat2.battlefieldCards = [makeCopyCard('copy-to-gy')]
      seat2.battlefieldCount = 1
      expect(moveCardToGraveyard([seat2], { id: 'copy-to-gy', targetSeatId: 1 }).ok).toBe(true)
      expect(seat2.battlefieldCount).toBe(0)
      const inGy = seat2.graveyardCards[0] as Record<string, unknown>
      expect(inGy.name).toBe('Sculpting Steel')
      expect(inGy.sculptingSteelCopied).toBeUndefined()
      expect(inGy.sculptingSteelOriginalCharacteristics).toBeUndefined()
      expect(inGy.plusOneCounters).toBe(0)
      expect(inGy.damageMarked).toBe(0)
      expect(inGy.counters).toBeUndefined()
      expect(inGy.isTransformed).toBeUndefined()
    })

    it('clears attachments and updates battlefieldCount in deleteBattlefieldCard', () => {
      const seat = createDefaultSeat(1)
      seat.battlefieldCards = [
        { id: 'creature-1', name: 'Grizzly Bears', type_line: 'Creature — Bear' },
        { id: 'equip-1', name: 'Swiftfoot Boots', type_line: 'Artifact — Equipment', attachedToCardId: 'creature-1' },
      ]
      seat.battlefieldCount = 2

      expect(deleteBattlefieldCard([seat], 'creature-1').ok).toBe(true)
      expect(seat.battlefieldCards).toHaveLength(1)
      expect(seat.battlefieldCount).toBe(1)
      expect((seat.battlefieldCards[0] as Record<string, unknown>).attachedToCardId).toBeUndefined()
    })

    it('preserves existing ids or assigns fallback UUIDs in drawCard, resolveInspection, and mill-card', async () => {
      const seat = createDefaultSeat(1)
      seat.mainDeck = [{ id: '', name: 'Forest', type_line: 'Basic Land — Forest' }]
      expect(drawCard(seat, 'top').ok).toBe(true)
      expect(seat.handCards[0].id).toBeTruthy()

      seat.mainDeck = [{ id: '', name: 'Island', type_line: 'Basic Land — Island' }]
      seat.pendingInspection = 'surveil'
      seat.pendingInspectionCount = 1
      expect(resolveInspection(seat, ['graveyard'], [0]).ok).toBe(true)
      expect(seat.graveyardCards[0].id).toBeTruthy()

      // Manual sandbox mill-card preserves existing card.id and assigns fallback UUID when missing
      const dir = makeTempDir()
      const server = await createTableServer({
        port: 0,
        testMode: true,
        persistState: false,
        loadSavedTableState: false,
        loadSavedDecksFromDisk: false,
        loadSavedPlayersFromDisk: false,
        tableStatePath: join(dir, 'table-state.json'),
      })
      activeServers.push(server)
      const port = await server.listen(0, '127.0.0.1')
      const client = await connectTestClient(`http://127.0.0.1:${port}`)
      expect((await client.emitAck('claim-seat', { seatId: 1, playerName: 'Miller' })).ok).toBe(true)
      server.seats[0].mainDeck = [
        { id: '', name: 'Plains', type_line: 'Basic Land — Plains' },
        { id: 'mill-orig-id', name: 'Swamp', type_line: 'Basic Land — Swamp' },
      ]
      expect((await client.emitAck('mill-card')).ok).toBe(true)
      expect(server.seats[0].graveyardCards[0].id).toBe('mill-orig-id')
      expect(server.seats[0].deckCount).toBe(1)

      expect((await client.emitAck('mill-card')).ok).toBe(true)
      expect(server.seats[0].graveyardCards[1].id).toBeTruthy()
      expect(server.seats[0].deckCount).toBe(0)
    })
  })

  describe('4. Stats damageDealtBySeatId, game-log ordering, auto-pass logging & bounded Moxfield queue', () => {
    it('passes damageDealtBySeatId to recordGameResultForPlayers across turns so totalDamageDealt is recorded', () => {
      const dir = makeTempDir()
      const playerProfiles = [
        { id: 'p1', name: 'Alice', stats: { gamesPlayed: 0, gamesWon: 0, totalDamageDealt: 0 } },
        { id: 'p2', name: 'Bob', stats: { gamesPlayed: 0, gamesWon: 0, totalDamageDealt: 0 } },
      ]
      const ctx = createTableContext({
        backendVersion: '0.0.0-test',
        testMode: true,
        tableStatePath: join(dir, 'table-state.json'),
        savedDecksPath: join(dir, 'saved-decks.json'),
        playersPath: join(dir, 'players.json'),
        staticDir: dir,
        crPath: undefined,
        persistState: false,
        loadSavedTableState: false,
        persistSavedDecks: false,
        persistPlayers: false,
        defaultAutoPassEnabled: false,
        autoPassDelayMs: 10,
        cardCatalog: { findPlayableCardByName: () => null, getCreatureTypes: () => [] },
        cardImageStore: { resolveCardImagesInValue: (v: unknown) => v },
        savedDecks: [],
        playerProfiles,
        zoneViewers: { clear: () => {}, list: () => [] },
      })

      ctx.seats[0].resumeToken = 'tok-1'
      ctx.seats[0].playerId = 'p1'
      ctx.seats[0].playerName = 'Alice'
      ctx.seats[1].resumeToken = 'tok-2'
      ctx.seats[1].playerId = 'p2'
      ctx.seats[1].playerName = 'Bob'

      let ts = {
        ...createRulesRuntimeState(),
        turnNumber: 1,
        activeSeatId: 1,
        gameStarted: true,
        rulesEnabled: true,
        step: 'combatDamage',
        prioritySeatId: 1,
        passedPrioritySeatIds: [],
        gameOver: false,
        winnerSeatId: null,
      }
      recordDamageEvent(ts, { sourceControllerSeatId: 1, targetSeatId: 2, amount: 6, combatDamage: true })
      // Advance turn — damage dealt this game must survive across turns
      ts = advanceTurnWithCombat(ctx.seats, ts)
      recordDamageEvent(ts, { sourceControllerSeatId: 1, targetSeatId: 2, amount: 4, combatDamage: false })
      recordDamageEvent(ts, { sourceControllerSeatId: 2, targetSeatId: 1, amount: 3, combatDamage: true })

      ts.gameOver = true
      ts.winnerSeatId = 1
      ctx.setTurnState(ts)
      ctx.broadcastTable()

      expect(playerProfiles[0].stats).toMatchObject({
        gamesPlayed: 1,
        gamesWon: 1,
        placements: { '1': 1 },
        totalDamageDealt: 10,
        totalDamageReceived: 3,
      })
      expect(playerProfiles[1].stats).toMatchObject({
        gamesPlayed: 1,
        gamesWon: 0,
        placements: { '2': 1 },
        totalDamageDealt: 3,
        totalDamageReceived: 10,
      })
    })

    it('flushes pending life-change timers before logging game-loss and game-over in game-log.mjs', () => {
      const seats = [
        { ...createDefaultSeat(1), playerName: 'Alice' },
        { ...createDefaultSeat(2), playerName: 'Bob' },
      ]
      const turnState = { turnNumber: 5, gameOver: true, winnerSeatId: 1 }
      const log = createGameLog({
        getIo: () => null,
        getSeats: () => seats,
        getTurnState: () => turnState,
      })

      log.logRulesResolutionEvents(
        {
          lifeChanges: [{ seatId: 2, delta: -10 }],
          eliminatedSeatIds: [2],
          gameOver: true,
          winnerSeatId: 1,
        },
        { actingSeat: seats[0], logGameOver: true },
      )

      const messages = log.gameLog.map((entry: { message: string }) => entry.message)
      const lifeIndex = messages.findIndex((m: string) => m.includes('Bob lost 10 life.'))
      const lossIndex = messages.findIndex((m: string) => m.includes('Bob lost the game.'))
      const winIndex = messages.findIndex((m: string) => m.includes('Alice won the game.'))

      expect(lifeIndex).toBeGreaterThanOrEqual(0)
      expect(lossIndex).toBeGreaterThan(lifeIndex)
      expect(winIndex).toBeGreaterThan(lossIndex)
      log.clearPendingTimers()
    })

    it('logs resolution events on viaCombatDamage auto-pass in table-context.mjs', async () => {
      const dir = makeTempDir()
      const server = await createTableServer({
        port: 0,
        testMode: true,
        persistState: false,
        loadSavedTableState: false,
        loadSavedDecksFromDisk: false,
        loadSavedPlayersFromDisk: false,
        tableStatePath: join(dir, 'table-state.json'),
        autoPassDelayMs: 10,
      })
      activeServers.push(server)
      const port = await server.listen(0, '127.0.0.1')
      const client1 = await connectTestClient(`http://127.0.0.1:${port}`)
      const client2 = await connectTestClient(`http://127.0.0.1:${port}`)

      expect((await client1.emitAck('claim-seat', { seatId: 1, playerName: 'Alice' })).ok).toBe(true)
      expect((await client2.emitAck('claim-seat', { seatId: 2, playerName: 'Bob' })).ok).toBe(true)

      server.seats[0].autoPassEnabled = true
      server.seats[1].lifeTotal = 0

      server.setTurnState({
        ...createRulesRuntimeState(),
        turnNumber: 2,
        activeSeatId: 1,
        gameStarted: true,
        mulliganWindowOpen: false,
        rulesEnabled: true,
        step: 'combatDamage',
        attackers: [],
        blockers: [],
        damageResolved: false,
        prioritySeatId: 1,
        passedPrioritySeatIds: [],
        gameOver: false,
        winnerSeatId: null,
      })

      server.broadcastTable()

      // Wait for viaCombatDamage auto-pass to resolve and deliver SBA game-loss/game-over logs to client1
      const deadline = Date.now() + 2000
      while (
        Date.now() < deadline &&
        (server.getTurnState().gameOver !== true ||
          !client1.gameLogEntries.some((e) => e.message.includes('Alice won the game.')))
      ) {
        await new Promise((r) => setTimeout(r, 20))
      }

      expect(server.getTurnState().gameOver).toBe(true)
      const messages = client1.gameLogEntries.map((e) => e.message)
      const lossIndex = messages.findIndex((m) => m.includes('Bob lost the game.'))
      const winIndex = messages.findIndex((m) => m.includes('Alice won the game.'))
      expect(lossIndex).toBeGreaterThanOrEqual(0)
      expect(winIndex).toBeGreaterThan(lossIndex)
    })

    it('bounds moxfieldRequestQueue and rejects cleanly when overloaded', async () => {
      let releaseFirst!: () => void
      const firstGate = new Promise<void>((resolve) => {
        releaseFirst = resolve
      })
      const mockFetch = async () => {
        await firstGate
        return { ok: true, status: 200, json: async () => ({}) }
      }

      const p1 = fetchMoxfieldDeck('deck-1', { fetchImpl: mockFetch, userAgent: 'TestAgent/1.0', maxQueueSize: 2, delayMs: 0 })
      const p2 = fetchMoxfieldDeck('deck-2', { fetchImpl: mockFetch, userAgent: 'TestAgent/1.0', maxQueueSize: 2, delayMs: 0 })
      await expect(
        fetchMoxfieldDeck('deck-3', { fetchImpl: mockFetch, userAgent: 'TestAgent/1.0', maxQueueSize: 2, delayMs: 0 }),
      ).rejects.toThrow(/Too many Moxfield deck imports/)

      releaseFirst()
      await Promise.all([p1, p2])

      // Queue drained: subsequent request succeeds again
      const p4 = await fetchMoxfieldDeck('deck-4', { fetchImpl: mockFetch, userAgent: 'TestAgent/1.0', maxQueueSize: 2, delayMs: 0 })
      expect(p4.ok).toBe(true)
    })
  })
})
