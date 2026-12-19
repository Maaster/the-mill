import { afterEach, describe, expect, it } from 'vitest'
import { createTableServer } from '../server.mjs'

describe('TEST_MODE server seeding endpoints (#346)', () => {
  const servers: Array<Awaited<ReturnType<typeof createTableServer>>> = []

  afterEach(async () => {
    while (servers.length > 0) {
      await servers.pop()!.close()
    }
  })

  it('returns 404 for /api/test/* when testMode is disabled', async () => {
    const server = await createTableServer({
      port: 0,
      host: '127.0.0.1',
      persistState: false,
      loadSavedTableState: false,
      loadSavedDecksFromDisk: false,
      testMode: false,
      cardCatalog: {
        getStatus: () => ({ ready: false, count: 0 }),
        isImporting: () => false,
        findPlayableCardByName: () => null,
        findSupplementalCards: () => [],
        getCreatureTypes: () => [],
      },
    })
    servers.push(server)
    const port = await server.listen(0, '127.0.0.1')

    const res = await fetch(`http://127.0.0.1:${port}/api/test/reset`, { method: 'POST' })
    expect(res.status).toBe(404)
  })

  it('seeds seats, hydrated cards, stack, and turnState when testMode is enabled', async () => {
    const cardsByName = new Map<string, Record<string, unknown>>([
      ['Lightning Bolt', {
        name: 'Lightning Bolt',
        type_line: 'Instant',
        mana_cost: '{R}',
        cmc: 1,
        oracle_text: 'Lightning Bolt deals 3 damage to any target.',
        colors: ['R'],
        imageUrl: 'https://cards.scryfall.io/grid/bolt.webp',
      }],
      ['Mountain', {
        name: 'Mountain',
        type_line: 'Basic Land — Mountain',
        mana_cost: '',
        cmc: 0,
        oracle_text: '({T}: Add {R}.)',
        produced_mana: ['R'],
        imageUrl: 'https://cards.scryfall.io/grid/mountain.webp',
      }],
      ['Ragavan, Nimble Pilferer', {
        name: 'Ragavan, Nimble Pilferer',
        type_line: 'Legendary Creature — Monkey Pirate',
        mana_cost: '{R}',
        cmc: 1,
        power: '2',
        toughness: '1',
        oracle_text: '',
        imageUrl: 'https://cards.scryfall.io/grid/ragavan.webp',
      }],
      ['Grizzly Bears', {
        name: 'Grizzly Bears',
        type_line: 'Creature — Bear',
        mana_cost: '{1}{G}',
        cmc: 2,
        power: '2',
        toughness: '2',
        oracle_text: '',
        imageUrl: 'https://cards.scryfall.io/grid/bears.webp',
      }],
    ])
    const server = await createTableServer({
      port: 0,
      host: '127.0.0.1',
      testMode: true,
      cardCatalog: {
        getStatus: () => ({ ready: true, count: cardsByName.size }),
        isImporting: () => false,
        findPlayableCardByName: (name: string) => cardsByName.get(name) ?? null,
        findSupplementalCards: () => [],
        getCreatureTypes: () => ['Bear', 'Monkey', 'Pirate'],
      },
    })
    servers.push(server)
    const port = await server.listen(0, '127.0.0.1')

    const seedRes = await fetch(`http://127.0.0.1:${port}/api/test/seed-state`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        seats: [
          {
            id: 1,
            occupied: true,
            playerName: 'Alice',
            lifeTotal: 34,
            manaCounters: { red: 2 },
            handCards: ['Lightning Bolt'],
            battlefieldCards: ['Mountain'],
            commanderCard: 'Ragavan, Nimble Pilferer',
          },
          {
            id: 2,
            occupied: true,
            playerName: 'Bob',
            lifeTotal: 28,
            battlefieldCards: ['Grizzly Bears'],
          },
        ],
        turnState: {
          turnNumber: 3,
          activeSeatId: 1,
          prioritySeatId: 1,
          rulesEnabled: true,
          step: 'precombatMain',
        },
      }),
    })
    expect(seedRes.status).toBe(200)
    expect(server.seats[0].playerName).toBe('Alice')
    expect(server.seats[0].lifeTotal).toBe(34)
    expect(server.seats[0].handCards[0].name).toBe('Lightning Bolt')
    expect(server.seats[0].battlefieldCards[0].name).toBe('Mountain')
    expect(server.seats[0].commanderCard?.name).toBe('Ragavan, Nimble Pilferer')
    expect(server.seats[1].battlefieldCards[0].name).toBe('Grizzly Bears')
    expect(server.getTurnState().step).toBe('precombatMain')

    const resetRes = await fetch(`http://127.0.0.1:${port}/api/test/reset`, { method: 'POST' })
    expect(resetRes.status).toBe(200)
    expect(server.seats[0].battlefieldCards).toHaveLength(0)
    expect(server.getTurnState().turnNumber).toBe(0)
  })
})
