import { afterEach, describe, expect, it } from 'vitest'
import { io as createClient } from 'socket.io-client'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { BACKEND_VERSION, createTableServer } from '../server.mjs'
import { getStartGameReadiness, lockInOpeningHand, startGame } from '../server/engine/pregame.mjs'

function makeDeck(count: number) {
  return Array.from({ length: count }, (_, i) => ({
    name: `Forest ${i + 1}`,
    type_line: 'Basic Land — Forest',
    imageUrl: 'https://cards.scryfall.io/grid/forest.webp',
    scryfall_uri: 'https://scryfall.com/card/lea/294/forest',
  }))
}

describe('Start game pregame flow, SemVer endpoint, and Card Lookup play-card fix', () => {
  const servers: Array<Awaited<ReturnType<typeof createTableServer>>> = []
  const clients: Array<ReturnType<typeof createClient>> = []

  afterEach(async () => {
    while (clients.length > 0) clients.pop()!.disconnect()
    while (servers.length > 0) await servers.pop()!.close()
  })

  it('requires commander, 99 cards (or 98 with partner), and empty play area, then deals 7 and transitions via lock-in', () => {
    const commander = {
      id: 'cmd-1',
      name: 'Omnath, Locus of Mana',
      type_line: 'Legendary Creature — Elemental',
      imageUrl: 'https://cards.scryfall.io/grid/omnath.webp',
    }
    const seats = [
      {
        id: 1,
        resumeToken: 'tok-1',
        playerName: 'Alice',
        isEliminated: false,
        commanderCard: commander,
        partnerCommanderCard: null,
        mainDeck: makeDeck(99),
        handCards: [],
        handCount: 0,
        battlefieldCards: [] as any[],
        graveyardCards: [],
        graveyardCount: 0,
        exileCards: [],
        exileCount: 0,
        phasedOutPermanentGroups: [],
      },
      {
        id: 2,
        resumeToken: 'tok-2',
        playerName: 'Bob',
        isEliminated: false,
        commanderCard: { ...commander, id: 'cmd-2' },
        partnerCommanderCard: null,
        mainDeck: makeDeck(98), // 1 card short!
        handCards: [],
        handCount: 0,
        battlefieldCards: [],
        graveyardCards: [],
        graveyardCount: 0,
        exileCards: [],
        exileCount: 0,
        phasedOutPermanentGroups: [],
      },
    ]

    const baseTurn = { turnNumber: 0, activeSeatId: null, gameStarted: false, rulesEnabled: false }
    expect(getStartGameReadiness(seats, baseTurn).canStart).toBe(false)

    // Add 99th card for Bob -> ready!
    seats[1].mainDeck.push(...makeDeck(1))
    expect(getStartGameReadiness(seats, baseTurn)).toEqual({ canStart: true, reason: null })

    // Card on battlefield blocks starting.
    seats[0].battlefieldCards.push({ id: 'sol-1', name: 'Sol Ring', type_line: 'Artifact' })
    expect(getStartGameReadiness(seats, baseTurn).canStart).toBe(false)
    seats[0].battlefieldCards.pop()

    const started = startGame(seats, baseTurn, { startingSeatId: 1 })
    expect(started.ok).toBe(true)
    expect(started.turnState.gameStarted).toBe(true)
    expect(started.turnState.rulesEnabled).toBe(true)
    expect(started.turnState.mulliganWindowOpen).toBe(true)
    expect(seats[0].handCards).toHaveLength(7)
    expect(seats[0].mainDeck).toHaveLength(92)
    expect(seats[1].handCards).toHaveLength(7)
    expect(seats[1].mainDeck).toHaveLength(92)

    // Both players lock in -> Turn 1 starts cleanly!
    const lock1 = lockInOpeningHand(seats, started.turnState, 1)
    expect(lock1.ok).toBe(true)
    expect(lock1.allLockedIn).toBe(false)

    const lock2 = lockInOpeningHand(seats, lock1.turnState, 2)
    expect(lock2.ok).toBe(true)
    expect(lock2.allLockedIn).toBe(true)
    expect(lock2.turnState.turnNumber).toBe(1)
    expect(lock2.turnState.mulliganWindowOpen).toBe(false)
  })

  it('serves SemVer on /api/version + server-version and accepts play-card payloads with backImageUrl: null', async () => {
    const pkg = JSON.parse(readFileSync('package.json', 'utf8'))
    expect(BACKEND_VERSION).toBe(pkg.version)

    const server = await createTableServer({
      port: 0,
      host: '127.0.0.1',
      testMode: true,
      cardCatalog: {
        getStatus: () => ({ ready: true, count: 1 }),
        isImporting: () => false,
        findPlayableCardByName: (name: string) => name === 'Sol Ring'
          ? {
            name: 'Sol Ring',
            type_line: 'Artifact',
            mana_cost: '{1}',
            cmc: 1,
            oracle_text: '{T}: Add {C}{C}.',
            keywords: [],
            colors: [],
            imageUrl: 'https://cards.scryfall.io/grid/front/a/5/a582a225-07f9-4770-885b-bfa99290c049.webp',
            backImageUrl: null,
            scryfall_uri: 'https://scryfall.com/card/sld/2587/sol-ring?utm_source=api',
          }
          : null,
        findSupplementalCards: () => [],
        getCreatureTypes: () => [],
      },
    })
    servers.push(server)
    const port = await server.listen(0, '127.0.0.1')

    const versionRes = await fetch(`http://127.0.0.1:${port}/api/version`)
    expect(versionRes.status).toBe(200)
    expect(await versionRes.json()).toEqual({ backendVersion: pkg.version })

    const client = createClient(`http://127.0.0.1:${port}`, { transports: ['websocket'] })
    clients.push(client)
    const serverVersion = await new Promise<{ backendVersion: string }>((resolve) => {
      client.once('server-version', resolve)
    })
    expect(serverVersion.backendVersion).toBe(pkg.version)

    await new Promise((resolve) => client.emit('claim-seat', 1, resolve))

    const playResult = await new Promise<{ ok: boolean; error?: string }>((resolve) => {
      client.emit('play-card', {
        name: 'Sol Ring',
        type_line: 'Artifact',
        keywords: [],
        keywordValues: {},
        scryfall_uri: 'https://scryfall.com/card/sld/2587/sol-ring?utm_source=api',
        imageUrl: 'https://cards.scryfall.io/grid/front/a/5/a582a225-07f9-4770-885b-bfa99290c049.webp',
        backImageUrl: null,
        cmc: 1,
        mana_cost: '{1}',
        tags: ['Artifact'],
        tokens: [],
      }, resolve)
    })

    expect(playResult).toEqual({ ok: true })
    expect(server.seats[0].battlefieldCards).toHaveLength(1)
    expect(server.seats[0].battlefieldCards[0].name).toBe('Sol Ring')
  })

  it('passPriority does not crash when top of stack pauses for a library search choice (no stateBasedActions)', async () => {
    const cardsByName = new Map<string, Record<string, unknown>>([
      ['Rampant Growth', {
        name: 'Rampant Growth',
        type_line: 'Sorcery',
        mana_cost: '{1}{G}',
        cmc: 2,
        oracle_text: 'Search your library for a basic land card, put that card onto the battlefield tapped, then shuffle.',
        colors: ['G'],
        keywords: [],
        imageUrl: 'https://cards.scryfall.io/grid/rampant.webp',
        scryfall_uri: 'https://scryfall.com/card/m12/190/rampant-growth',
      }],
      ['Forest', {
        name: 'Forest',
        type_line: 'Basic Land — Forest',
        mana_cost: '',
        cmc: 0,
        oracle_text: '({T}: Add {G}.)',
        colors: [],
        keywords: [],
        produced_mana: ['G'],
        imageUrl: 'https://cards.scryfall.io/grid/forest.webp',
        scryfall_uri: 'https://scryfall.com/card/lea/294/forest',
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
        getCreatureTypes: () => [],
      },
    })
    servers.push(server)
    const port = await server.listen(0, '127.0.0.1')

    const client = createClient(`http://127.0.0.1:${port}`, { transports: ['websocket'] })
    clients.push(client)
    await new Promise((resolve) => client.emit('claim-seat', 1, resolve))

    await fetch(`http://127.0.0.1:${port}/api/test/seed-state`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        seats: [{
          id: 1,
          occupied: true,
          playerName: 'Alice',
          manaCounters: { green: 2 },
          handCards: [{ id: 'rg-1', name: 'Rampant Growth' }],
          mainDeck: ['Forest'],
        }],
        turnState: {
          turnNumber: 1,
          activeSeatId: 1,
          prioritySeatId: 1,
          rulesEnabled: true,
          step: 'precombatMain',
          stack: [],
        },
      }),
    })

    const castRes = await new Promise<{ ok: boolean; error?: string }>((resolve) => {
      client.emit('cast-rule-spell', { cardId: 'rg-1', options: {} }, resolve)
    })
    expect(castRes.ok).toBe(true)

    const passRes = await new Promise<{ ok: boolean; error?: string }>((resolve) => {
      client.emit('pass-priority', resolve)
    })
    expect(passRes.ok).toBe(true)
    expect(server.seats[0].pendingLandcycling || server.getTurnState().pendingKeywordChoice).toBeTruthy()
  })

  it('serves index.html with no-store Cache-Control and hashed assets as immutable', async () => {
    const tempDir = mkdtempSync(join(tmpdir(), 'mtg-static-cache-'))
    try {
      mkdirSync(join(tempDir, 'assets'), { recursive: true })
      writeFileSync(join(tempDir, 'index.html'), '<!doctype html><html><body>ok</body></html>')
      writeFileSync(join(tempDir, 'assets', 'app-abc123.js'), 'console.log("ok")')

      const server = await createTableServer({
        port: 0,
        host: '127.0.0.1',
        testMode: true,
        staticDir: tempDir,
        cardCatalog: {
          getStatus: () => ({ ready: true, count: 0 }),
          isImporting: () => false,
          findPlayableCardByName: () => null,
          findSupplementalCards: () => [],
          getCreatureTypes: () => [],
        },
      })
      servers.push(server)
      const port = await server.listen(0, '127.0.0.1')

      const htmlRes = await fetch(`http://127.0.0.1:${port}/`)
      expect(htmlRes.status).toBe(200)
      expect(htmlRes.headers.get('cache-control')).toBe('no-cache, no-store, must-revalidate')

      const assetRes = await fetch(`http://127.0.0.1:${port}/assets/app-abc123.js`)
      expect(assetRes.status).toBe(200)
      expect(assetRes.headers.get('cache-control')).toBe('public, max-age=31536000, immutable')
    } finally {
      rmSync(tempDir, { recursive: true, force: true })
    }
  })
})
