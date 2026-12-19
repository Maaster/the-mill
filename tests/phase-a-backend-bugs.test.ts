import fs from 'node:fs'
import path from 'node:path'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { io as createClient, type Socket } from 'socket.io-client'
import '../server/engine/index.mjs'
import { createTableServer } from '../server.mjs'
import { refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { OBJECT_FILTER } from '../server/engine/filters.mjs'
import { probeJudgeAction } from '../server/judge/action-probe.mjs'
import { canViewerSeeLibraryTop, canViewerSeeLocatedCard, findCardInGame } from '../server/judge/visibility.mjs'
import { familyTable } from './support/family-table'
import { loadCommanderCardMap } from './support/game-fixtures'

type SeatView = Record<string, unknown> & {
  id: number
  handCards: Array<Record<string, unknown>>
  graveyardCards: Array<Record<string, unknown>>
  exileCards: Array<Record<string, unknown>>
}

type Ack = { ok: boolean; error?: string; [key: string]: unknown }

interface TrackedClient {
  socket: Socket
  getSeats: () => SeatView[]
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
  let gotTurn = false
  const waiters = new Set<() => void>()
  const notify = () => {
    for (const check of [...waiters]) check()
  }
  socket.on('table-state', (seats: SeatView[]) => {
    latestSeats = seats
    notify()
  })
  socket.on('turn-state', () => {
    gotTurn = true
    notify()
  })
  await new Promise<void>((resolve, reject) => {
    socket.once('connect', () => resolve())
    socket.once('connect_error', (err) => reject(err))
  })
  await new Promise<void>((resolve) => {
    if (latestSeats.length > 0 && gotTurn) return resolve()
    const check = () => {
      if (latestSeats.length > 0 && gotTurn) {
        waiters.delete(check)
        resolve()
      }
    }
    waiters.add(check)
  })
  return {
    socket,
    getSeats: () => latestSeats,
    emitAck: (event: string, ...args: unknown[]) => new Promise<Ack>((resolve) => {
      socket.emit(event, ...args, (response: Ack) => resolve(response))
    }),
    disconnect: () => socket.disconnect(),
  }
}

describe('Phase A (#390) — Section 1: Backend & Engine Bug Fixes', () => {
  let cards: Map<string, any>
  let server: Awaited<ReturnType<typeof createTableServer>>
  let serverUrl: string
  const openClients: TrackedClient[] = []

  const openTrackedClient = async () => {
    const client = await connectClient(serverUrl)
    openClients.push(client)
    return client
  }

  const cardByName = (name: string, id: string, ownerSeatId: number) => {
    const base = cards.get(name)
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
    cards = await loadCommanderCardMap([
      'Fiery Temper',
      'Street Wraith',
      'Grizzly Bears',
      'Lightning Bolt',
      'Lens of Clarity',
      'Crystal Skull, Isu Spyglass',
      'Drannith Magistrate',
      'Collector Ouphe',
      'Phyrexian Revoker',
      'Sol Ring',
      'Humility',
      'Forest',
    ])
    const byLowerName = new Map(
      [...cards.entries()].map(([name, card]) => [name.toLocaleLowerCase('en'), card]),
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

  describe('1. Un-nested socket.on("discard-card") in server.mjs', () => {
    it('discards a card on a fresh connection without prior cycling', async () => {
      const c1 = await openTrackedClient()
      expect((await c1.emitAck('claim-seat', 1)).ok).toBe(true)

      const temper = cardByName('Fiery Temper', 'temper-1', 1)
      server.seats[0].handCards = [temper]
      server.seats[0].handCount = 1
      server.broadcastTable()

      const res = await c1.emitAck('discard-card', { cardId: temper.id })
      expect(res.ok).toBe(true)
      expect(res.cardName).toBe('Fiery Temper')
      expect(server.seats[0].handCards).toHaveLength(0)
      expect(server.seats[0].pendingMadness?.card?.id).toBe(temper.id)
    })

    it('does not leak duplicate discard-card listeners after cycling', async () => {
      const c1 = await openTrackedClient()
      expect((await c1.emitAck('claim-seat', 1)).ok).toBe(true)
      expect((await c1.emitAck('toggle-combat-rules', true)).ok).toBe(true)

      server.setTurnState({
        ...server.getTurnState(),
        turnNumber: 1,
        activeSeatId: 1,
        prioritySeatId: 1,
        step: 'precombatMain',
        mulliganWindowOpen: false,
      })

      const wraith1 = cardByName('Street Wraith', 'wraith-1', 1)
      const wraith2 = cardByName('Street Wraith', 'wraith-2', 1)
      const temper = cardByName('Fiery Temper', 'temper-hand-2', 1)
      const forest1 = cardByName('Forest', 'deck-1', 1)
      const forest2 = cardByName('Forest', 'deck-2', 1)
      server.seats[0].handCards = [wraith1, wraith2, temper]
      server.seats[0].handCount = 3
      server.seats[0].mainDeck = [forest1, forest2]
      server.broadcastTable()

      const cyc1 = await c1.emitAck('cycle-card', { cardId: wraith1.id })
      expect(cyc1.ok).toBe(true)
      const cyc2 = await c1.emitAck('cycle-card', { cardId: wraith2.id })
      expect(cyc2.ok).toBe(true)

      // Count how many times the server invokes our discard-card ack callback.
      let ackCalls = 0
      const discardResult = await new Promise<Ack>((resolve) => {
        c1.socket.emit('discard-card', { cardId: temper.id }, (response: Ack) => {
          ackCalls += 1
          resolve(response)
        })
      })
      // Give any leaked duplicate listeners a tick to fire if they existed.
      await new Promise((r) => setTimeout(r, 50))

      expect(discardResult.ok).toBe(true)
      expect(ackCalls).toBe(1)
      expect(server.seats[0].pendingMadness?.card?.id).toBe(temper.id)
    })
  })

  describe('2. Deduplicated keys in OBJECT_FILTER_SHAPE (server/engine/filters.mjs)', () => {
    it('allows up to 12 entries in OBJECT_FILTER.anyOf (not overwritten by max: 8)', () => {
      const twelve = Array.from({ length: 12 }, () => ({ types: ['Creature'] }))
      const thirteen = Array.from({ length: 13 }, () => ({ types: ['Creature'] }))

      expect(OBJECT_FILTER.check({ anyOf: twelve }, 'filter')).toBeNull()
      expect(OBJECT_FILTER.check({ anyOf: thirteen }, 'filter')).not.toBeNull()
    })

    it('has no duplicate object-literal keys in OBJECT_FILTER_SHAPE', () => {
      const filtersPath = path.resolve(process.cwd(), 'server/engine/filters.mjs')
      const lines = fs.readFileSync(filtersPath, 'utf8').split(/\r?\n/)
      const start = lines.findIndex((line) => line.startsWith('const OBJECT_FILTER_SHAPE = object({'))
      const end = lines.findIndex((line, idx) => idx > start && line === '})')
      expect(start).toBeGreaterThan(-1)
      expect(end).toBeGreaterThan(start)

      const seen = new Map<string, number>()
      const duplicates: Array<{ key: string; firstLine: number; duplicateLine: number }> = []
      for (let i = start + 1; i < end; i += 1) {
        const match = lines[i].match(/^  ([A-Za-z0-9_]+):/)
        if (!match) continue
        const key = match[1]
        if (seen.has(key)) {
          duplicates.push({ key, firstLine: seen.get(key)!, duplicateLine: i + 1 })
        } else {
          seen.set(key, i + 1)
        }
      }
      expect(duplicates).toEqual([])
    })
  })

  describe('3. Judge visibility & ability-loss fixes (server/judge/)', () => {
    it('canViewerSeeLibraryTop checks topOfLibraryLook, Crystal Skull, and temporalAperturePermission (not seat.topOfLibraryLook)', () => {
      const game = familyTable(cards) as any
      game.state.turnNumber = 3
      const seat1 = game.seats[0]
      const topCard = cardByName('Lightning Bolt', 'top-1', 1)
      seat1.mainDeck = [topCard]

      // Non-existent legacy seat field must NOT grant visibility.
      seat1.topOfLibraryLook = true
      expect(canViewerSeeLibraryTop(game.seats, game.state, 1, seat1)).toBe(false)
      delete seat1.topOfLibraryLook

      // Battlefield permanent with topOfLibraryLook rule (Lens of Clarity) grants private visibility only.
      const lens = game.put(1, 'Lens of Clarity', 'lens-1')
      expect(canViewerSeeLibraryTop(game.seats, game.state, 1, seat1)).toBe(true)
      expect(canViewerSeeLibraryTop(game.seats, game.state, 2, seat1)).toBe(false)
      expect(canViewerSeeLibraryTop(game.seats, game.state, null, seat1)).toBe(false)
      seat1.battlefieldCards = seat1.battlefieldCards.filter((c: any) => c.id !== lens.id)

      // Crystal Skull, Isu Spyglass grants private visibility only.
      const skull = game.put(1, 'Crystal Skull, Isu Spyglass', 'skull-1')
      expect(canViewerSeeLibraryTop(game.seats, game.state, 1, seat1)).toBe(true)
      expect(canViewerSeeLibraryTop(game.seats, game.state, 2, seat1)).toBe(false)
      expect(canViewerSeeLibraryTop(game.seats, game.state, null, seat1)).toBe(false)
      seat1.battlefieldCards = seat1.battlefieldCards.filter((c: any) => c.id !== skull.id)

      // Temporal Aperture permission reveals the top card publicly when turnNumber & cardId match.
      seat1.temporalAperturePermission = { turnNumber: 3, cardId: topCard.id }
      expect(canViewerSeeLibraryTop(game.seats, game.state, 1, seat1)).toBe(true)
      expect(canViewerSeeLibraryTop(game.seats, game.state, 2, seat1)).toBe(true)
      expect(canViewerSeeLibraryTop(game.seats, game.state, null, seat1)).toBe(true)

      // Mismatched turnNumber or cardId does NOT reveal.
      seat1.temporalAperturePermission = { turnNumber: 2, cardId: topCard.id }
      expect(canViewerSeeLibraryTop(game.seats, game.state, 1, seat1)).toBe(false)
      seat1.temporalAperturePermission = { turnNumber: 3, cardId: 'other-card' }
      expect(canViewerSeeLibraryTop(game.seats, game.state, 1, seat1)).toBe(false)
    })

    it('findCardInGame locates phased-out cards in authoritative seat.phasedOutPermanentGroups', () => {
      const game = familyTable(cards) as any
      const faceUpPhased = cardByName('Grizzly Bears', 'phased-bears', 2)
      const faceDownPhased = { ...cardByName('Lightning Bolt', 'phased-morph', 2), isFlipped: true, isMorphedFaceDown: true }

      // Stored in seat 1's phasedOutPermanentGroups while controlled by seat 2.
      game.seats[0].phasedOutPermanentGroups = [
        {
          id: 'group-1',
          cards: [
            { card: faceUpPhased, controllerSeatId: 2 },
            { card: faceDownPhased, controllerSeatId: 2 },
          ],
        },
      ]

      const locatedUp = findCardInGame(game.seats, game.state, faceUpPhased.id)
      expect(locatedUp).not.toBeNull()
      expect(locatedUp?.zone).toBe('phasedOut')
      expect(locatedUp?.seat?.id).toBe(2)
      expect(locatedUp?.card?.id).toBe(faceUpPhased.id)
      expect(canViewerSeeLocatedCard(game.seats, game.state, null, locatedUp).visible).toBe(true)

      const locatedDown = findCardInGame(game.seats, game.state, faceDownPhased.id)
      expect(locatedDown).not.toBeNull()
      expect(locatedDown?.zone).toBe('phasedOut')
      expect(locatedDown?.seat?.id).toBe(2)
      // Face-down phased-out permanent is visible to its controller (seat 2), hidden from seat 1 and public scope.
      expect(canViewerSeeLocatedCard(game.seats, game.state, 2, locatedDown).visible).toBe(true)
      expect(canViewerSeeLocatedCard(game.seats, game.state, 1, locatedDown).visible).toBe(false)
      expect(canViewerSeeLocatedCard(game.seats, game.state, null, locatedDown).visible).toBe(false)
    })

    it('action-probe ignores static lock permanents that have lost all abilities', () => {
      const game = familyTable(cards) as any
      game.state.activeSeatId = 1
      game.state.prioritySeatId = 1
      game.state.step = 'precombatMain'

      const boltInExile = game.put(1, 'Lightning Bolt', 'exiled-bolt', 'exileCards')
      const solRing = game.put(1, 'Sol Ring', 'p1-sol-ring')
      game.put(2, 'Drannith Magistrate', 'p2-drannith')
      game.put(2, 'Collector Ouphe', 'p2-ouphe')
      const revoker = game.put(2, 'Phyrexian Revoker', 'p2-revoker')
      revoker.namedCard = 'Sol Ring'
      refreshBattlefieldRuleEffects(game.seats, game.state)

      // Before ability removal: all three locks are reported.
      const beforeExile = probeJudgeAction({
        seats: game.seats,
        turnState: game.state,
        viewerSeatId: 1,
        actorSeatId: 1,
        cardId: boltInExile.id,
        action: 'cast',
      })
      expect(beforeExile.blockers.some((b: any) => b.code === 'non_hand_cast_lock')).toBe(true)

      const beforeRing = probeJudgeAction({
        seats: game.seats,
        turnState: game.state,
        viewerSeatId: 1,
        actorSeatId: 1,
        cardId: solRing.id,
        action: 'activate',
      })
      expect(beforeRing.blockers.some((b: any) => b.code === 'artifact_activation_lock')).toBe(true)
      expect(beforeRing.blockers.some((b: any) => b.code === 'named_card_activation_lock')).toBe(true)

      // Humility strips abilities from all three creature lock permanents.
      game.put(1, 'Humility', 'p1-humility')
      refreshBattlefieldRuleEffects(game.seats, game.state)

      const afterExile = probeJudgeAction({
        seats: game.seats,
        turnState: game.state,
        viewerSeatId: 1,
        actorSeatId: 1,
        cardId: boltInExile.id,
        action: 'cast',
      })
      expect(afterExile.blockers.some((b: any) => b.code === 'non_hand_cast_lock')).toBe(false)

      const afterRing = probeJudgeAction({
        seats: game.seats,
        turnState: game.state,
        viewerSeatId: 1,
        actorSeatId: 1,
        cardId: solRing.id,
        action: 'activate',
      })
      expect(afterRing.blockers.some((b: any) => b.code === 'artifact_activation_lock')).toBe(false)
      expect(afterRing.blockers.some((b: any) => b.code === 'named_card_activation_lock')).toBe(false)
    })
  })
})
