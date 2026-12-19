import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { io as createClient, type Socket } from 'socket.io-client'
import { createTableServer } from '../server.mjs'
import { activateCamouflageThisTurn } from '../server/engine/domains/zone-statics-and-locks.mjs'
import { loadCommanderCardMap } from './support/game-fixtures.ts'

type SeatView = Record<string, unknown> & {
  id: number
  handCount: number
  handCards: Array<Record<string, unknown>>
  battlefieldCards: Array<Record<string, unknown>>
  graveyardCards: Array<Record<string, unknown>>
  lifeTotal: number
  manaCounters: Record<string, number>
}

type TurnStateView = Record<string, unknown> & {
  turnNumber: number
  activeSeatId: number | null
  rulesEnabled?: boolean
  step?: string | null
  prioritySeatId?: number | null
  stack?: Array<Record<string, unknown>>
  blockers?: Array<{ cardId: string; attackerId: string }>
  replacementEffects?: Array<Record<string, unknown>>
  searchLockExemptions?: Array<{
    cardId: string
    cardName: string
    controllerSeatId: number
    manaCost: Record<string, number>
  }>
  pendingPayBeforeStepEffects?: Array<{
    id: string
    controllerSeatId: number
    payerSeatId: number
    manaCost: Record<string, number>
    paid: boolean
    label: string
  }>
  guardianAngelActions?: Array<{
    id: string
    seatId: number
    targetCardId?: string
    targetSeatId?: number
    targetName?: string
    manaCost: Record<string, number>
  }>
  camouflageActiveThisTurn?: boolean
  camouflagePendingDefenderSeatIds?: number[]
}

type Ack = { ok: boolean; error?: string; [key: string]: unknown }

interface TrackedClient {
  socket: Socket
  getSeats: () => SeatView[]
  getTurnState: () => TurnStateView | null
  waitForSync: (predicate: (seats: SeatView[], turn: TurnStateView | null) => boolean) => Promise<void>
  emitAck: (event: string, ...args: unknown[]) => Promise<Ack>
  disconnect: () => void
}

async function connectClient(url: string): Promise<TrackedClient> {
  const socket = createClient(url, {
    transports: ['websocket'],
    reconnection: false,
    forceNew: true,
  })
  let latestSeats: SeatView[] = []
  let latestTurn: TurnStateView | null = null
  const waiters = new Set<() => void>()
  const notify = () => {
    for (const check of [...waiters]) check()
  }
  socket.on('table-state', (seats: SeatView[]) => {
    latestSeats = seats
    notify()
  })
  socket.on('turn-state', (turn: TurnStateView) => {
    latestTurn = turn
    notify()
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
    waitForSync: (predicate) => new Promise<void>((resolve, reject) => {
      if (predicate(latestSeats, latestTurn)) return resolve()
      const timer = setTimeout(() => {
        waiters.delete(check)
        reject(new Error('Timed out waiting for socket state sync'))
      }, 3000)
      const check = () => {
        if (predicate(latestSeats, latestTurn)) {
          clearTimeout(timer)
          waiters.delete(check)
          resolve()
        }
      }
      waiters.add(check)
    }),
    emitAck: (event: string, ...args: unknown[]) => new Promise<Ack>((resolve) => {
      socket.emit(event, ...args, (response: Ack) => resolve(response))
    }),
    disconnect: () => {
      socket.disconnect()
    },
  }
}

describe('CR 116.2 Special Actions Socket.IO protocol & public turnState projection', () => {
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

  async function setupTwoPlayerRulesGame() {
    const c1 = await openTrackedClient()
    const c2 = await openTrackedClient()
    expect((await c1.emitAck('claim-seat', 1)).ok).toBe(true)
    expect((await c2.emitAck('claim-seat', 2)).ok).toBe(true)
    expect((await c1.emitAck('toggle-combat-rules', true)).ok).toBe(true)
    server.setTurnState({
      ...server.getTurnState(),
      turnNumber: 2,
      activeSeatId: 1,
      step: 'precombatMain',
      prioritySeatId: 1,
      passedPrioritySeatIds: [],
      gameStarted: true,
      mulliganWindowOpen: false,
    })
    server.broadcastTable()
    await c1.waitForSync((_s, turn) => turn?.step === 'precombatMain' && turn?.prioritySeatId === 1)
    await c2.waitForSync((_s, turn) => turn?.step === 'precombatMain' && turn?.prioritySeatId === 1)
    return { c1, c2 }
  }

  beforeAll(async () => {
    catalogMap = await loadCommanderCardMap([
      'Leonin Arbiter',
      'Circling Vultures',
      'Quenchable Fire',
      'Guardian Angel',
      'Camouflage',
      'Grizzly Bears',
      'Island',
      'Plains',
      'Mountain',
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

  it('Leonin Arbiter: projects searchLockExemptions, reports mana shortfall, and pays {2} exemption over Socket.IO', async () => {
    const { c1, c2 } = await setupTwoPlayerRulesGame()
    const spectator = await openTrackedClient()

    // Spectator is rejected by requireActiveSeatedPlayer.
    const spectatorRes = await spectator.emitAck('take-special-action', { kind: 'leonin-arbiter' })
    expect(spectatorRes.ok).toBe(false)
    expect(spectatorRes.error).toMatch(/take a seat/i)

    // Put Leonin Arbiter on Seat 2's battlefield.
    server.seats[1].battlefieldCards.push(cardByName('Leonin Arbiter', 'arbiter-1', 2))
    server.seats[0].manaCounters.colorless = 1
    server.broadcastTable()

    await c1.waitForSync((_s, turn) => (turn?.searchLockExemptions?.length ?? 0) === 1)
    await c2.waitForSync((_s, turn) => (turn?.searchLockExemptions?.length ?? 0) === 1)
    expect(c1.getTurnState()?.searchLockExemptions?.[0]).toEqual({
      cardId: 'arbiter-1',
      cardName: 'Leonin Arbiter',
      controllerSeatId: 2,
      manaCost: { generic: 2 },
    })

    // Seat 1 only has 1 mana -> returns neededManaCost + manaShortfall for auto-tap.
    const shortRes = await c1.emitAck('take-special-action', { kind: 'leonin-arbiter', cardId: 'arbiter-1' })
    expect(shortRes.ok).toBe(false)
    expect(shortRes.neededManaCost).toEqual({ generic: 2 })
    expect(shortRes.manaShortfall).toEqual({ generic: 1 })

    // Give Seat 1 an Island, tap it for mana, then pay {2}.
    server.seats[0].battlefieldCards.push(cardByName('Island', 'island-1', 1))
    server.broadcastTable()
    expect((await c1.emitAck('tap-land-for-mana', { cardId: 'island-1', manaColor: 'blue' })).ok).toBe(true)

    const paidRes = await c1.emitAck('take-special-action', { kind: 'leonin-arbiter', cardId: 'arbiter-1' })
    expect(paidRes.ok, paidRes.error).toBe(true)
    expect(paidRes.kind).toBe('leonin-arbiter')
    expect(paidRes.cardId).toBe('arbiter-1')

    // Seat 1's exemption is now satisfied (cleared from public view), while Seat 2 still sees it.
    await c1.waitForSync((_s, turn) => !turn?.searchLockExemptions)
    expect(c2.getTurnState()?.searchLockExemptions?.length).toBe(1)

    // Paying again in the same turn is rejected.
    server.seats[0].manaCounters.colorless = 2
    const dupRes = await c1.emitAck('take-special-action', { kind: 'leonin-arbiter', cardId: 'arbiter-1' })
    expect(dupRes.ok).toBe(false)
    expect(dupRes.error).toMatch(/already paid/i)
  })

  it('Circling Vultures: exposes hand flag, enforces priority, and discards via take-special-action and discard-card', async () => {
    const { c1, c2 } = await setupTwoPlayerRulesGame()

    server.seats[0].handCards.push(
      cardByName('Circling Vultures', 'cv-1', 1),
      cardByName('Circling Vultures', 'cv-2', 1),
    )
    server.seats[0].handCount = 2
    server.broadcastTable()

    await c1.waitForSync((seats) => seats[0].handCards.length === 2)
    expect(c1.getSeats()[0].handCards[0].circlingVulturesDiscardSpecialAction).toBe(true)

    // Seat 2 does not have priority and does not own the card.
    const wrongSeat = await c2.emitAck('take-special-action', { kind: 'circling-vultures', cardId: 'cv-1' })
    expect(wrongSeat.ok).toBe(false)

    // Seat 1 discards cv-1 via take-special-action.
    const res1 = await c1.emitAck('take-special-action', { kind: 'circling-vultures', cardId: 'cv-1' })
    expect(res1.ok, res1.error).toBe(true)
    expect(res1.kind).toBe('circling-vultures')
    expect(res1.destination).toBe('graveyard')

    await c1.waitForSync((seats) => seats[0].handCount === 1 && seats[0].graveyardCards.some((c) => c.id === 'cv-1'))

    // Seat 1 discards cv-2 via discard-card in rules mode.
    const res2 = await c1.emitAck('discard-card', { cardId: 'cv-2' })
    expect(res2.ok, res2.error).toBe(true)
    expect(res2.destination).toBe('graveyard')

    await c1.waitForSync((seats) => seats[0].handCount === 0 && seats[0].graveyardCards.some((c) => c.id === 'cv-2'))
  })

  it('Quenchable Fire: surfaces pendingPayBeforeStepEffects, reports {U} shortfall, and pays {U} over Socket.IO', async () => {
    const { c1, c2 } = await setupTwoPlayerRulesGame()

    // Cast and resolve Quenchable Fire from Seat 1 targeting Seat 2.
    server.seats[0].handCards.push(cardByName('Quenchable Fire', 'qf-1', 1))
    server.seats[0].handCount = 1
    server.seats[0].manaCounters.red = 1
    server.seats[0].manaCounters.colorless = 3
    server.broadcastTable()

    const castRes = await c1.emitAck('cast-rule-spell', {
      cardId: 'qf-1',
      targetSeatId: 2,
    })
    expect(castRes.ok, castRes.error).toBe(true)

    // Both players pass priority to resolve Quenchable Fire.
    expect((await c1.emitAck('pass-priority')).ok).toBe(true)
    expect((await c2.emitAck('pass-priority')).ok).toBe(true)

    await c2.waitForSync((_s, turn) => (turn?.pendingPayBeforeStepEffects?.length ?? 0) === 1)
    const pending = c2.getTurnState()?.pendingPayBeforeStepEffects?.[0]
    expect(pending).toBeTruthy()
    expect(pending?.payerSeatId).toBe(2)
    expect(pending?.paid).toBe(false)
    expect(pending?.manaCost).toEqual({ blue: 1 })

    // Seat 2 does not hold priority yet -> rejected per CR 116.2c.
    const noPriorityRes = await c2.emitAck('take-special-action', {
      kind: 'quenchable-fire',
      entryId: pending?.id,
    })
    expect(noPriorityRes.ok).toBe(false)
    expect(noPriorityRes.error).toMatch(/priority/i)

    // Seat 1 passes priority so Seat 2 holds priority; Seat 2 has no blue mana -> shortfall reported.
    server.seats[1].battlefieldCards.push(cardByName('Island', 'island-s2', 2))
    server.broadcastTable()
    expect((await c1.emitAck('pass-priority')).ok).toBe(true)

    const shortRes = await c2.emitAck('take-special-action', {
      kind: 'quenchable-fire',
      entryId: pending?.id,
    })
    expect(shortRes.ok).toBe(false)
    expect(shortRes.neededManaCost).toEqual({ blue: 1 })
    expect(shortRes.manaShortfall).toEqual({ blue: 1 })

    const tapRes = await c2.emitAck('tap-land-for-mana', { cardId: 'island-s2', manaColor: 'blue' })
    expect(tapRes.ok, tapRes.error).toBe(true)

    const payRes = await c2.emitAck('take-special-action', {
      kind: 'quenchable-fire',
      entryId: pending?.id,
    })
    expect(payRes.ok, payRes.error).toBe(true)
    expect(payRes.kind).toBe('quenchable-fire')

    await c2.waitForSync((seats, turn) => !turn?.pendingPayBeforeStepEffects && seats[1].manaCounters.blue === 0)
  })

  it('Guardian Angel: surfaces guardianAngelActions, reports {1} shortfall, and adds repeatable prevention over Socket.IO', async () => {
    const { c1, c2 } = await setupTwoPlayerRulesGame()

    server.seats[0].battlefieldCards.push(cardByName('Grizzly Bears', 'bears-1', 1))
    server.seats[0].handCards.push(cardByName('Guardian Angel', 'ga-1', 1))
    server.seats[0].handCount = 1
    server.seats[0].manaCounters.white = 1
    server.broadcastTable()

    // Cast Guardian Angel with X=0 targeting Grizzly Bears and resolve it.
    const castRes = await c1.emitAck('cast-rule-spell', {
      cardId: 'ga-1',
      xValue: 0,
      targetCardId: 'bears-1',
    })
    expect(castRes.ok, castRes.error).toBe(true)
    expect((await c1.emitAck('pass-priority')).ok).toBe(true)
    expect((await c2.emitAck('pass-priority')).ok).toBe(true)

    await c1.waitForSync((_s, turn) => (turn?.guardianAngelActions?.length ?? 0) === 1)
    const turnView = c1.getTurnState()
    expect(turnView?.p63dGuardianAngelActions).toBeUndefined()
    const action = turnView?.guardianAngelActions?.[0]
    expect(action).toMatchObject({
      seatId: 1,
      targetCardId: 'bears-1',
      targetName: 'Grizzly Bears',
      manaCost: { generic: 1 },
    })

    // Seat 1 has 0 mana -> reports { generic: 1 } shortfall.
    const shortRes = await c1.emitAck('take-special-action', {
      kind: 'guardian-angel',
      actionId: action?.id,
    })
    expect(shortRes.ok).toBe(false)
    expect(shortRes.neededManaCost).toEqual({ generic: 1 })
    expect(shortRes.manaShortfall).toEqual({ generic: 1 })

    // Give Seat 1 2 mana and activate twice.
    server.seats[0].manaCounters.colorless = 2
    server.broadcastTable()

    const act1 = await c1.emitAck('take-special-action', { kind: 'guardian-angel', actionId: action?.id })
    expect(act1.ok, act1.error).toBe(true)
    expect(act1.preventedAmount).toBe(1)

    const act2 = await c1.emitAck('take-special-action', { kind: 'guardian-angel', actionId: action?.id })
    expect(act2.ok, act2.error).toBe(true)
    expect(act2.preventedAmount).toBe(1)

    await c1.waitForSync((seats, turn) =>
      seats[0].manaCounters.colorless === 0
      && (turn?.replacementEffects?.filter((e) => e.targetCardId === 'bears-1').length ?? 0) >= 2)
  })

  it('Camouflage: surfaces camouflageActiveThisTurn & pending defenders, blocks normal declare-blocker, and assigns piles over Socket.IO', async () => {
    const { c1, c2 } = await setupTwoPlayerRulesGame()

    const atk1 = { ...cardByName('Grizzly Bears', 'atk-1', 1), enteredTurnNumber: 1 }
    const atk2 = { ...cardByName('Grizzly Bears', 'atk-2', 1), enteredTurnNumber: 1 }
    const blk1 = { ...cardByName('Grizzly Bears', 'blk-1', 2), enteredTurnNumber: 1 }
    server.seats[0].battlefieldCards.push(atk1, atk2)
    server.seats[1].battlefieldCards.push(blk1)

    const ts = server.getTurnState()
    ts.step = 'declareBlockers'
    ts.attackers = [
      { cardId: 'atk-1', defenderSeatId: 2 },
      { cardId: 'atk-2', defenderSeatId: 2 },
    ]
    ts.attackersFinalized = true
    ts.blockers = []
    ts.blockersFinalized = false
    activateCamouflageThisTurn(ts)
    server.broadcastTable()

    await c2.waitForSync((_s, turn) => turn?.camouflageActiveThisTurn === true)
    expect(c2.getTurnState()?.camouflagePendingDefenderSeatIds).toEqual([2])

    // Normal declare-blocker is rejected while Camouflage is active.
    const normalBlock = await c2.emitAck('declare-blocker', { cardId: 'blk-1', attackerId: 'atk-1' })
    expect(normalBlock.ok).toBe(false)
    expect(normalBlock.error).toMatch(/camouflage/i)

    // Wrong number of piles is rejected.
    const badPiles = await c2.emitAck('take-special-action', { kind: 'camouflage', piles: [['blk-1']] })
    expect(badPiles.ok).toBe(false)
    expect(badPiles.error).toMatch(/2 pile/i)

    // Valid pile division assigns blk-1 randomly to one of the two attackers and records seat 2 as submitted.
    const goodPiles = await c2.emitAck('take-special-action', { kind: 'camouflage', piles: [['blk-1'], []] })
    expect(goodPiles.ok, goodPiles.error).toBe(true)
    expect(goodPiles.kind).toBe('camouflage')
    expect((goodPiles.assigned as Array<unknown>)?.length).toBe(1)
    expect((goodPiles.order as string[])?.sort()).toEqual(['atk-1', 'atk-2'])

    await c2.waitForSync((_s, turn) =>
      ((turn?.camouflageSubmittedDefenderSeatIds as number[]) ?? []).includes(2) && (turn?.blockers?.length ?? 0) === 1)
    // Camouflage stays active until blockers are finalized so normal declare-blocker remains blocked.
    expect(c1.getTurnState()?.camouflageActiveThisTurn).toBe(true)
    const postPileBlock = await c2.emitAck('declare-blocker', { cardId: 'blk-1', attackerId: 'atk-1' })
    expect(postPileBlock.ok).toBe(false)
    expect(postPileBlock.error).toMatch(/camouflage/i)
  })
})
