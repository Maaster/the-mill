import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { io as createClient, type Socket } from 'socket.io-client'
import { createTableServer } from '../server.mjs'
import { enableCombatRules } from '../server/combat-rules.mjs'
import { loadCommanderCardMap } from './support/game-fixtures.ts'

type Ack = { ok: boolean; error?: string; [key: string]: unknown }

interface TrackedClient {
  socket: Socket
  getSeats: () => Array<Record<string, unknown>>
  getTurnState: () => Record<string, unknown> | null
  getZoneViewers: () => Array<{ viewerSeatId: number; targetSeatId: number; zone: string }>
  getGameLogs: () => Array<{ message: string; kind?: string }>
  emitAck: (event: string, ...args: unknown[]) => Promise<Ack>
  disconnect: () => void
}

async function connectClient(url: string): Promise<TrackedClient> {
  const socket = createClient(url, {
    transports: ['websocket'],
    reconnection: false,
    forceNew: true,
  })
  let latestSeats: Array<Record<string, unknown>> = []
  let latestTurn: Record<string, unknown> | null = null
  let latestZoneViewers: Array<{ viewerSeatId: number; targetSeatId: number; zone: string }> = []
  const gameLogs: Array<{ message: string; kind?: string }> = []

  const waiters = new Set<() => void>()
  const notify = () => {
    for (const check of [...waiters]) check()
  }
  socket.on('table-state', (seats: Array<Record<string, unknown>>) => {
    latestSeats = seats
    notify()
  })
  socket.on('turn-state', (turn: Record<string, unknown>) => {
    latestTurn = turn
    notify()
  })
  socket.on('zone-viewers', (viewers: Array<{ viewerSeatId: number; targetSeatId: number; zone: string }>) => {
    latestZoneViewers = viewers
  })
  socket.on('game-log-entry', (entry: { message: string; kind?: string }) => {
    gameLogs.push(entry)
  })
  await new Promise<void>((resolve, reject) => {
    socket.once('connect', () => resolve())
    socket.once('connect_error', (err) => reject(err))
  })
  await new Promise<void>((resolve) => {
    if (latestSeats.length > 0 && latestTurn !== null) return resolve()
    const check = () => {
      if (latestSeats.length > 0 && latestTurn !== null) {
        waiters.delete(check)
        resolve()
      }
    }
    waiters.add(check)
  })
  return {
    socket,
    getSeats: () => latestSeats,
    getTurnState: () => latestTurn,
    getZoneViewers: () => latestZoneViewers,
    getGameLogs: () => gameLogs,
    emitAck: (event: string, ...args: unknown[]) => new Promise<Ack>((resolve) => {
      socket.emit(event, ...args, (response: Ack) => resolve(response))
    }),
    disconnect: () => {
      socket.disconnect()
    },
  }
}

describe('Remediation B (#414 Item 4): Rules-mode integrity, socket authorization & disguiseCast redaction', () => {
  let server: Awaited<ReturnType<typeof createTableServer>>
  let serverUrl: string
  let catalogMap: Map<string, Record<string, unknown>>
  const openClients: TrackedClient[] = []

  const openTrackedClient = async () => {
    const client = await connectClient(serverUrl)
    openClients.push(client)
    return client
  }

  const cardByName = (name: string, id: string, ownerSeatId: number) => {
    const base = catalogMap.get(name)
    if (!base) throw new Error(`Missing test card fixture: ${name}`)
    return {
      ...structuredClone(base),
      id,
      ownerSeatId,
      rotation: 0,
      x: 50,
      y: 50,
    }
  }

  beforeAll(async () => {
    catalogMap = await loadCommanderCardMap([
      'Grizzly Bears',
      'Lightning Bolt',
      'Plains',
      'Forest',
      'Fugitive Codebreaker',
    ])
    const byLowerName = new Map(
      [...catalogMap.entries()].map(([name, card]) => [name.toLocaleLowerCase('en'), card]),
    )
    const stubCatalog = {
      findPlayableCardByName: (name: string) => {
        const hit = byLowerName.get(String(name ?? '').trim().toLocaleLowerCase('en'))
        return hit ? structuredClone(hit) : undefined
      },
      getCreatureTypes: () => [],
      getStatus: () => ({ ready: true }),
      isImporting: () => false,
    }
    server = await createTableServer({
      port: 0,
      host: '127.0.0.1',
      persistState: false,
      loadSavedTableState: false,
      loadSavedDecksFromDisk: false,
      cardCatalog: stubCatalog,
    })
    const port = await server.listen(0, '127.0.0.1')
    serverUrl = `http://127.0.0.1:${port}`
  })

  afterEach(async () => {
    let resetDone = false
    for (const client of openClients) {
      if (client.socket.connected) {
        const res = await client.emitAck('reset-board')
        if (res?.ok) {
          resetDone = true
          break
        }
      }
    }
    while (openClients.length > 0) openClients.pop()?.disconnect()
    if (!resetDone) {
      for (const seat of server.seats) seat.resumeToken = null
      const resetter = await connectClient(serverUrl)
      await resetter.emitAck('reset-board')
      resetter.disconnect()
    }
  })

  afterAll(async () => {
    await server?.close()
  })

  it('rejects manual life/counter/mana/commander-damage/P-T toggle mutations while rulesEnabled is true', async () => {
    const c1 = await openTrackedClient()
    const c2 = await openTrackedClient()
    expect((await c1.emitAck('claim-seat', 1)).ok).toBe(true)
    expect((await c2.emitAck('claim-seat', 2)).ok).toBe(true)

    const bears = cardByName('Grizzly Bears', 'bears-rules-1', 1)
    server.seats[0].battlefieldCards = [bears]
    server.broadcastTable()

    // In sandbox mode (rulesEnabled === false), these manual mutations succeed.
    expect((await c1.emitAck('adjust-life', -1)).ok).toBe(true)
    expect((await c1.emitAck('adjust-command-counter', { zone: 'commander', delta: 2 })).ok).toBe(true)
    expect((await c1.emitAck('adjust-mana-counter', { color: 'green', delta: 1 })).ok).toBe(true)
    expect((await c1.emitAck('adjust-commander-damage', { sourceSeatId: 2, source: 'commander', delta: 1 })).ok).toBe(true)
    expect((await c1.emitAck('toggle-card-power-toughness', bears.id)).ok).toBe(true)

    // Enable rules mode: all 5 must be rejected!
    expect((await c1.emitAck('toggle-combat-rules', true)).ok).toBe(true)
    expect((await c1.emitAck('adjust-life', -1)).ok).toBe(false)
    expect((await c1.emitAck('adjust-command-counter', { zone: 'commander', delta: 2 })).ok).toBe(false)
    expect((await c1.emitAck('adjust-mana-counter', { color: 'green', delta: 1 })).ok).toBe(false)
    expect((await c1.emitAck('adjust-commander-damage', { sourceSeatId: 2, source: 'commander', delta: 1 })).ok).toBe(false)
    expect((await c1.emitAck('toggle-card-power-toughness', bears.id)).ok).toBe(false)
  })

  it('enforces sandbox ownership checks on move-card-to-battlefield and permanent mutators', async () => {
    const c1 = await openTrackedClient()
    const c2 = await openTrackedClient()
    expect((await c1.emitAck('claim-seat', 1)).ok).toBe(true)
    expect((await c2.emitAck('claim-seat', 2)).ok).toBe(true)

    const bears = cardByName('Grizzly Bears', 'bears-sb-1', 1)
    const bolt = cardByName('Lightning Bolt', 'bolt-sb-1', 1)
    const plains = cardByName('Plains', 'plains-sb-1', 1)
    server.seats[0].battlefieldCards = [bears]
    server.seats[0].handCards = [bolt]
    server.seats[0].handCount = 1
    server.seats[0].mainDeck = [plains]
    server.broadcastTable()

    // Seat 2 cannot move Seat 1's hand, library, or battlefield cards.
    expect((await c2.emitAck('move-card-to-battlefield', { id: bolt.id, targetSeatId: 2, x: 50, y: 50 })).ok).toBe(false)
    expect((await c2.emitAck('move-card-to-battlefield', { id: plains.id, targetSeatId: 2, x: 50, y: 50 })).ok).toBe(false)
    expect((await c2.emitAck('move-card-to-battlefield', { id: bears.id, targetSeatId: 2, x: 50, y: 50 })).ok).toBe(false)

    // Seat 2 cannot mutate Seat 1's battlefield permanent.
    expect((await c2.emitAck('flip-card', bears.id)).ok).toBe(false)
    expect((await c2.emitAck('transform-card', bears.id)).ok).toBe(false)
    expect((await c2.emitAck('rotate-card', bears.id, 1)).ok).toBe(false)
    expect((await c2.emitAck('delete-card', bears.id)).ok).toBe(false)
    expect((await c2.emitAck('make-token-copy', bears.id)).ok).toBe(false)
    expect((await c2.emitAck('denote-token', bears.id)).ok).toBe(false)
    expect((await c2.emitAck('toggle-card-counters', bears.id)).ok).toBe(false)
    expect((await c2.emitAck('toggle-card-number-counter', bears.id)).ok).toBe(false)
    expect((await c2.emitAck('toggle-card-power-toughness', bears.id)).ok).toBe(false)
    expect((await c2.emitAck('adjust-card-power-toughness', { cardId: bears.id, stat: 'power', delta: 1 })).ok).toBe(false)
    expect((await c2.emitAck('adjust-plus-one-counters', { cardId: bears.id, delta: 1 })).ok).toBe(false)
    expect((await c2.emitAck('adjust-card-number-counter', { cardId: bears.id, delta: 1 })).ok).toBe(false)
    expect((await c2.emitAck('create-token', {
      targetSeatId: 1,
      token: {
        id: 'tok-1',
        name: 'Soldier',
        type_line: 'Token Creature — Soldier',
        scryfall_uri: 'https://scryfall.com/card/t/1',
        colors: ['W'],
      },
      x: 50,
      y: 50,
    })).ok).toBe(false)

    // Seat 1 CAN still move and mutate its own cards in sandbox mode.
    expect((await c1.emitAck('rotate-card', bears.id, 1)).ok).toBe(true)
    expect((await c1.emitAck('toggle-card-counters', bears.id)).ok).toBe(true)
    expect((await c1.emitAck('adjust-plus-one-counters', { cardId: bears.id, delta: 1 })).ok).toBe(true)
    expect((await c1.emitAck('move-card-to-battlefield', { id: bolt.id, targetSeatId: 1, x: 40, y: 40 })).ok).toBe(true)
  })

  it('records zone-viewers indicator and game-log entry automatically on search-library', async () => {
    const c1 = await openTrackedClient()
    const c2 = await openTrackedClient()
    expect((await c1.emitAck('claim-seat', 1)).ok).toBe(true)
    expect((await c2.emitAck('claim-seat', 2)).ok).toBe(true)

    server.seats[0].mainDeck = [cardByName('Forest', 'lib-forest-1', 1)]
    server.broadcastTable()

    const res = await c1.emitAck('search-library', { targetSeatId: 1, zone: 'library' })
    expect(res.ok).toBe(true)

    await new Promise((r) => setTimeout(r, 40))
    expect(c2.getZoneViewers()).toContainEqual({ viewerSeatId: 1, targetSeatId: 1, zone: 'library' })
    expect(c2.getGameLogs().some((entry) => /searched their library/i.test(entry.message))).toBe(true)
  })

  it('prevents disabling rulesEnabled mid-game and never resets landPlaysThisTurn on toggle', async () => {
    const c1 = await openTrackedClient()
    const c2 = await openTrackedClient()
    expect((await c1.emitAck('claim-seat', 1)).ok).toBe(true)
    expect((await c2.emitAck('claim-seat', 2)).ok).toBe(true)

    expect((await c1.emitAck('toggle-combat-rules', true)).ok).toBe(true)
    server.setTurnState({
      ...server.getTurnState(),
      gameStarted: true,
      turnNumber: 1,
      activeSeatId: 1,
      prioritySeatId: 1,
      step: 'precombatMain',
      landPlaysThisTurn: 1,
      landPlayUsedThisTurn: true,
      landPlayedSeatIdsThisTurn: [1],
    })

    // Cannot disable rules while game is ongoing.
    const disableMidGame = await c1.emitAck('toggle-combat-rules', false)
    expect(disableMidGame.ok).toBe(false)
    expect(disableMidGame.error).toMatch(/game is in progress/i)
    expect(server.getTurnState().rulesEnabled).toBe(true)

    // Direct enableCombatRules toggle must NEVER reset landPlaysThisTurn.
    const disabled = enableCombatRules(server.getTurnState(), false, server.seats)
    expect(disabled.ok).toBe(true)
    expect(disabled.turnState.landPlaysThisTurn).toBe(1)
    expect(disabled.turnState.landPlayedSeatIdsThisTurn).toEqual([1])

    const reEnabled = enableCombatRules(disabled.turnState, true, server.seats)
    expect(reEnabled.ok).toBe(true)
    expect(reEnabled.turnState.landPlaysThisTurn).toBe(1)
    expect(reEnabled.turnState.landPlayUsedThisTurn).toBe(true)
    expect(reEnabled.turnState.landPlayedSeatIdsThisTurn).toEqual([1])
  })

  it('rejects eliminated seats across rules gameplay handlers', async () => {
    const c1 = await openTrackedClient()
    const c2 = await openTrackedClient()
    expect((await c1.emitAck('claim-seat', 1)).ok).toBe(true)
    expect((await c2.emitAck('claim-seat', 2)).ok).toBe(true)
    expect((await c1.emitAck('toggle-combat-rules', true)).ok).toBe(true)

    server.seats[0].isEliminated = true
    server.setTurnState({
      ...server.getTurnState(),
      gameStarted: true,
      turnNumber: 1,
      activeSeatId: 2,
      prioritySeatId: 2,
      step: 'precombatMain',
    })
    server.broadcastTable()

    const checks = await Promise.all([
      c1.emitAck('tap-land-for-mana', { cardId: 'x' }),
      c1.emitAck('play-land', { cardId: 'x' }),
      c1.emitAck('cast-rule-spell', { cardId: 'x' }),
      c1.emitAck('pass-priority'),
      c1.emitAck('declare-attacker', { cardId: 'x', defenderSeatId: 2 }),
      c1.emitAck('declare-blocker', { cardId: 'x', attackerId: 'y' }),
      c1.emitAck('advance-combat-step', {}),
      c1.emitAck('roll-planar-die'),
      c1.emitAck('mulligan'),
    ])
    for (const res of checks) {
      expect(res.ok).toBe(false)
      expect(res.error).toMatch(/eliminated/i)
    }
  })

  it('redacts disguiseCast spells in stackResolution response and game log', async () => {
    const c1 = await openTrackedClient()
    const c2 = await openTrackedClient()
    expect((await c1.emitAck('claim-seat', 1)).ok).toBe(true)
    expect((await c2.emitAck('claim-seat', 2)).ok).toBe(true)
    expect((await c1.emitAck('toggle-combat-rules', true)).ok).toBe(true)

    const disguisedCard = cardByName('Fugitive Codebreaker', 'disguise-1', 1)
    server.seats[0].handCards = [disguisedCard]
    server.seats[0].handCount = 1
    server.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 3 }
    server.setTurnState({
      ...server.getTurnState(),
      gameStarted: true,
      mulliganWindowOpen: false,
      turnNumber: 1,
      activeSeatId: 1,
      prioritySeatId: 1,
      step: 'precombatMain',
    })
    server.broadcastTable()

    const castRes = await c1.emitAck('cast-rule-spell', { cardId: disguisedCard.id, disguise: true })
    expect(castRes).toMatchObject({ ok: true })

    expect((await c1.emitAck('pass-priority')).ok).toBe(true)
    const passRes = await c2.emitAck('pass-priority')
    expect(passRes).toMatchObject({ ok: true })
    const stackResolution = passRes.stackResolution as { label?: string } | undefined
    expect(stackResolution?.label).toBe('Face-down creature spell')

    await new Promise((r) => setTimeout(r, 40))
    const logMessages = c2.getGameLogs().map((e) => e.message)
    expect(logMessages.some((m) => m.includes('A face-down creature spell resolved.'))).toBe(true)
    expect(logMessages.some((m) => m.includes('Fugitive Codebreaker'))).toBe(false)
  })

  it('guards remove-ai-seat mid-game, catalog/image/public-judge-clear for spectators, and reset-board during momentary disconnects', async () => {
    const c1 = await openTrackedClient()
    const spectator = await openTrackedClient()
    const claim1 = await c1.emitAck('claim-seat', 1)
    expect(claim1.ok).toBe(true)

    // Unseated spectator cannot invoke catalog import, image sync, sync cancel, or public judge clear.
    expect((await spectator.emitAck('import-card-catalog', {})).ok).toBe(false)
    expect((await spectator.emitAck('sync-card-images', {})).ok).toBe(false)
    expect((await spectator.emitAck('cancel-card-images-sync')).ok).toBe(false)
    expect((await spectator.emitAck('clear-judge-chat', { scope: 'public' })).ok).toBe(false)

    // Seated player CAN clear public judge chat.
    expect((await c1.emitAck('clear-judge-chat', { scope: 'public' })).ok).toBe(true)

    // remove-ai-seat is rejected mid-game while isGameOngoing() is true.
    server.setTurnState({
      ...server.getTurnState(),
      rulesEnabled: true,
      gameStarted: true,
      turnNumber: 1,
      activeSeatId: 1,
      prioritySeatId: 1,
      step: 'precombatMain',
    })
    const removeMidGame = await c1.emitAck('remove-ai-seat', { seatId: 2 })
    expect(removeMidGame.ok).toBe(false)
    expect(removeMidGame.error).toMatch(/game is in progress/i)

    // Momentary disconnect: Seat 1 disconnects (ownerSocketId becomes null, resumeToken remains active).
    c1.disconnect()
    await new Promise((r) => setTimeout(r, 40))
    expect(server.seats[0].ownerSocketId).toBeNull()
    expect(server.seats[0].resumeToken).toBeTruthy()

    // Unseated spectator MUST NOT be able to reset-board while Seat 1 holds an active resumeToken.
    const blockedReset = await spectator.emitAck('reset-board')
    expect(blockedReset.ok).toBe(false)
    expect(blockedReset.error).toMatch(/only a seated player/i)

    // Seat 1 reconnects via resumeToken and CAN reset-board.
    const c1Back = await openTrackedClient()
    expect((await c1Back.emitAck('resume-seat', claim1.resumeToken)).ok).toBe(true)
    expect((await c1Back.emitAck('reset-board')).ok).toBe(true)

    // Now no human seat holds an active resumeToken: unseated spectator CAN reset-board.
    expect((await spectator.emitAck('reset-board')).ok).toBe(true)
  })

  it('allows importing decks, claiming seats, and toggling rules before start-game when rulesEnabled is true', async () => {
    const c1 = await openTrackedClient()
    const c2 = await openTrackedClient()
    expect((await c1.emitAck('claim-seat', 1)).ok).toBe(true)
    expect((await c1.emitAck('toggle-combat-rules', true)).ok).toBe(true)

    const ts = server.getTurnState()
    expect(ts.rulesEnabled).toBe(true)
    expect(ts.gameStarted).toBe(false)
    expect(ts.turnNumber).toBe(1)

    // Seat 1 can still import a deck even with rulesEnabled: true and turnNumber: 1 before start-game.
    const forest = cardByName('Forest', 'forest-pregame-1', 1) as Record<string, unknown>
    const importRes = await c1.emitAck('import-deck', {
      deckName: 'Pre-game Rules Deck',
      mainDeck: [{
        name: forest.name,
        type_line: forest.type_line,
        scryfall_uri: forest.scryfall_uri || 'https://scryfall.com/card/m21/272/forest',
        imageUrl: forest.imageUrl || 'https://cards.scryfall.io/normal/front/0/0/00000000-0000-0000-0000-000000000000.jpg',
        colors: forest.colors ?? [],
        ...(forest.mana_cost ? { mana_cost: forest.mana_cost } : {}),
      }],
      commanderCards: [],
      sideboard: [],
    })
    expect(importRes.error).toBeUndefined()
    expect(importRes.ok).toBe(true)

    // Seat 2 can still take a seat before start-game.
    expect((await c2.emitAck('claim-seat', 2)).ok).toBe(true)

    // Rules can still be toggled off before start-game.
    expect((await c1.emitAck('toggle-combat-rules', false)).ok).toBe(true)
    expect(server.getTurnState().rulesEnabled).toBe(false)
  })
})
