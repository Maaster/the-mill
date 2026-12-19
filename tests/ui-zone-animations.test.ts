import { describe, expect, it } from 'vitest'
import type { RulesStackObject, SeatSnapshot } from '../src/models.ts'
import { captureZoneSnapshot, detectZoneTransitions } from '../src/ui/zone-animations.ts'

function makeSeat(id: number, overrides: Partial<SeatSnapshot> = {}): SeatSnapshot {
  return {
    id,
    occupied: true,
    playerName: `Player ${id}`,
    isMine: id === 1,
    isEliminated: false,
    deckCount: 50,
    handCount: 0,
    handCards: [],
    graveyardCount: 0,
    graveyardCards: [],
    exileCount: 0,
    exileCards: [],
    sideboard: [],
    sideboardCount: 0,
    sideboardCards: [],
    battlefieldCards: [],
    fetchableBasicLands: [],
    pendingDiscover: null,
    pendingCascade: null,
    pendingMadness: null,
    pendingLandcycling: null,
    pendingRulesChoice: null,
    attractionPile: [],
    contraptionPile: [],
    commanderCard: null,
    companionCard: null,
    commanderCount: 0,
    partnerCount: 0,
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
    commanderDamage: {},
    lifeTotal: 40,
    poisonCounters: 0,
    energyCounters: 0,
    hasCityBlessing: false,
    speed: 0,
    ...overrides,
  }
}

describe('zone-animations (#345 Zone-change Transitions)', () => {
  it('detects Hand -> Stack -> Graveyard and Battlefield -> Graveyard transitions', () => {
    const bolt = {
      id: 'bolt-1',
      name: 'Lightning Bolt',
      type_line: 'Instant',
      scryfall_uri: 'https://scryfall.com/card/bolt',
      imageUrl: 'https://cards.scryfall.io/grid/bolt.webp',
    }
    const bear = {
      id: 'bear-1',
      name: 'Grizzly Bears',
      type_line: 'Creature — Bear',
      scryfall_uri: 'https://scryfall.com/card/bear',
      imageUrl: 'https://cards.scryfall.io/grid/bear.webp',
      x: 40,
      y: 50,
    }

    const seatsBefore = [
      makeSeat(1, { handCards: [bolt], handCount: 1 }),
      makeSeat(2, { battlefieldCards: [bear] }),
    ]
    const snap1 = captureZoneSnapshot(seatsBefore, [])

    const stackCast: RulesStackObject[] = [
      {
        id: 'stack-1',
        kind: 'spell',
        label: 'Lightning Bolt',
        controllerSeatId: 1,
        sourceCardId: 'bolt-1',
        cardSnapshot: bolt,
        targets: [{ cardId: 'bear-1' }],
        instructions: [],
      },
    ]
    const seatsCast = [
      makeSeat(1, { handCards: [], handCount: 0 }),
      makeSeat(2, { battlefieldCards: [bear] }),
    ]
    const snap2 = captureZoneSnapshot(seatsCast, stackCast)
    const castTransitions = detectZoneTransitions(snap1, snap2, seatsBefore, seatsCast)
    expect(castTransitions).toEqual([
      expect.objectContaining({
        cardId: 'bolt-1',
        fromZone: 'hand',
        toZone: 'stack',
      }),
    ])

    const seatsResolved = [
      makeSeat(1, { graveyardCards: [bolt], graveyardCount: 1 }),
      makeSeat(2, { battlefieldCards: [], graveyardCards: [bear], graveyardCount: 1 }),
    ]
    const snap3 = captureZoneSnapshot(seatsResolved, [])
    const resolveTransitions = detectZoneTransitions(snap2, snap3, seatsCast, seatsResolved)
    expect(resolveTransitions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ cardId: 'bolt-1', fromZone: 'stack', toZone: 'graveyard' }),
        expect.objectContaining({ cardId: 'bear-1', fromZone: 'battlefield', toZone: 'graveyard' }),
      ]),
    )
  })

  it('detects Library -> Hand draws for both self and hidden opponent hands', () => {
    const card = {
      id: 'drawn-1',
      name: 'Forest',
      type_line: 'Basic Land — Forest',
      scryfall_uri: 'https://scryfall.com/card/forest',
      imageUrl: 'https://cards.scryfall.io/grid/forest.webp',
    }
    const prevSeats = [
      makeSeat(1, { deckCount: 50, handCount: 0, handCards: [] }),
      makeSeat(2, { isMine: false, deckCount: 50, handCount: 3 }),
    ]
    const nextSeats = [
      makeSeat(1, { deckCount: 49, handCount: 1, handCards: [card] }),
      makeSeat(2, { isMine: false, deckCount: 49, handCount: 4 }),
    ]
    const prevSnap = captureZoneSnapshot(prevSeats, [])
    const nextSnap = captureZoneSnapshot(nextSeats, [])
    const transitions = detectZoneTransitions(prevSnap, nextSnap, prevSeats, nextSeats)

    expect(transitions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ cardId: 'drawn-1', fromZone: 'library', toZone: 'hand', toSeatId: 1 }),
        expect.objectContaining({ fromZone: 'library', toZone: 'hand', toSeatId: 2, isFaceDown: true }),
      ]),
    )
  })

  it('suppresses mass transitions (e.g. full board reset or bulk deck swap)', () => {
    const manyCards = Array.from({ length: 30 }, (_, i) => ({
      id: `c-${i}`,
      name: `Card ${i}`,
      type_line: 'Artifact',
      scryfall_uri: `https://scryfall.com/card/c-${i}`,
      imageUrl: 'https://cards.scryfall.io/grid/c.webp',
      x: 50,
      y: 50,
    }))
    const prevSeats = [makeSeat(1, { battlefieldCards: manyCards })]
    const nextSeats = [makeSeat(1, { graveyardCards: manyCards, graveyardCount: 30 })]
    const transitions = detectZoneTransitions(
      captureZoneSnapshot(prevSeats, []),
      captureZoneSnapshot(nextSeats, []),
      prevSeats,
      nextSeats,
    )
    expect(transitions).toEqual([])
  })
})
