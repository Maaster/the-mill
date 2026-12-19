import { afterEach, describe, expect, it } from 'vitest'
import { createTableServer } from '../server.mjs'

describe('Remediation B (#404): hidden-zone catalogId export & lossless #383-#401 import', () => {
  const servers: Array<Awaited<ReturnType<typeof createTableServer>>> = []

  afterEach(async () => {
    while (servers.length > 0) {
      await servers.pop()!.close()
    }
  })

  function createCatalogWithIds() {
    const cards = [
      {
        id: '11111111-1111-4111-8111-111111111111',
        name: 'Secret Counterspell',
        type_line: 'Instant',
        mana_cost: '{U}{U}',
        cmc: 2,
        oracle_text: 'Counter target spell.',
        colors: ['U'],
        scryfall_uri: 'https://scryfall.com/card/test/1/secret-counterspell',
        imageUrl: 'https://cards.scryfall.io/normal/secret-counterspell.jpg',
      },
      {
        id: '22222222-2222-4222-8222-222222222222',
        name: 'Hidden Library Dragon',
        type_line: 'Creature — Dragon',
        mana_cost: '{4}{R}{R}',
        cmc: 6,
        power: '5',
        toughness: '5',
        oracle_text: 'Flying',
        keywords: ['Flying'],
        colors: ['R'],
        scryfall_uri: 'https://scryfall.com/card/test/2/hidden-library-dragon',
        imageUrl: 'https://cards.scryfall.io/normal/hidden-library-dragon.jpg',
      },
      {
        id: '33333333-3333-4333-8333-333333333333',
        name: 'Secret Sideboard Wish',
        type_line: 'Sorcery',
        mana_cost: '{1}{G}',
        cmc: 2,
        oracle_text: 'Reveal a card you own from outside the game.',
        colors: ['G'],
        scryfall_uri: 'https://scryfall.com/card/test/3/secret-sideboard-wish',
        imageUrl: 'https://cards.scryfall.io/normal/secret-sideboard-wish.jpg',
      },
      {
        id: '44444444-4444-4444-8444-444444444444',
        name: 'Hidden Morph Demon',
        type_line: 'Creature — Demon',
        mana_cost: '{3}{B}{B}',
        cmc: 5,
        power: '6',
        toughness: '6',
        oracle_text: 'Morph {2}{B}',
        colors: ['B'],
        scryfall_uri: 'https://scryfall.com/card/test/4/hidden-morph-demon',
        imageUrl: 'https://cards.scryfall.io/normal/hidden-morph-demon.jpg',
      },
      {
        id: '55555555-5555-4555-8555-555555555555',
        name: 'Krosa',
        type_line: 'Plane — Dominaria',
        mana_cost: '',
        cmc: 0,
        oracle_text: 'All creatures get +2/+2.',
        colors: [],
        scryfall_uri: 'https://scryfall.com/card/opca/44/krosa',
        imageUrl: 'https://cards.scryfall.io/normal/krosa.jpg',
      },
      {
        id: '66666666-6666-4666-8666-666666666666',
        name: 'Secret Planar Destination',
        type_line: 'Plane — Zendikar',
        mana_cost: '',
        cmc: 0,
        oracle_text: 'Whenever a land enters, draw a card.',
        colors: [],
        scryfall_uri: 'https://scryfall.com/card/opca/99/secret-planar-destination',
        imageUrl: 'https://cards.scryfall.io/normal/secret-planar-destination.jpg',
      },
      {
        id: '77777777-7777-4777-8777-777777777777',
        name: 'Public Grizzly Bears',
        type_line: 'Creature — Bear',
        mana_cost: '{1}{G}',
        cmc: 2,
        power: '2',
        toughness: '2',
        oracle_text: '',
        colors: ['G'],
        scryfall_uri: 'https://scryfall.com/card/test/7/public-grizzly-bears',
        imageUrl: 'https://cards.scryfall.io/normal/public-grizzly-bears.jpg',
      },
    ]
    const byName = new Map(cards.map((c) => [c.name, c]))
    const byId = new Map(cards.map((c) => [c.id, c]))
    return {
      getStatus: () => ({ ready: true, count: cards.length }),
      isImporting: () => false,
      findPlayableCardByName: (name: string) => byName.get(name) ?? null,
      findCardById: (id: string) => byId.get(id) ?? null,
      findSupplementalCards: () => [],
      findPlanarCards: () => [],
      getCreatureTypes: () => ['Bear', 'Dragon', 'Demon'],
    }
  }

  it('scrubs all human-readable hidden-zone card details, emits multiplayer export notice, and losslessly re-hydrates on import', async () => {
    const catalog = createCatalogWithIds()
    const server = await createTableServer({
      port: 0,
      host: '127.0.0.1',
      persistState: false,
      loadSavedTableState: false,
      loadSavedDecksFromDisk: false,
      testMode: true,
      cardCatalog: catalog,
    })
    servers.push(server)
    const port = await server.listen(0, '127.0.0.1')
    const baseUrl = `http://127.0.0.1:${port}`

    const seedRes = await fetch(`${baseUrl}/api/test/seed-state`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        seats: [
          {
            id: 1,
            occupied: true,
            playerName: 'Alice',
            ticketCounters: 4,
            stickerSheets: ['Eldrazi Guacamole Tightrope'],
            crankSprocket: 2,
            lastAttractionRoll: { turnNumber: 2, result: 6, visitedCardIds: ['attr-bf'] },
            commanderCard: { id: 'cmd-1', name: 'Public Grizzly Bears', isCommander: true },
            partnerCommanderCard: { id: 'pcmd-1', name: 'Public Grizzly Bears', isCommander: true },
            handCards: [{ id: 'h-1', name: 'Secret Counterspell' }],
            mainDeck: [{ id: 'd-1', name: 'Hidden Library Dragon' }],
            sideboardCards: [{ id: 'sb-1', name: 'Secret Sideboard Wish' }],
            attractionPile: [{ id: 'ap-1', name: 'Ferris Wheel', type_line: 'Artifact — Attraction', attractionLights: [4, 6] }],
            junkyardCards: [{ id: 'jy-1', name: 'Drop Tower', type_line: 'Artifact — Attraction' }],
            contraptionPile: [{ id: 'cp-1', name: 'Auto-Key', type_line: 'Artifact — Contraption' }],
            scrapyardCards: [{ id: 'sy-1', name: 'Boomflinger', type_line: 'Artifact — Contraption' }],
            battlefieldCards: [
              { id: 'pub-1', name: 'Public Grizzly Bears', stickers: [{ id: 'st-1', sheetName: 'Eldrazi Guacamole Tightrope', kind: 'pt', text: '5/1', cost: 2, timestamp: 1, power: 5, toughness: 1 }] },
              { id: 'fd-1', name: 'Hidden Morph Demon', isFlipped: true, isMorphedFaceDown: true },
            ],
            exileCards: [
              { id: 'ex-fd', name: 'Secret Counterspell', exiledFaceDown: true },
            ],
          },
          {
            id: 2,
            occupied: true,
            playerName: 'Bob',
            mainDeck: [{ id: 'd-2', name: 'Hidden Library Dragon' }],
          },
        ],
        turnState: {
          rulesEnabled: true,
          gameStarted: true,
          gameOver: false,
          turnNumber: 3,
          activeSeatId: 1,
          prioritySeatId: 1,
          step: 'precombatMain',
          planechaseEnabled: true,
          planechaseSharedDeck: true,
          planarControllerSeatId: 1,
          planarDieRollsThisTurn: 1,
          activePlanes: [{ id: 'pl-1', catalogId: '55555555-5555-4555-8555-555555555555', name: 'Krosa', type_line: 'Plane — Dominaria', oracle_text: 'All creatures get +2/+2.' }],
          planarDeck: [{ id: 'pl-2', catalogId: '66666666-6666-4666-8666-666666666666', name: 'Secret Planar Destination', type_line: 'Plane — Zendikar', oracle_text: 'Whenever a land enters, draw a card.' }],
        },
      }),
    })
    expect(seedRes.status).toBe(200)

    const exportRes = await fetch(`${baseUrl}/api/boardstate/export`)
    expect(exportRes.status).toBe(200)
    const exportedText = await exportRes.text()
    const exported = JSON.parse(exportedText)

    // Hidden-zone card names, oracle texts, and Scryfall URL slugs must NOT appear anywhere in the exported JSON
    for (const secret of [
      'Secret Counterspell',
      'secret-counterspell',
      'Counter target spell.',
      'Hidden Library Dragon',
      'hidden-library-dragon',
      'Secret Sideboard Wish',
      'secret-sideboard-wish',
      'Hidden Morph Demon',
      'hidden-morph-demon',
      'Secret Planar Destination',
      'secret-planar-destination',
      'Ferris Wheel',
      'Auto-Key',
    ]) {
      expect(exportedText).not.toContain(secret)
    }

    // Public zones & diagnostics remain human-readable
    expect(exportedText).toContain('Public Grizzly Bears')
    expect(exportedText).toContain('Krosa')
    expect(exportedText).toContain('Drop Tower')
    expect(exportedText).toContain('Boomflinger')

    // Multiplayer export log notice was emitted
    expect(exported.gameLog.some((e: any) => e.message === 'A debug boardstate snapshot was exported.')).toBe(true)

    // Verify hidden cards carry catalogId UUIDs
    const expSeat1 = exported.seats.find((s: any) => s.id === 1)
    expect(expSeat1.handCards[0].catalogId).toBe('11111111-1111-4111-8111-111111111111')
    expect(expSeat1.mainDeck[0].catalogId).toBe('22222222-2222-4222-8222-222222222222')
    expect(expSeat1.sideboardCards[0].catalogId).toBe('33333333-3333-4333-8333-333333333333')
    expect(exported.turnState.planarDeck[0].catalogId).toBe('66666666-6666-4666-8666-666666666666')
    expect(exported.seedStatePayload.seats[0].partnerCommanderCard?.id).toBe('pcmd-1')

    // Import into a fresh server and verify 100% lossless re-hydration
    const server2 = await createTableServer({
      port: 0,
      host: '127.0.0.1',
      persistState: false,
      loadSavedTableState: false,
      loadSavedDecksFromDisk: false,
      testMode: true,
      cardCatalog: catalog,
    })
    servers.push(server2)
    const port2 = await server2.listen(0, '127.0.0.1')
    const baseUrl2 = `http://127.0.0.1:${port2}`

    const importRes = await fetch(`${baseUrl2}/api/test/import-boardstate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(exported),
    })
    expect(importRes.status).toBe(200)

    const importedSeat1 = server2.seats.find((s: any) => s.id === 1)
    expect(importedSeat1.handCards[0].name).toBe('Secret Counterspell')
    expect(importedSeat1.handCards[0].oracle_text).toBe('Counter target spell.')
    expect(importedSeat1.mainDeck[0].name).toBe('Hidden Library Dragon')
    expect(importedSeat1.deckCount).toBe(1)
    expect(importedSeat1.battlefieldCount).toBe(2)
    expect(importedSeat1.sideboardCards[0].name).toBe('Secret Sideboard Wish')
    expect(importedSeat1.attractionPile[0].name).toBe('Ferris Wheel')
    expect(importedSeat1.contraptionPile[0].name).toBe('Auto-Key')
    expect(importedSeat1.partnerCommanderCard?.id).toBe('pcmd-1')
    expect(importedSeat1.ticketCounters).toBe(4)
    expect(importedSeat1.crankSprocket).toBe(2)
    expect(importedSeat1.battlefieldCards.find((c: any) => c.id === 'fd-1').name).toBe('Hidden Morph Demon')
    expect(server2.getTurnState().planarDeck[0].name).toBe('Secret Planar Destination')
  })

  it('scrubs hidden-card names inside mid-decision pendingInspection and stack effectContinuation options (#404 follow-up)', async () => {
    const { buildBoardstateExport } = await import('../server/table/boardstate-export.mjs')
    const secretCard = { id: 'lib-secret-1', catalogId: 'cat-lib-1', name: 'Secret Scry Card', oracle_text: 'Hidden text' }
    const seats = [
      {
        id: 1,
        playerName: 'Alice',
        resumeToken: 'r1',
        handCards: [],
        mainDeck: [secretCard],
        battlefieldCards: [],
        graveyardCards: [],
        exileCards: [],
        sideboardCards: [],
        pendingInspection: { mode: 'scry', cards: [secretCard] },
      },
    ]
    const turnState = {
      turnNumber: 2,
      stack: [
        {
          id: 'stk-1',
          kind: 'spell',
          controllerSeatId: 1,
          effectContinuation: {
            decision: {
              type: 'chooseOption',
              chooserSeatId: 1,
              options: [{ value: 'lib-secret-1', cardId: 'lib-secret-1', label: 'Put Secret Scry Card on top', name: 'Secret Scry Card' }],
            },
          },
        },
      ],
    }
    const exported = buildBoardstateExport({ seats, turnState, log: { gameLog: [] }, backendVersion: '0.29.8' })
    const serialized = JSON.stringify(exported)
    expect(serialized).not.toContain('Secret Scry Card')
    expect(exported.seats[0].pendingInspection.cards[0].hidden).toBe(true)
    expect(exported.turnState.stack[0].effectContinuation.decision.options[0].label).toBe('Hidden card')
  })
})
