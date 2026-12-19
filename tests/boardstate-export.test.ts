import { afterEach, describe, expect, it } from 'vitest'
import { createTableServer } from '../server.mjs'
import {
  BOARDSTATE_EXPORT_FORMAT,
  BOARDSTATE_EXPORT_SCHEMA_VERSION,
  buildBoardstateExport,
} from '../server/table/boardstate-export.mjs'

describe('Boardstate export for debugging (#381)', () => {
  const servers: Array<Awaited<ReturnType<typeof createTableServer>>> = []

  afterEach(async () => {
    while (servers.length > 0) {
      await servers.pop()!.close()
    }
  })

  function createMockCatalog() {
    const cardsByName = new Map<string, Record<string, unknown>>([
      ['Grizzly Bears', {
        name: 'Grizzly Bears',
        type_line: 'Creature — Bear',
        mana_cost: '{1}{G}',
        cmc: 2,
        power: '2',
        toughness: '2',
        oracle_text: '',
        colors: ['G'],
        imageUrl: 'https://cards.scryfall.io/grid/bears.webp',
      }],
      ['Lightning Bolt', {
        name: 'Lightning Bolt',
        type_line: 'Instant',
        mana_cost: '{R}',
        cmc: 1,
        oracle_text: 'Lightning Bolt deals 3 damage to any target.',
        colors: ['R'],
        imageUrl: 'https://cards.scryfall.io/grid/bolt.webp',
      }],
      ['Forest', {
        name: 'Forest',
        type_line: 'Basic Land — Forest',
        mana_cost: '',
        cmc: 0,
        oracle_text: '({T}: Add {G}.)',
        produced_mana: ['G'],
        imageUrl: 'https://cards.scryfall.io/grid/forest.webp',
      }],
    ])
    return {
      getStatus: () => ({ ready: true, count: cardsByName.size }),
      isImporting: () => false,
      findPlayableCardByName: (name: string) => cardsByName.get(name) ?? null,
      findSupplementalCards: () => [],
      getCreatureTypes: () => ['Bear'],
    }
  }

  it('serves GET /api/boardstate/export even when testMode is disabled, with optional attachment download', async () => {
    const server = await createTableServer({
      port: 0,
      host: '127.0.0.1',
      persistState: false,
      loadSavedTableState: false,
      loadSavedDecksFromDisk: false,
      testMode: false,
      cardCatalog: createMockCatalog(),
    })
    servers.push(server)
    const port = await server.listen(0, '127.0.0.1')

    const res = await fetch(`http://127.0.0.1:${port}/api/boardstate/export?frontendVersion=0.23.0`)
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toContain('application/json')
    expect(res.headers.get('cache-control')).toBe('no-store')
    const filename = res.headers.get('x-boardstate-filename')
    expect(filename).toMatch(/^mtg-boardstate-t0-.*\.json$/)
    expect(res.headers.get('content-disposition')).toBeNull()

    const data = await res.json()
    expect(data.format).toBe(BOARDSTATE_EXPORT_FORMAT)
    expect(data.schemaVersion).toBe(BOARDSTATE_EXPORT_SCHEMA_VERSION)
    expect(data.versions.frontend).toBe('0.23.0')
    expect(typeof data.versions.backend).toBe('string')
    expect(Array.isArray(data.seats)).toBe(true)
    expect(data.seats).toHaveLength(4)

    const downloadRes = await fetch(`http://127.0.0.1:${port}/api/boardstate/export?download=1`)
    expect(downloadRes.status).toBe(200)
    expect(downloadRes.headers.get('content-disposition')).toMatch(/^attachment; filename="mtg-boardstate-t0-.*\.json"$/)
  })

  it('exports full boardstate, strips session secrets, computes derived battlefield diagnostics, and round-trips via seed-state', async () => {
    const catalog = createMockCatalog()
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
            poisonCounters: 2,
            battlefieldCards: [
              { id: 'bear-1', name: 'Grizzly Bears', plusOneCounters: 1, rotation: 90 },
              { id: 'forest-1', name: 'Forest' },
            ],
            handCards: [{ id: 'bolt-1', name: 'Lightning Bolt' }],
            graveyardCards: ['Forest'],
          },
          {
            id: 2,
            occupied: true,
            playerName: 'Bob',
            lifeTotal: 28,
            mainDeck: ['Forest', 'Grizzly Bears'],
          },
        ],
        turnState: {
          turnNumber: 4,
          activeSeatId: 1,
          prioritySeatId: 1,
          step: 'precombatMain',
          rulesEnabled: true,
          gameStarted: true,
          mulliganWindowOpen: false,
        },
        gameLog: [
          { message: 'Alice cast Grizzly Bears.', kind: 'card', turnNumber: 2 },
        ],
      }),
    })
    expect(seedRes.status).toBe(200)

    const exportRes = await fetch(`http://127.0.0.1:${port}/api/boardstate/export?frontendVersion=0.23.0`)
    expect(exportRes.status).toBe(200)
    expect(exportRes.headers.get('x-boardstate-filename')).toMatch(/^mtg-boardstate-t4-.*\.json$/)

    const exported = await exportRes.json()
    expect(exported.summary.turnNumber).toBe(4)
    expect(exported.summary.step).toBe('precombatMain')
    expect(exported.summary.rulesEnabled).toBe(true)
    expect(exported.summary.seats[0]).toMatchObject({
      id: 1,
      playerName: 'Alice',
      occupied: true,
      lifeTotal: 34,
      poisonCounters: 2,
      counts: {
        library: 0,
        hand: 1,
        battlefield: 2,
        graveyard: 1,
        exile: 0,
        sideboard: 0,
      },
    })

    // Session secrets must be stripped
    for (const seat of exported.seats) {
      expect(seat.resumeToken).toBeUndefined()
      expect(seat.ownerSocketId).toBeUndefined()
      expect(typeof seat.occupied).toBe('boolean')
      expect(typeof seat.connected).toBe('boolean')
    }

    // Derived battlefield diagnostics include Grizzly Bears with +1/+1 counter applied (3/3)
    const derivedBear = exported.derived.battlefield.find((c: { cardId: string }) => c.cardId === 'bear-1')
    expect(derivedBear).toBeDefined()
    expect(derivedBear.name).toBe('Grizzly Bears')
    expect(derivedBear.tapped).toBe(true)
    expect(derivedBear.power).toBe(3)
    expect(derivedBear.toughness).toBe(3)

    // Game log included
    expect(exported.gameLog.some((e: { message: string }) => e.message === 'Alice cast Grizzly Bears.')).toBe(true)

    // seedStatePayload can be replayed into a fresh server
    const replayServer = await createTableServer({
      port: 0,
      host: '127.0.0.1',
      persistState: false,
      loadSavedTableState: false,
      loadSavedDecksFromDisk: false,
      testMode: true,
      cardCatalog: catalog,
    })
    servers.push(replayServer)
    const replayPort = await replayServer.listen(0, '127.0.0.1')

    const replayRes = await fetch(`http://127.0.0.1:${replayPort}/api/test/seed-state`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(exported.seedStatePayload),
    })
    expect(replayRes.status).toBe(200)

    const reExported = await (await fetch(`http://127.0.0.1:${replayPort}/api/boardstate/export`)).json()
    expect(reExported.summary.turnNumber).toBe(4)
    expect(reExported.summary.seats[0].lifeTotal).toBe(34)
    expect(reExported.summary.seats[0].counts.battlefield).toBe(2)
    expect(reExported.summary.seats[0].counts.hand).toBe(1)
    expect(reExported.summary.seats[1].counts.library).toBe(2)
  })

  it('handles circular references, Set, Map, and BigInt safely without crashing', () => {
    const circular: Record<string, unknown> = { label: 'broken' }
    circular.self = circular
    const fakeCtx = {
      backendVersion: '0.23.0',
      seats: [
        {
          id: 1,
          ownerSocketId: 'secret-socket-id',
          resumeToken: 'secret-resume-token',
          playerName: 'Tester',
          lifeTotal: 40,
          battlefieldCards: [],
          handCards: [],
          graveyardCards: [],
          exileCards: [],
          mainDeck: [],
          sideboardCards: [],
        },
      ],
      getTurnState: () => ({
        turnNumber: 1,
        rulesEnabled: true,
        debugSet: new Set(['a', 'b']),
        debugMap: new Map([['k', 42n]]),
        circular,
      }),
      log: { gameLog: [] },
    }

    const result = buildBoardstateExport(fakeCtx)
    expect(() => JSON.stringify(result)).not.toThrow()
    expect(result.seats[0].resumeToken).toBeUndefined()
    expect(result.seats[0].ownerSocketId).toBeUndefined()
    expect(result.seats[0].occupied).toBe(true)
    expect(result.seats[0].connected).toBe(true)
    expect(result.turnState.debugSet).toEqual(['a', 'b'])
    expect(result.turnState.debugMap).toEqual({ k: '42' })
    expect(result.turnState.circular.self).toBe('[Circular]')
  })

  it('rejects POST /api/test/import-boardstate with 404 when testMode is disabled', async () => {
    const server = await createTableServer({
      port: 0,
      host: '127.0.0.1',
      persistState: false,
      loadSavedTableState: false,
      loadSavedDecksFromDisk: false,
      testMode: false,
      cardCatalog: createMockCatalog(),
    })
    servers.push(server)
    const port = await server.listen(0, '127.0.0.1')

    const res = await fetch(`http://127.0.0.1:${port}/api/test/import-boardstate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ seats: [] }),
    })
    expect(res.status).toBe(404)
  })

  it('losslessly round-trips specialized seat, card, and turnState fields via POST /api/test/import-boardstate', async () => {
    const catalog = createMockCatalog()
    const targetServer = await createTableServer({
      port: 0,
      host: '127.0.0.1',
      persistState: false,
      loadSavedTableState: false,
      loadSavedDecksFromDisk: false,
      testMode: true,
      cardCatalog: catalog,
    })
    servers.push(targetServer)
    const targetPort = await targetServer.listen(0, '127.0.0.1')

    // Invalid payload returns 400
    const badRes = await fetch(`http://127.0.0.1:${targetPort}/api/test/import-boardstate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ notSeats: true }),
    })
    expect(badRes.status).toBe(400)

    const syntheticExport = {
      format: BOARDSTATE_EXPORT_FORMAT,
      schemaVersion: BOARDSTATE_EXPORT_SCHEMA_VERSION,
      exportedAt: '2026-12-17T14:00:00.000Z',
      versions: { backend: '0.23.0', frontend: '0.23.0' },
      seats: [
        {
          id: 1,
          occupied: true,
          connected: true,
          ownerSocketId: 'injected-socket-id',
          resumeToken: 'injected-resume-token',
          playerName: 'Alice',
          lifeTotal: 27,
          experienceCounters: 3,
          radCounters: 2,
          restrictedManaCounters: { creatureOnly: { green: 2 } },
          endOfTurnManaCounters: { white: 0, blue: 1, black: 0, red: 0, green: 0, colorless: 0 },
          pendingRulesChoice: {
            kind: 'effect-decision',
            decisionId: 'dec-42',
            prompt: 'Choose a mode',
          },
          partnerCommanderCard: {
            id: 'partner-1',
            name: 'Grizzly Bears',
            type_line: 'Creature — Bear',
            isCommander: true,
          },
          battlefieldCards: [
            {
              id: 'cloaked-1',
              name: 'Grizzly Bears',
              type_line: 'Creature — Bear',
              power: '2',
              toughness: '2',
              isFlipped: true,
              isCloakedFaceDown: true,
              loreCounters: 2,
              rotation: 90,
              x: 30,
              y: 40,
            },
            {
              id: 'forest-1',
              name: 'Forest',
              type_line: 'Basic Land — Forest',
              x: 50,
              y: 40,
            },
          ],
          handCards: [],
          graveyardCards: [],
          exileCards: [
            {
              id: 'exiled-1',
              name: 'Lightning Bolt',
              type_line: 'Instant',
              exiledWithCardId: 'cloaked-1',
            },
          ],
          mainDeck: [],
          sideboardCards: [],
        },
        {
          id: 2,
          occupied: true,
          playerName: 'Bob',
          lifeTotal: 31,
          battlefieldCards: [],
          handCards: [],
          graveyardCards: [],
          exileCards: [],
          mainDeck: [],
          sideboardCards: [],
        },
      ],
      turnState: {
        turnNumber: 6,
        activeSeatId: 1,
        prioritySeatId: 1,
        step: 'declareAttackers',
        rulesEnabled: true,
        gameStarted: true,
        mulliganWindowOpen: false,
        delayedTriggers: [
          { id: 'dt-1', triggerWhen: 'endStep', controllerSeatId: 1, label: 'Delayed test trigger' },
        ],
      },
      gameLog: [
        { message: 'Alice cloaked a card.', kind: 'card', turnNumber: 5 },
      ],
    }

    const importRes = await fetch(`http://127.0.0.1:${targetPort}/api/test/import-boardstate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(syntheticExport),
    })
    expect(importRes.status).toBe(200)
    const importBody = await importRes.json()
    expect(importBody).toMatchObject({
      ok: true,
      turnNumber: 6,
      seatCount: 4,
      importedFormat: BOARDSTATE_EXPORT_FORMAT,
      schemaVersion: BOARDSTATE_EXPORT_SCHEMA_VERSION,
    })

    // Re-export and verify every specialized field survived losslessly
    const reExported = await (await fetch(`http://127.0.0.1:${targetPort}/api/boardstate/export`)).json()
    expect(reExported.summary.turnNumber).toBe(6)
    expect(reExported.summary.step).toBe('declareAttackers')
    expect(reExported.summary.seats[0].hasPendingChoice).toBe(true)

    const seat1 = reExported.seats[0]
    expect(seat1.occupied).toBe(true)
    expect(seat1.connected).toBe(false)
    expect(seat1.ownerSocketId).toBeUndefined()
    expect(seat1.resumeToken).toBeUndefined()
    expect(seat1.experienceCounters).toBe(3)
    expect(seat1.radCounters).toBe(2)
    expect(seat1.restrictedManaCounters).toEqual({ creatureOnly: { green: 2 } })
    expect(seat1.endOfTurnManaCounters.blue).toBe(1)
    expect(seat1.pendingRulesChoice).toMatchObject({ decisionId: 'dec-42', prompt: 'Choose a mode' })
    expect(seat1.partnerCommanderCard?.id).toBe('partner-1')

    const cloaked = seat1.battlefieldCards.find((c: { id: string }) => c.id === 'cloaked-1')
    expect(cloaked).toMatchObject({
      isFlipped: true,
      isCloakedFaceDown: true,
      loreCounters: 2,
      rotation: 90,
    })
    const forest = seat1.battlefieldCards.find((c: { id: string }) => c.id === 'forest-1')
    expect(forest.produced_mana).toEqual(['G'])

    const exiled = seat1.exileCards.find((c: { id: string }) => c.id === 'exiled-1')
    expect(exiled.exiledWithCardId).toBe('cloaked-1')

    expect(reExported.turnState.delayedTriggers).toEqual([
      { id: 'dt-1', triggerWhen: 'endStep', controllerSeatId: 1, label: 'Delayed test trigger' },
    ])
    expect(reExported.gameLog.some((e: { message: string }) => e.message === 'Alice cloaked a card.')).toBe(true)
  })

  it('scrubs effectContinuation.pending, turnState.pendingKeywordChoice, and turnState.pendingProcedure on export', () => {
    const secretCard = {
      id: 'lib-hidden-1',
      catalogId: 'cat-hidden-1',
      name: 'Black Lotus',
      type_line: 'Artifact',
      oracle_text: '{T}, Sacrifice Black Lotus: Add three mana of any one color.',
    }
    const fakeCtx = {
      backendVersion: '0.23.0',
      seats: [
        {
          id: 1,
          ownerSocketId: 'sock-1',
          resumeToken: 'tok-1',
          playerName: 'Alice',
          lifeTotal: 40,
          battlefieldCards: [],
          handCards: [],
          graveyardCards: [],
          exileCards: [],
          mainDeck: [secretCard],
          sideboardCards: [],
        },
      ],
      getTurnState: () => ({
        turnNumber: 2,
        rulesEnabled: true,
        stack: [
          {
            id: 'stack-cont-pending',
            kind: 'spell',
            label: 'Brainstorm',
            controllerSeatId: 1,
            instructions: [
              {
                type: 'effectProgram',
                effectContinuation: {
                  pending: {
                    type: 'chooseObjects',
                    options: [{ id: 'lib-hidden-1', label: 'Black Lotus' }],
                    cards: [secretCard],
                  },
                },
              },
            ],
          },
        ],
        pendingKeywordChoice: {
          id: 'pkc-1',
          chooserSeatId: 1,
          secret: true,
          decision: {
            type: 'chooseOption',
            options: [{ value: 'lib-hidden-1', label: 'Black Lotus' }],
          },
        },
        pendingProcedure: {
          id: 'proc-1',
          kind: 'manaAbility',
          controllerSeatId: 1,
          label: 'Cast offer procedure',
          cardSnapshot: {
            ...secretCard,
            id: 'fd-snap-1',
            name: 'Secret Morph Snapshot',
            isFlipped: true,
            isMorphedFaceDown: true,
          },
          continuation: {
            pending: {
              type: 'castOffer',
              options: [
                {
                  id: 'lib-hidden-1',
                  label: 'Black Lotus',
                  spellCard: secretCard,
                },
              ],
              cards: [secretCard],
            },
            bindings: {
              looked: [secretCard],
              secretName: 'Black Lotus',
            },
            frames: [],
          },
          manaAbilityResume: {
            actorSeatId: 1,
            cardName: 'Black Lotus',
            priorEvents: [],
            savedOuter: {
              prioritySeatId: 1,
              passedPrioritySeatIds: [],
              pendingKeywordChoice: {
                id: 'outer-pkc',
                chooserSeatId: 1,
                decision: {
                  type: 'chooseObjects',
                  options: [{ id: 'lib-hidden-1', label: 'Black Lotus' }],
                  cards: [secretCard],
                },
              },
              pendingProcedure: {
                id: 'outer-proc',
                kind: 'effect',
                controllerSeatId: 1,
                label: 'Outer procedure',
                continuation: {
                  pending: {
                    type: 'chooseObjects',
                    options: [{ id: 'lib-hidden-1', label: 'Black Lotus' }],
                    cards: [secretCard],
                  },
                  bindings: { saved: [secretCard] },
                  frames: [],
                },
              },
            },
          },
        },
      }),
      log: { gameLog: [] },
    }

    const exported = buildBoardstateExport(fakeCtx)
    const json = JSON.stringify(exported)

    // effectContinuation.pending scrubbed
    const contPending = exported.turnState.stack[0].instructions[0].effectContinuation.pending
    expect(contPending.options[0].label).toBe('Hidden card')
    expect(contPending.cards[0].catalogId).toBe('cat-hidden-1')
    expect(contPending.cards[0].name).toBeUndefined()

    // turnState.pendingKeywordChoice secret redacted
    expect(exported.turnState.pendingKeywordChoice).toEqual({
      id: 'pkc-1',
      secret: true,
      redacted: true,
    })

    // turnState.pendingProcedure real engine shape scrubbed (continuation, cardSnapshot, spellCard, manaAbilityResume.savedOuter)
    const proc = exported.turnState.pendingProcedure
    expect(proc.cardSnapshot.name).toBeUndefined()
    expect(proc.continuation.pending.options[0].label).toBe('Hidden card')
    expect(proc.continuation.pending.options[0].spellCard.catalogId).toBe('cat-hidden-1')
    expect(proc.continuation.pending.options[0].spellCard.name).toBeUndefined()
    expect(proc.continuation.pending.cards[0].catalogId).toBe('cat-hidden-1')
    expect(proc.continuation.pending.cards[0].name).toBeUndefined()
    expect(proc.continuation.bindings.looked[0].name).toBeUndefined()
    expect(proc.continuation.bindings.secretName).toBe('Hidden card')
    expect(proc.manaAbilityResume.cardName).toBe('Hidden card')
    expect(proc.manaAbilityResume.savedOuter.pendingKeywordChoice.decision.options[0].label).toBe('Hidden card')
    expect(proc.manaAbilityResume.savedOuter.pendingProcedure.continuation.pending.options[0].label).toBe('Hidden card')
    expect(proc.manaAbilityResume.savedOuter.pendingProcedure.continuation.bindings.saved[0].name).toBeUndefined()

    expect(json).not.toContain('Black Lotus')
    expect(json).not.toContain('Secret Morph Snapshot')
  })

  it('redacts printed typeLine, power, toughness, keywords, and colors for manually flipped battlefield permanents in derived diagnostics', () => {
    const manualFlip = {
      id: 'manual-flip-1',
      ownerSeatId: 1,
      catalogId: 'cat-manual-1',
      name: 'Aurelia, the Warleader',
      type_line: 'Legendary Creature — Angel',
      power: '3',
      toughness: '4',
      keywords: ['Flying', 'Vigilance', 'Haste'],
      colors: ['R', 'W'],
      isFlipped: true,
    }
    const fakeCtx = {
      tableId: 'manual-flip-table',
      tableName: 'Manual Flip Table',
      tableMode: 'commander',
      cardCatalog: { getCardByName: () => null },
      seats: [
        {
          id: 1,
          resumeToken: 'tok-1',
          ownerSocketId: 'sock-1',
          playerName: 'Alice',
          lifeTotal: 40,
          handCards: [],
          battlefieldCards: [manualFlip],
          graveyardCards: [],
          exileCards: [],
          mainDeck: [],
          sideboardCards: [],
        },
      ],
      getTurnState: () => ({
        turnNumber: 2,
        rulesEnabled: true,
        stack: [],
        continuousEffects: [],
      }),
      log: { gameLog: [] },
    }

    const exported = buildBoardstateExport(fakeCtx)
    const derivedBf = exported.derived.battlefield[0]
    expect(derivedBf.name).toBe('Face-down permanent')
    expect(derivedBf.printedName).toBe('Face-down permanent')
    expect(derivedBf.faceDown).toBe(true)
    expect(derivedBf.typeLine).toBe('Creature')
    expect(derivedBf.power).toBeUndefined()
    expect(derivedBf.toughness).toBeUndefined()
    expect(derivedBf.keywords).toEqual([])
    expect(derivedBf.colors).toEqual([])
    expect(JSON.stringify(exported)).not.toContain('Aurelia')
    expect(JSON.stringify(exported)).not.toContain('Angel')
    expect(JSON.stringify(exported)).not.toContain('Vigilance')
  })
})
