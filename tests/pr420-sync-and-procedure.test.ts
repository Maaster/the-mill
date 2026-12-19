import { afterEach, describe, expect, it, vi } from 'vitest'
import { io as createClientSocket } from 'socket.io-client'
import { createTableServer } from '../server.mjs'
import { registerPendingChoiceHandlers } from '../server/app/sockets/pending-choice-handlers.mjs'
import { startProcedure } from '../server/engine/index.mjs'
import { finalizeProcedureStepResult } from '../server/rules-resolution/choice-dispatch.mjs'
import { createTableSocketSync } from '../src/services/table-socket-sync.ts'
import type { SeatSnapshot, TableSyncPayload, TurnState } from '../src/models.ts'

function makeSeat(id: number, overrides: Record<string, unknown> = {}): any {
  return {
    id,
    playerName: `Player ${id}`,
    ownerSocketId: `sock-${id}`,
    resumeToken: `tok-${id}`,
    isEliminated: false,
    lifeTotal: 20,
    manaPool: { W: 0, U: 0, B: 0, R: 0, G: 0, C: 0 },
    handCards: [],
    battlefieldCards: [],
    graveyardCards: [],
    exileCards: [],
    commandCards: [],
    mainDeck: [
      { id: `lib-${id}-1`, name: 'Forest', type_line: 'Basic Land — Forest', tags: ['Land', 'Basic Land'] },
      { id: `lib-${id}-2`, name: 'Grizzly Bears', type_line: 'Creature — Bear', power: '2', toughness: '2' },
    ],
    sideboardCards: [],
    supplementalCards: [],
    ...overrides,
  }
}

function makeFakeSocketAndCtx(seats: any[], turnState: any) {
  const handlers = new Map<string, (...args: any[]) => void>()
  const socket = {
    id: seats[0].ownerSocketId,
    on: (event: string, fn: (...args: any[]) => void) => { handlers.set(event, fn) },
  }
  let currentTurnState = turnState
  const broadcastTable = vi.fn()
  const ctx = {
    seats,
    cardCatalog: { findPlayableCardByName: () => undefined },
    log: {
      appendGameLogEntry: vi.fn(),
      recordCardMove: vi.fn(),
      logRulesResolutionEvents: vi.fn(),
      getGameLogPlayerName: (s: any) => s.playerName,
    },
    getTurnState: () => currentTurnState,
    setTurnState: (next: any) => { currentTurnState = next },
    requireActiveSeatedPlayer: (socketId: string) => {
      const seat = seats.find((s) => s.ownerSocketId === socketId)
      return seat ? { ok: true, seat } : { ok: false, error: 'Not seated.' }
    },
    broadcastTable,
  }
  registerPendingChoiceHandlers(socket, ctx)
  return {
    emit: (event: string, payload: unknown) => new Promise<any>((resolve) => {
      const handler = handlers.get(event)
      if (!handler) throw new Error(`Missing handler for ${event}`)
      handler(payload, (ack: any) => resolve(ack))
    }),
    getTurnState: () => currentTurnState,
    broadcastTable,
  }
}

describe('PR #420 Item 2.3: shared procedure completion for resolve-inspection and resolve-landcycling', () => {
  it('resolve-inspection restores prioritySeatId, runs SBAs, and queues triggers when a halted procedure finishes', async () => {
    const s1 = makeSeat(1, {
      battlefieldCards: [
        {
          id: 'dying-0-0',
          name: 'Walking Ballista',
          type_line: 'Artifact Creature — Construct',
          power: '0',
          toughness: '0',
          counters: 0,
          ownerSeatId: 1,
          controllerSeatId: 1,
          tags: ['Artifact', 'Creature'],
        },
      ],
    })
    const s2 = makeSeat(2)
    const seats = [s1, s2]
    const turnState: any = {
      turnNumber: 2,
      activeSeatId: 1,
      prioritySeatId: null, // Simulates prior parkProcedure() clearing priority
      passedPrioritySeatIds: [],
      step: 'precombatMain',
      rulesEnabled: true,
      stack: [],
    }

    const started = startProcedure(seats, turnState, {
      kind: 'effect',
      controllerSeatId: 1,
      label: 'Scry then gain life',
      program: [
        { op: 'inspectLibrary', player: 'you', mode: 'scry', count: 1 },
        { op: 'gainLife', players: 'you', amount: 3 },
      ],
    }, [])

    expect(started.status).toBe('halted')
    expect(turnState.pendingProcedure?.halted).toBe(true)
    expect(turnState.prioritySeatId).toBeNull()
    expect(s1.pendingInspection).toBeTruthy()
    expect(turnState.pendingInspectionSeatId).toBe(1)

    const harness = makeFakeSocketAndCtx(seats, turnState)
    const ack = await harness.emit('resolve-inspection', { placements: ['top'], choiceOrder: [0] })

    expect(ack.ok).toBe(true)
    expect(s1.lifeTotal).toBe(23)
    expect(harness.getTurnState().pendingProcedure).toBeUndefined()
    // Priority MUST be restored to activeSeatId so the game does not freeze
    expect(harness.getTurnState().prioritySeatId).toBe(1)
    // SBAs MUST have run (0/0 creature put into graveyard)
    expect(s1.battlefieldCards.some((c: any) => c.id === 'dying-0-0')).toBe(false)
    expect(s1.graveyardCards.some((c: any) => c.id === 'dying-0-0')).toBe(true)
  })

  it('resolve-landcycling does NOT clobber prioritySeatId when resumed halted procedure pauses on a follow-up decision', async () => {
    const s1 = makeSeat(1)
    const s2 = makeSeat(2)
    const seats = [s1, s2]
    const turnState: any = {
      turnNumber: 2,
      activeSeatId: 1,
      prioritySeatId: null,
      passedPrioritySeatIds: [],
      step: 'precombatMain',
      rulesEnabled: true,
      stack: [],
    }

    const started = startProcedure(seats, turnState, {
      kind: 'effect',
      controllerSeatId: 1,
      label: 'Search land then may gain life',
      program: [
        {
          op: 'searchLibrary',
          player: 'you',
          spec: {
            keyword: 'Library search',
            searchKind: 'basic-land',
            searchValue: 'Basic',
            searchLabel: 'basic land',
            destination: 'hand',
            reveal: true,
          },
        },
        {
          do: 'may',
          chooser: 'you',
          prompt: 'Gain 4 life?',
          then: [{ op: 'gainLife', players: 'you', amount: 4 }],
        },
      ],
    }, [])

    expect(started.status).toBe('halted')
    expect(turnState.pendingProcedure?.halted).toBe(true)
    expect(s1.pendingLandcycling).toBeTruthy()

    const harness = makeFakeSocketAndCtx(seats, turnState)
    const ack = await harness.emit('resolve-landcycling', { cardId: 'lib-1-1' })

    expect(ack.ok).toBe(true)
    expect(ack.waitingForChoice).toBe(true)
    // Procedure paused on the follow-up `may` decision: prioritySeatId MUST remain null
    expect(harness.getTurnState().pendingKeywordChoice).toBeTruthy()
    expect(harness.getTurnState().prioritySeatId).toBeNull()
  })

  it('finalizeProcedureStepResult preserves prioritySeatId on waiting/halted and restores it on done', () => {
    const s1 = makeSeat(1)
    const s2 = makeSeat(2)
    const seats = [s1, s2]
    const turnState: any = {
      turnNumber: 1,
      activeSeatId: 1,
      prioritySeatId: null,
      passedPrioritySeatIds: [],
      step: 'precombatMain',
      stack: [],
    }

    const waiting = finalizeProcedureStepResult(seats, turnState, { status: 'waiting', kind: 'effect' }, { actorSeatId: 1 })
    expect(waiting.ok).toBe(true)
    expect(waiting.waitingForChoice).toBe(true)
    expect(turnState.prioritySeatId).toBeNull()

    const done = finalizeProcedureStepResult(seats, turnState, { status: 'done', kind: 'effect', controllerSeatId: 1 }, { actorSeatId: 1 })
    expect(done.ok).toBe(true)
    expect(done.waitingForChoice).toBe(false)
    expect(turnState.prioritySeatId).toBe(1)
  })
})

describe('PR #420 Item 2.7: atomic table-sync over WebSockets', () => {
  const servers: Array<Awaited<ReturnType<typeof createTableServer>>> = []

  afterEach(async () => {
    while (servers.length > 0) {
      await servers.pop()!.close()
    }
  })

  it('server emits atomic table-sync with monotonic stateSeq alongside backwards-compatible turn-state and table-state', async () => {
    const stubCatalog = {
      getStatus: () => ({ ready: true, cardCount: 0, importedAt: null }),
      isImporting: () => false,
      findPlayableCardByName: () => undefined,
      findSupplementalCards: () => [],
      findPlanarCards: () => [],
      getCreatureTypes: () => [],
      close: () => {},
    }
    const server = await createTableServer({
      testMode: true,
      port: 0,
      host: '127.0.0.1',
      cardCatalog: stubCatalog,
      persistState: false,
      loadSavedTableState: false,
      loadSavedDecksFromDisk: false,
      loadSavedPlayersFromDisk: false,
    })
    servers.push(server)
    const port = await server.listen(0, '127.0.0.1')

    const syncPayloads: TableSyncPayload[] = []
    const eventOrder: string[] = []
    const client = createClientSocket(`http://127.0.0.1:${port}`, { transports: ['websocket'] })
    client.on('table-sync', (payload: TableSyncPayload) => {
      syncPayloads.push(payload)
      eventOrder.push('table-sync')
    })
    client.on('turn-state', () => eventOrder.push('turn-state'))
    client.on('table-state', () => eventOrder.push('table-state'))

    try {
      await new Promise<void>((resolve) => {
        const check = () => { if (eventOrder.length >= 3) resolve() }
        client.on('table-sync', check)
        client.on('turn-state', check)
        client.on('table-state', check)
      })
      expect(eventOrder.slice(0, 3)).toEqual(['table-sync', 'turn-state', 'table-state'])
      expect(syncPayloads[0].seats).toHaveLength(4)
      expect(syncPayloads[0].turnState).toBeDefined()
      expect(syncPayloads[0].stateSeq).toBeGreaterThanOrEqual(1)

      const firstSeq = syncPayloads[0].stateSeq
      eventOrder.length = 0
      server.broadcastTable()

      await new Promise<void>((resolve) => {
        const check = () => { if (eventOrder.length >= 3) resolve() }
        client.on('table-sync', check)
        client.on('turn-state', check)
        client.on('table-state', check)
      })
      expect(eventOrder.slice(0, 3)).toEqual(['table-sync', 'turn-state', 'table-state'])
      expect(syncPayloads[1].stateSeq).toBeGreaterThan(firstSeq)
    } finally {
      client.disconnect()
    }
  })

  it('table-socket-sync applies table-sync atomically without torn state even when trailing turn-state/table-state arrive in separate macrotasks', async () => {
    const listeners = new Map<string, (...args: any[]) => void>()
    const mockSocket = {
      connected: false,
      on: vi.fn((event: string, cb: (...args: any[]) => void) => { listeners.set(event, cb) }),
      off: vi.fn((event: string) => { listeners.delete(event) }),
      emit: vi.fn(),
      timeout: vi.fn(() => ({ emit: vi.fn() })),
    } as any

    const initialSeat: SeatSnapshot = {
      id: 1,
      label: 'Seat 1',
      playerName: 'Player 1',
      occupied: true,
      isOwnedByMe: true,
      lifeTotal: 20,
      poisonCounters: 0,
      energyCounters: 0,
      experienceCounters: 0,
      commanderDamage: {},
      handCount: 0,
      handCards: [],
      libraryCount: 0,
      battlefieldCards: [],
      graveyardCards: [],
      exileCards: [],
      commandCards: [],
      sideboardCards: [],
      supplementalCards: [],
      manaPool: { W: 0, U: 0, B: 0, R: 0, G: 0, C: 0 },
    } as any

    const initialTurnState: TurnState = {
      turnNumber: 1,
      activeSeatId: 1,
      gameStarted: true,
      mulliganWindowOpen: false,
      rulesEnabled: true,
      step: 'precombatMain',
      attackers: [],
      blockers: [],
      damageResolved: false,
      prioritySeatId: 1,
      passedPrioritySeatIds: [],
      gameOver: false,
      winnerSeatId: null,
      stack: [{ id: 'stk-1', kind: 'spell', cardId: 'card-1', label: 'Grizzly Bears', controllerSeatId: 1, ownerSeatId: 1 }] as any,
    } as any

    let currentSeats: SeatSnapshot[] = [initialSeat]
    let currentTurnState: TurnState = initialTurnState
    const store = {
      getSeats: () => currentSeats,
      setSeats: (next: SeatSnapshot[]) => { currentSeats = next },
      getTurnState: () => currentTurnState,
      setTurnState: (next: TurnState) => { currentTurnState = next },
      ownedSeat: () => currentSeats[0],
      setCopiedCard: vi.fn(),
      setSelectedCard: vi.fn(),
    } as any

    const animateAfterRender = vi.fn()
    const captureBeforeRender = vi.fn()
    const observedRenders: Array<{ stackLen: number; bfLen: number }> = []

    const onRenderTable = vi.fn((seats: SeatSnapshot[]) => {
      captureBeforeRender()
      store.setSeats(seats)
      observedRenders.push({
        stackLen: store.getTurnState().stack?.length ?? 0,
        bfLen: seats[0].battlefieldCards.length,
      })
      animateAfterRender(store.getSeats(), store.getTurnState().stack ?? [])
    })

    const el = () => ({ dataset: {}, textContent: '', closest: () => null } as any)

    const sync = createTableSocketSync({
      socket: mockSocket,
      store,
      connectionDot: el(),
      connectionLabel: el(),
      frontendVersionLabel: el(),
      backendVersionLabel: el(),
      tableNotice: el(),
      deckActionStatus: el(),
      showTableNotice: vi.fn(),
      onRenderTable,
      onRenderTurnIndicator: vi.fn(),
      onRenderBattlefield: vi.fn(),
      onRenderHand: vi.fn(),
      onRenderSideboard: vi.fn(),
      onUpdateLibraryControls: vi.fn(),
      onRenderPlanechaseAndSubgameHud: vi.fn(),
      onRenderGameLog: vi.fn(),
      onAppendGameLogEntry: vi.fn(),
      onClearGameLog: vi.fn(),
      onRenderZoneViewers: vi.fn(),
      onRemoveLibrarySearchCard: vi.fn(),
      zoneAnimator: { captureBeforeRender, animateAfterRender, reset: vi.fn() },
      judgeDrawer: { setStatus: vi.fn(), setPublicHistory: vi.fn(), addPublicEntry: vi.fn(), clearPublicHistory: vi.fn(), resetAll: vi.fn() },
    })

    const resolvedSeat: SeatSnapshot = {
      ...initialSeat,
      battlefieldCards: [{ id: 'card-1', name: 'Grizzly Bears' } as any],
    }
    const resolvedTurnState: TurnState = {
      ...initialTurnState,
      stack: [],
    }

    // Macrotask 1: atomic table-sync arrives
    listeners.get('table-sync')!({
      seats: [resolvedSeat],
      turnState: resolvedTurnState,
      stateSeq: 2,
    })

    // Macrotask 2 & 3: trailing backwards-compat turn-state and table-state arrive in separate macrotasks
    await new Promise<void>((resolve) => setTimeout(() => {
      listeners.get('turn-state')!(resolvedTurnState)
      resolve()
    }, 0))
    await new Promise<void>((resolve) => setTimeout(() => {
      listeners.get('table-state')!([resolvedSeat])
      resolve()
    }, 0))

    // Duplicate/stale stateSeq is also ignored
    listeners.get('table-sync')!({
      seats: [initialSeat],
      turnState: initialTurnState,
      stateSeq: 2,
    })

    // Rendered ONCE atomically: stack is empty AND card is on battlefield in the exact same render pass!
    expect(onRenderTable).toHaveBeenCalledTimes(1)
    expect(observedRenders).toEqual([{ stackLen: 0, bfLen: 1 }])
    expect(captureBeforeRender).toHaveBeenCalledTimes(1)
    expect(animateAfterRender).toHaveBeenCalledTimes(1)
    expect(animateAfterRender).toHaveBeenCalledWith([resolvedSeat], [])

    sync.destroy()
  })
})
