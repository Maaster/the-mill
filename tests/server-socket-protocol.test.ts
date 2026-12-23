import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { io as createClient, type Socket } from 'socket.io-client'
import { createTableServer } from '../server.mjs'
import { loadCommanderCardMap } from './support/game-fixtures.ts'

type SeatView = Record<string, unknown> & {
  id: number
  handCount: number
  handCards: Array<Record<string, unknown>>
  sideboardCount: number
  sideboard: Array<Record<string, unknown>>
  sideboardCards: Array<Record<string, unknown>>
  battlefieldCards: Array<Record<string, unknown>>
  graveyardCards: Array<Record<string, unknown>>
  exileCards: Array<Record<string, unknown>>
  commanderCard: Record<string, unknown> | null
  companionCard: Record<string, unknown> | null
  openingHandLockedIn?: boolean
  pendingRulesChoice: Record<string, unknown> | null
  canPlayFromSideboard?: boolean
  canPlayLandsFromGraveyard?: boolean
  lifeTotal: number
  manaCounters: Record<string, number>
}

type TurnStateView = Record<string, unknown> & {
  turnNumber: number
  activeSeatId: number | null
  mulliganWindowOpen?: boolean
  rulesEnabled?: boolean
  step?: string | null
  prioritySeatId?: number | null
  stack?: Array<Record<string, unknown>>
  pendingKeywordChoice?: unknown
  pregameWindow?: unknown
  pregameStatus?: { active: boolean; phase?: string; awaitingSeatId: number | null }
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

describe('Socket.IO server protocol & multiplayer redaction (UI-agnostic)', () => {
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
      'Lightning Bolt',
      'Leyline of Sanctity',
      'Chancellor of the Dross',
      'Gyruda, Doom of Depths',
      'Twiddle',
      'Grizzly Bears',
      'Willbender',
      'Wish',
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

  it('enforces seat ownership, rejects double-claims, and supports resume tokens', async () => {
    const c1 = await openTrackedClient()
    const c2 = await openTrackedClient()

    const claim1 = await c1.emitAck('claim-seat', 1)
    expect(claim1.ok).toBe(true)
    expect(typeof claim1.resumeToken).toBe('string')

    const doubleClaim = await c2.emitAck('claim-seat', 1)
    expect(doubleClaim.ok).toBe(false)
    expect(doubleClaim.error).toMatch(/already taken/i)

    const claim2 = await c2.emitAck('claim-seat', 2)
    expect(claim2.ok).toBe(true)

    c1.disconnect()
    const c1Reconnected = await openTrackedClient()
    const resumed = await c1Reconnected.emitAck('resume-seat', claim1.resumeToken)
    expect(resumed.ok).toBe(true)
  })

  it('redacts opponent hand & sideboard contents and locks sideboard edits after mulligans close', async () => {
    const c1 = await openTrackedClient()
    const c2 = await openTrackedClient()
    expect((await c1.emitAck('claim-seat', 1)).ok).toBe(true)
    expect((await c2.emitAck('claim-seat', 2)).ok).toBe(true)
    expect((await c1.emitAck('toggle-combat-rules', true)).ok).toBe(true)

    // Pregame state before Turn 1 starts: rules enabled with mulligan window open.
    server.setTurnState({
      ...server.getTurnState(),
      gameStarted: true,
      turnNumber: 0,
      mulliganWindowOpen: true,
    })

    // Seed hidden cards into Seat 1's hand and add sideboard cards via Socket.IO.
    const boltInHand = cardByName('Lightning Bolt', 'bolt-hand-1', 1)
    server.seats[0].handCards = [boltInHand]
    server.seats[0].handCount = 1
    server.broadcastTable()

    expect((await c1.emitAck('update-sideboard', { action: 'add', name: 'Lightning Bolt', quantity: 1 })).ok).toBe(true)
    expect((await c1.emitAck('update-sideboard', { action: 'add', name: 'Gyruda, Doom of Depths', quantity: 1 })).ok).toBe(true)

    await c1.waitForSync((seats) => seats[0].sideboardCount === 2)
    await c2.waitForSync((seats) => seats[0].sideboardCount === 2)

    // Seat 1 sees its own hand & sideboard; Seat 2 sees only counts.
    expect(c1.getSeats()[0].handCards.map((c) => c.name)).toEqual(['Lightning Bolt'])
    expect(c1.getSeats()[0].sideboardCards.map((c) => c.name)).toEqual(['Lightning Bolt', 'Gyruda, Doom of Depths'])
    expect(c2.getSeats()[0].handCount).toBe(1)
    expect(c2.getSeats()[0].handCards).toEqual([])
    expect(c2.getSeats()[0].sideboardCount).toBe(2)
    expect(c2.getSeats()[0].sideboard).toEqual([])
    expect(c2.getSeats()[0].sideboardCards).toEqual([])

    // Declare Gyruda as Companion before Turn 1 lock-in.
    const comp = await c1.emitAck('update-sideboard', { action: 'setCompanion', name: 'Gyruda, Doom of Depths' })
    expect(comp.ok).toBe(true)
    await c2.waitForSync((seats) => seats[0].companionCard?.name === 'Gyruda, Doom of Depths')
    expect(c2.getSeats()[0].sideboardCount).toBe(1)

    // Lock in both seats so the mulligan window closes; subsequent sideboard edits must fail.
    expect((await c1.emitAck('lock-in-opening-hand')).ok).toBe(true)
    expect((await c2.emitAck('lock-in-opening-hand')).ok).toBe(true)
    await c1.waitForSync((_seats, turn) => turn?.mulliganWindowOpen === false)

    const lateEdit = await c1.emitAck('update-sideboard', { action: 'add', name: 'Plains', quantity: 1 })
    expect(lateEdit.ok).toBe(false)
    expect(lateEdit.error).toMatch(/before the game begins/i)
  })

  it('runs CR 103.6 pregame lock-in and delivers pending choices strictly to the owning seat', async () => {
    const c1 = await openTrackedClient()
    const c2 = await openTrackedClient()
    expect((await c1.emitAck('claim-seat', 1)).ok).toBe(true)
    expect((await c2.emitAck('claim-seat', 2)).ok).toBe(true)
    expect((await c1.emitAck('toggle-combat-rules', true)).ok).toBe(true)

    server.setTurnState({
      ...server.getTurnState(),
      gameStarted: true,
      turnNumber: 0,
      mulliganWindowOpen: true,
    })
    server.seats[0].handCards = [cardByName('Leyline of Sanctity', 'leyline-1', 1)]
    server.seats[0].handCount = 1
    server.seats[1].handCards = [cardByName('Chancellor of the Dross', 'chancellor-2', 2)]
    server.seats[1].handCount = 1
    server.broadcastTable()

    // Seat 1 locks in first: Seat 1 is marked locked-in, Seat 2 remains open.
    expect((await c1.emitAck('lock-in-opening-hand')).ok).toBe(true)
    await c2.waitForSync((seats) => seats[0].openingHandLockedIn === true && seats[1].openingHandLockedIn !== true)

    // Seat 2 locks in: pregame opens for Seat 1's Leyline first.
    expect((await c2.emitAck('lock-in-opening-hand')).ok).toBe(true)
    await c1.waitForSync((seats) => seats[0].pendingRulesChoice !== null)
    await c2.waitForSync((_seats, turn) => turn?.pregameStatus?.awaitingSeatId === 1)

    // Opponent never sees Seat 1's actionable pending choice or internal pendingKeywordChoice/pregameWindow.
    expect(c2.getSeats()[0].pendingRulesChoice).toBeNull()
    expect(c2.getSeats()[1].pendingRulesChoice).toBeNull()
    expect(c2.getTurnState()?.pendingKeywordChoice).toBeUndefined()
    expect(c2.getTurnState()?.pregameWindow).toBeUndefined()

    // Opponent cannot answer Seat 1's pregame prompt.
    const hijacked = await c2.emitAck('resolve-keyword-choice', { value: 'yes' })
    expect(hijacked.ok).toBe(false)

    // Seat 1 puts Leyline of Sanctity onto the battlefield, advancing pregame to Seat 2's Chancellor.
    const seat1Choice = c1.getSeats()[0].pendingRulesChoice as { decision?: { options?: Array<{ value: string }> } }
    const seat1Option = seat1Choice?.decision?.options?.[0]?.value
    expect(seat1Option).toBe('leyline-1')
    expect((await c1.emitAck('resolve-keyword-choice', { value: seat1Option })).ok).toBe(true)
    await c2.waitForSync((seats) => seats[1].pendingRulesChoice !== null)
    expect(c1.getSeats()[0].battlefieldCards.some((card) => card.name === 'Leyline of Sanctity')).toBe(true)
    expect(c1.getSeats()[1].pendingRulesChoice).toBeNull()

    // Seat 2 reveals Chancellor of the Dross -> Turn 1 starts in Upkeep with the trigger on the stack.
    const seat2Choice = c2.getSeats()[1].pendingRulesChoice as { decision?: { options?: Array<{ value: string }> } }
    const seat2Option = seat2Choice?.decision?.options?.[0]?.value
    expect(seat2Option).toBe('chancellor-2')
    expect((await c2.emitAck('resolve-keyword-choice', { value: seat2Option })).ok).toBe(true)
    await c1.waitForSync((_seats, turn) => turn?.turnNumber === 1 && turn?.step === 'upkeep' && (turn?.stack?.length ?? 0) >= 1)
    expect(c1.getTurnState()?.pregameStatus).toBeUndefined()
  })

  it('casts spells over Socket.IO, validates targets/mana, broadcasts stack, and resolves on priority pass', async () => {
    const c1 = await openTrackedClient()
    const c2 = await openTrackedClient()
    expect((await c1.emitAck('claim-seat', 1)).ok).toBe(true)
    expect((await c2.emitAck('claim-seat', 2)).ok).toBe(true)
    expect((await c1.emitAck('toggle-combat-rules', true)).ok).toBe(true)

    const bolt = cardByName('Lightning Bolt', 'bolt-1', 1)
    server.seats[0].handCards = [bolt]
    server.seats[0].handCount = 1
    server.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
    server.setTurnState({
      ...server.getTurnState(),
      turnNumber: 1,
      activeSeatId: 1,
      prioritySeatId: 1,
      step: 'precombatMain',
      mulliganWindowOpen: false,
    })
    server.broadcastTable()

    // Insufficient mana is refused cleanly.
    const noMana = await c1.emitAck('cast-rule-spell', { cardId: bolt.id, targetSeatId: 2 })
    expect(noMana.ok).toBe(false)

    // Add {R} and cast targeting Seat 2.
    server.seats[0].manaCounters.red = 1
    server.broadcastTable()
    const castRes = await c1.emitAck('cast-rule-spell', { cardId: bolt.id, targetSeatId: 2 })
    expect(castRes.ok).toBe(true)

    await c2.waitForSync((_seats, turn) => (turn?.stack?.length ?? 0) === 1)
    expect(c2.getTurnState()?.stack?.[0]?.label).toMatch(/Lightning Bolt/)

    // Both seats pass priority -> Bolt resolves and deals 3 damage to Seat 2.
    expect((await c1.emitAck('pass-priority')).ok).toBe(true)
    expect((await c2.emitAck('pass-priority')).ok).toBe(true)

    await c2.waitForSync((seats, turn) => seats[1].lifeTotal === 37 && (turn?.stack?.length ?? 0) === 0)
    expect(c1.getSeats()[0].graveyardCards.some((c) => c.name === 'Lightning Bolt')).toBe(true)
  })

  it('delivers resolution choices only to the chooser and rejects opponent submissions', async () => {
    const c1 = await openTrackedClient()
    const c2 = await openTrackedClient()
    expect((await c1.emitAck('claim-seat', 1)).ok).toBe(true)
    expect((await c2.emitAck('claim-seat', 2)).ok).toBe(true)
    expect((await c1.emitAck('toggle-combat-rules', true)).ok).toBe(true)

    const twiddle = cardByName('Twiddle', 'twiddle-1', 1)
    const bear = cardByName('Grizzly Bears', 'bear-2', 2)
    server.seats[0].handCards = [twiddle]
    server.seats[0].handCount = 1
    server.seats[0].manaCounters = { white: 0, blue: 1, black: 0, red: 0, green: 0, colorless: 0 }
    server.seats[1].battlefieldCards = [bear]
    server.setTurnState({
      ...server.getTurnState(),
      turnNumber: 1,
      activeSeatId: 1,
      prioritySeatId: 1,
      step: 'precombatMain',
      mulliganWindowOpen: false,
    })
    server.broadcastTable()

    expect((await c1.emitAck('cast-rule-spell', { cardId: twiddle.id, targetCardId: bear.id })).ok).toBe(true)
    expect((await c1.emitAck('pass-priority')).ok).toBe(true)
    expect((await c2.emitAck('pass-priority')).ok).toBe(true)

    await c1.waitForSync((seats) => seats[0].pendingRulesChoice !== null)
    await c2.waitForSync((seats) => seats[0].pendingRulesChoice === null)
    expect(c2.getTurnState()?.pendingKeywordChoice).toBeUndefined()

    // Seat 2 cannot answer Seat 1's Twiddle choice.
    const opponentAnswer = await c2.emitAck('resolve-keyword-choice', { value: 'tap' })
    expect(opponentAnswer.ok).toBe(false)

    // Seat 1 chooses Tap from the delivered decision options -> Grizzly Bears taps.
    const twiddleChoice = c1.getSeats()[0].pendingRulesChoice as { decision?: { options?: Array<{ value: string; label?: string }> } }
    const tapOption = twiddleChoice?.decision?.options?.find((opt) => /tap/i.test(opt.label ?? opt.value))?.value
      ?? twiddleChoice?.decision?.options?.[0]?.value
    expect(typeof tapOption).toBe('string')
    const seat1Answer = await c1.emitAck('resolve-keyword-choice', { value: tapOption })
    expect(seat1Answer.ok).toBe(true)
    await c2.waitForSync((seats) => seats[1].battlefieldCards[0]?.rotation === 90)
  })

  it('redacts face-down Morph spells on the stack and battlefield for opponents and fresh connections', async () => {
    const c1 = await openTrackedClient()
    const c2 = await openTrackedClient()
    expect((await c1.emitAck('claim-seat', 1)).ok).toBe(true)
    expect((await c2.emitAck('claim-seat', 2)).ok).toBe(true)
    expect((await c1.emitAck('toggle-combat-rules', true)).ok).toBe(true)

    const morphCard = cardByName('Willbender', 'willbender-1', 1)
    server.seats[0].handCards = [morphCard]
    server.seats[0].handCount = 1
    server.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 3 }
    server.setTurnState({
      ...server.getTurnState(),
      turnNumber: 1,
      activeSeatId: 1,
      prioritySeatId: 1,
      step: 'precombatMain',
      mulliganWindowOpen: false,
    })
    server.broadcastTable()

    const morphCast = await c1.emitAck('cast-rule-spell', { cardId: morphCard.id, morph: true })
    expect(morphCast.ok).toBe(true)

    await c2.waitForSync((_seats, turn) => (turn?.stack?.length ?? 0) === 1)
    const c2StackItem = c2.getTurnState()?.stack?.[0]
    expect(c2StackItem?.label).toBe('Face-down creature spell')
    expect((c2StackItem?.cardSnapshot as Record<string, unknown> | undefined)?.name).not.toBe('Willbender')

    // A freshly connecting spectator/opponent also receives the redacted stack on initial connect.
    const spectator = await openTrackedClient()
    expect(spectator.getTurnState()?.stack?.[0]?.label).toBe('Face-down creature spell')
    expect((spectator.getTurnState()?.stack?.[0]?.cardSnapshot as Record<string, unknown> | undefined)?.name).not.toBe('Willbender')

    // Resolve onto the battlefield: Seat 2 still cannot see Willbender's identity.
    expect((await c1.emitAck('pass-priority')).ok).toBe(true)
    expect((await c2.emitAck('pass-priority')).ok).toBe(true)
    await c2.waitForSync((seats) => seats[0].battlefieldCards.length === 1)
    expect(c2.getSeats()[0].battlefieldCards[0]?.name).not.toBe('Willbender')
  })

  it('exposes Wish sideboard play permission only to the casting seat in table-state', async () => {
    const c1 = await openTrackedClient()
    const c2 = await openTrackedClient()
    expect((await c1.emitAck('claim-seat', 1)).ok).toBe(true)
    expect((await c2.emitAck('claim-seat', 2)).ok).toBe(true)
    expect((await c1.emitAck('toggle-combat-rules', true)).ok).toBe(true)

    server.setTurnState({
      ...server.getTurnState(),
      gameStarted: true,
      turnNumber: 0,
      mulliganWindowOpen: true,
    })
    expect((await c1.emitAck('update-sideboard', { action: 'add', name: 'Mountain', quantity: 1 })).ok).toBe(true)
    const wish = cardByName('Wish', 'wish-1', 1)
    server.seats[0].handCards = [wish]
    server.seats[0].handCount = 1
    server.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 1, green: 0, colorless: 2 }
    server.setTurnState({
      ...server.getTurnState(),
      turnNumber: 1,
      activeSeatId: 1,
      prioritySeatId: 1,
      step: 'precombatMain',
      mulliganWindowOpen: false,
    })
    server.broadcastTable()

    expect((await c1.emitAck('cast-rule-spell', { cardId: wish.id })).ok).toBe(true)
    expect((await c1.emitAck('pass-priority')).ok).toBe(true)
    expect((await c2.emitAck('pass-priority')).ok).toBe(true)

    await c1.waitForSync((seats) => seats[0].canPlayFromSideboard === true)
    expect(c1.getSeats()[0].sideboardCards.some((card) => card.name === 'Mountain')).toBe(true)
    expect(c2.getSeats()[0].sideboardCards).toEqual([])
    expect(c2.getSeats()[1].canPlayFromSideboard).not.toBe(true)
  })

  it('supports persistent player names on seat claim, renaming, and GET /api/players (#364)', async () => {
    const c1 = await openTrackedClient()
    const claim = await c1.emitAck('claim-seat', { seatId: 1, playerName: 'Tim' })
    expect(claim.ok).toBe(true)
    expect(claim.playerName).toBe('Tim')
    expect(typeof claim.playerId).toBe('string')

    await c1.waitForSync((seats) => seats[0].playerName === 'Tim')

    const res = await fetch(`${serverUrl}/api/players`)
    expect(res.ok).toBe(true)
    const body = await res.json() as { players: Array<{ name: string; id: string }> }
    expect(body.players.some((p) => p.name === 'Tim' && p.id === claim.playerId)).toBe(true)

    const rename = await c1.emitAck('set-player-name', { playerName: 'Tim the Enchanter' })
    expect(rename.ok).toBe(true)
    expect(rename.playerName).toBe('Tim the Enchanter')
    await c1.waitForSync((seats) => seats[0].playerName === 'Tim the Enchanter')
  })

  it('redacts autoPassEnabled and priorityPassTarget from opponents and does not pass opponents priority on phase skip (#362, #363)', async () => {
    const c1 = await openTrackedClient()
    const c2 = await openTrackedClient()
    expect((await c1.emitAck('claim-seat', 1)).ok).toBe(true)
    expect((await c2.emitAck('claim-seat', 2)).ok).toBe(true)
    expect((await c1.emitAck('toggle-combat-rules', true)).ok).toBe(true)

    server.setTurnState({
      ...server.getTurnState(),
      turnNumber: 2,
      activeSeatId: 1,
      prioritySeatId: 1,
      step: 'precombatMain',
      mulliganWindowOpen: false,
      stack: [],
    })
    server.broadcastTable()

    expect((await c1.emitAck('set-auto-pass', { enabled: false })).ok).toBe(true)
    expect((await c1.emitAck('set-priority-pass-target', { targetPhase: 'combat' })).ok).toBe(true)

    // Seat 1 passes its OWN priority automatically to Seat 2, and waits on Seat 2!
    await c2.waitForSync((_seats, turn) => turn?.step === 'precombatMain' && turn?.prioritySeatId === 2)
    expect(c2.getTurnState()?.step).toBe('precombatMain')
    expect(c2.getTurnState()?.prioritySeatId).toBe(2)

    // Opponent (c2) MUST NOT see Seat 1's autoPassEnabled or priorityPassTarget (no info leak!)
    expect(c2.getSeats()[0].autoPassEnabled).toBeUndefined()
    expect(c2.getSeats()[0].priorityPassTarget).toBeUndefined()
    // Seat 1 sees its own target
    expect((c1.getSeats()[0].priorityPassTarget as { targetPhase?: string } | null)?.targetPhase).toBe('combat')

    // Once Seat 2 passes priority manually, turn advances to beginningOfCombat and Seat 1's skip clears.
    expect((await c2.emitAck('pass-priority')).ok).toBe(true)
    await c1.waitForSync((seats, turn) => turn?.step === 'beginningOfCombat' && seats[0].priorityPassTarget === null)
    expect(c1.getTurnState()?.prioritySeatId).toBe(1)
  })

  it('auto-passes when a player has no legal actions and supports opponent pass-until target (#363)', async () => {
    const c1 = await openTrackedClient()
    const c2 = await openTrackedClient()
    expect((await c1.emitAck('claim-seat', 1)).ok).toBe(true)
    expect((await c2.emitAck('claim-seat', 2)).ok).toBe(true)
    expect((await c1.emitAck('toggle-combat-rules', true)).ok).toBe(true)

    // Seat 2 has empty hand and no board -> auto-pass ON should immediately pass when Seat 1 passes Main 1
    expect((await c2.emitAck('set-auto-pass', { enabled: true })).ok).toBe(true)
    server.setTurnState({
      ...server.getTurnState(),
      turnNumber: 2,
      activeSeatId: 1,
      prioritySeatId: 1,
      step: 'precombatMain',
      mulliganWindowOpen: false,
      stack: [],
    })
    server.broadcastTable()

    expect((await c1.emitAck('pass-priority')).ok).toBe(true)
    await c1.waitForSync((_seats, turn) => turn?.step === 'beginningOfCombat' && turn?.prioritySeatId === 1)

    // Now give Seat 2 an untapped Mountain + Lightning Bolt in hand so Auto-Pass stops on Seat 2,
    // then set Seat 2's pass-until target to 'end' (End Step)!
    const mountain = cardByName('Mountain', 'm-s2', 2)
    const bolt = cardByName('Lightning Bolt', 'bolt-s2', 2)
    server.seats[1].battlefieldCards = [mountain]
    server.seats[1].handCards = [bolt]
    server.seats[1].handCount = 1
    server.broadcastTable()

    expect((await c2.emitAck('set-priority-pass-target', { targetPhase: 'end' })).ok).toBe(true)
    // Seat 1 skips to End as well so we advance through Combat -> Main 2 -> End Step
    expect((await c1.emitAck('set-priority-pass-target', { targetPhase: 'end' })).ok).toBe(true)

    await c1.waitForSync((_seats, turn) => turn?.step === 'endStep' && turn?.prioritySeatId === 1)
    // Seat 1 passes in End Step -> Seat 2 now receives priority in End Step AND DOES NOT AUTO-PASS (has Bolt + Mountain!)
    expect((await c1.emitAck('pass-priority')).ok).toBe(true)
    await c2.waitForSync((seats, turn) =>
      turn?.step === 'endStep'
      && turn?.prioritySeatId === 2
      && seats[1].priorityPassTarget === null)
    // Wait briefly to verify Seat 2 keeps priority in End Step (did not auto-pass past their Bolt)
    await new Promise((r) => setTimeout(r, 80))
    expect(c2.getTurnState()?.step).toBe('endStep')
    expect(c2.getTurnState()?.prioritySeatId).toBe(2)
  })
})
