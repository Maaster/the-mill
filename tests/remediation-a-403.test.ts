import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { io as createSocketClient, type Socket } from 'socket.io-client'
import { createTableServer } from '../server.mjs'
import { getStoredCardSurfaces } from '../server/card-scripts/generated/index.mjs'
import { ensureSeatAttractionDeck } from '../server/engine/attractions.mjs'
import { ensureSeatContraptionDeck } from '../server/engine/contraptions.mjs'
import { performRollToVisitAttractions, ferrisWheelPhaseOut } from '../server/engine/ops/attractions.mjs'
import { beginSubgame, finishSubgame } from '../server/engine/subgames.mjs'
import { getPlayerStatics, refreshBattlefieldRuleEffects } from '../server/card-rules/statics.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { advanceTurnWithCombat } from '../server/combat-rules.mjs'
import { untapSeat } from '../server/combat-rules/untap-and-cleanup.mjs'
import { loadTableState, loadTurnState, saveTableState } from '../server/table/table-store.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'

function makeSeat(id: number, overrides: Record<string, unknown> = {}): any {
  return {
    id,
    resumeToken: `token-${id}`,
    playerName: `Player ${id}`,
    isEliminated: false,
    lifeTotal: 40,
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
    endOfTurnManaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
    snowManaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
    restrictedManaCounters: {},
    landManaProvenance: [],
    mainDeck: [],
    handCards: [],
    handCount: 0,
    battlefieldCards: [],
    battlefieldCount: 0,
    graveyardCards: [],
    graveyardCount: 0,
    exileCards: [],
    exileCount: 0,
    phasedOutPermanentGroups: [],
    ...overrides,
  }
}

describe('Remediation A (#403): P0 socket crashes, supplemental metadata, Planechase statics, Subgames/Ferris Wheel & persistence', () => {
  const servers: Array<Awaited<ReturnType<typeof createTableServer>>> = []
  const sockets: Socket[] = []
  const tempDirs: string[] = []

  afterEach(async () => {
    while (sockets.length > 0) sockets.pop()!.disconnect()
    while (servers.length > 0) await servers.pop()!.close()
    while (tempDirs.length > 0) rmSync(tempDirs.pop()!, { recursive: true, force: true })
  })

  it('handles roll-planar-die (free {0} and auto-tap paid {1}) and concede-subgame over live Socket.IO with zero crashes', async () => {
    const mockCatalog = {
      getStatus: () => ({ ready: true, count: 2 }),
      isImporting: () => false,
      findPlayableCardByName: (name: string) => name === 'Forest'
        ? { id: 'cat-forest', name: 'Forest', type_line: 'Basic Land — Forest', oracle_text: '({T}: Add {G}.)', produced_mana: ['G'] }
        : { id: 'cat-island', name: 'Island', type_line: 'Basic Land — Island', oracle_text: '({T}: Add {U}.)', produced_mana: ['U'] },
      findSupplementalCards: () => [],
      findPlanarCards: () => [],
      getCreatureTypes: () => ['Bear'],
    }
    const server = await createTableServer({
      port: 0,
      host: '127.0.0.1',
      persistState: false,
      loadSavedTableState: false,
      loadSavedDecksFromDisk: false,
      testMode: true,
      cardCatalog: mockCatalog,
    })
    servers.push(server)
    const port = await server.listen(0, '127.0.0.1')
    const baseUrl = `http://127.0.0.1:${port}`

    const s1 = createSocketClient(baseUrl, { transports: ['websocket'] })
    const s2 = createSocketClient(baseUrl, { transports: ['websocket'] })
    sockets.push(s1, s2)
    await Promise.all([
      new Promise<void>((resolve) => s1.once('connect', () => resolve())),
      new Promise<void>((resolve) => s2.once('connect', () => resolve())),
    ])

    const emitAck = (sock: Socket, event: string, ...args: unknown[]) =>
      new Promise<any>((resolve) => sock.emit(event, ...args, resolve))

    const claim1 = await emitAck(s1, 'claim-seat', { seatId: 1, playerName: 'Alice' })
    const claim2 = await emitAck(s2, 'claim-seat', { seatId: 2, playerName: 'Bob' })
    expect(claim1.ok).toBe(true)
    expect(claim2.ok).toBe(true)

    // Seed Planechase game with an untapped Forest on seat 1 for the second ({1}) roll
    const seedRes = await fetch(`${baseUrl}/api/test/seed-state`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        preserveClaims: true,
        seats: [
          {
            id: 1,
            battlefieldCards: [{ id: 'forest-1', name: 'Forest', type_line: 'Basic Land — Forest', oracle_text: '({T}: Add {G}.)', produced_mana: ['G'], rotation: 0 }],
            mainDeck: Array.from({ length: 12 }, (_, i) => ({ id: `a-${i}`, name: 'Forest', type_line: 'Basic Land — Forest' })),
          },
          {
            id: 2,
            mainDeck: Array.from({ length: 12 }, (_, i) => ({ id: `b-${i}`, name: 'Island', type_line: 'Basic Land — Island' })),
          },
        ],
        turnState: {
          rulesEnabled: true,
          gameStarted: true,
          turnNumber: 1,
          activeSeatId: 1,
          prioritySeatId: 1,
          step: 'precombatMain',
          planechaseEnabled: true,
          planechaseSharedDeck: true,
          planarControllerSeatId: 1,
          planarDieRollsThisTurn: 0,
          activePlanes: [{ id: 'plane-krosa', name: 'Krosa', type_line: 'Plane — Dominaria', oracle_text: 'All creatures get +2/+2.\nWhenever chaos ensues, you may add {W}{U}{B}{R}{G}.' }],
          planarDeck: [{ id: 'plane-gavony', name: 'Gavony', type_line: 'Plane — Innistrad', oracle_text: 'All creatures have vigilance.\nWhenever chaos ensues, creatures you control are indestructible this turn.' }],
        },
      }),
    })
    expect(seedRes.status).toBe(200)

    // First roll is free ({0})
    const firstRoll = await emitAck(s1, 'roll-planar-die')
    expect(firstRoll.ok).toBe(true)
    expect(['planeswalk', 'chaos', 'blank']).toContain(firstRoll.face)

    // Second roll costs {1} and must auto-tap the untapped Forest (when stack is empty)
    const stateBeforeSecond = await (await fetch(`${baseUrl}/api/boardstate/export`)).json()
    if ((stateBeforeSecond.turnState.stack ?? []).length === 0) {
      const secondRoll = await emitAck(s1, 'roll-planar-die')
      expect(secondRoll.ok).toBe(true)
      const afterSecond = await (await fetch(`${baseUrl}/api/boardstate/export`)).json()
      const seat1 = afterSecond.seats.find((s: any) => s.id === 1)
      const forest = seat1.battlefieldCards.find((c: any) => c.id === 'forest-1')
      expect(forest.rotation).toBe(90)
    }

    // Start a subgame and concede it over live Socket.IO
    const subgameSeed = await fetch(`${baseUrl}/api/test/seed-state`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        preserveClaims: true,
        seats: [
          { id: 1, mainDeck: Array.from({ length: 10 }, (_, i) => ({ id: `sa-${i}`, name: 'Forest', type_line: 'Basic Land — Forest' })) },
          { id: 2, mainDeck: Array.from({ length: 10 }, (_, i) => ({ id: `sb-${i}`, name: 'Island', type_line: 'Basic Land — Island' })) },
        ],
        turnState: {
          rulesEnabled: true,
          gameStarted: true,
          turnNumber: 1,
          activeSeatId: 1,
          prioritySeatId: 1,
          step: 'precombatMain',
          subgameStack: [{
            id: 'sg-1',
            variant: 'shahrazad',
            sourceName: 'Shahrazad',
            startingLife: 40,
            depth: 1,
            participantSeatIds: [1, 2],
            parentSeats: [
              makeSeat(1, { lifeTotal: 40, mainDeck: [{ id: 'orig-1', name: 'Forest', type_line: 'Basic Land — Forest' }] }),
              makeSeat(2, { lifeTotal: 40, mainDeck: [{ id: 'orig-2', name: 'Island', type_line: 'Basic Land — Island' }] }),
            ],
            parentTurnState: { rulesEnabled: true, turnNumber: 2, activeSeatId: 1, prioritySeatId: 1, step: 'precombatMain', stack: [] },
          }],
        },
      }),
    })
    expect(subgameSeed.status).toBe(200)

    const concedeRes = await emitAck(s1, 'concede-subgame')
    expect(concedeRes.ok).toBe(true)
    expect(concedeRes.finished).toBe(true)
  })

  it('auto-seeds Attractions and Contraptions with canonical oracle_text & art so stored card definitions resolve', () => {
    const seat = makeSeat(0)
    const attractions = ensureSeatAttractionDeck(seat)
    expect(attractions.length).toBe(10)
    for (const card of attractions) {
      expect(card.oracle_text.length).toBeGreaterThan(0)
      expect(card.imageUrl.length).toBeGreaterThan(0)
      expect(card.catalogId).toBeTruthy()
      expect(getStoredCardSurfaces(card)).not.toBeNull()
    }

    const contraptions = ensureSeatContraptionDeck(seat)
    expect(contraptions.length).toBe(15)
    for (const card of contraptions) {
      expect(card.oracle_text.length).toBeGreaterThan(0)
      expect(card.imageUrl.length).toBeGreaterThan(0)
      expect(card.catalogId).toBeTruthy()
      expect(getStoredCardSurfaces(card)).not.toBeNull()
    }
  })

  it('applies activePlanes static abilities continuously and resets planar controller/rolls at turn start (CR 901.6)', () => {
    const bear = { id: 'bear-1', name: 'Grizzly Bears', type_line: 'Creature — Bear', power: '2', toughness: '2', oracle_text: '', colors: ['G'], ownerSeatId: 0, controllerSeatId: 0 }
    const s0 = makeSeat(0, { battlefieldCards: [bear] })
    const s1 = makeSeat(1)
    const seats = [s0, s1]
    const krosa = { id: 'plane-krosa', name: 'Krosa', type_line: 'Plane — Dominaria', oracle_text: 'All creatures get +2/+2.\nWhenever chaos ensues, you may add {W}{U}{B}{R}{G}.' }
    const naya = { id: 'plane-naya', name: 'Naya', type_line: 'Plane — Alara', oracle_text: 'You may play any number of lands on each of your turns.\nWhenever chaos ensues, target red, green, or white creature you control gets +1/+1 until end of turn for each land you control.' }

    const turnState: any = {
      ...createRulesRuntimeState(),
      rulesEnabled: true,
      turnNumber: 1,
      activeSeatId: 0,
      prioritySeatId: 0,
      step: 'precombatMain',
      planechaseEnabled: true,
      planechaseSharedDeck: true,
      planarControllerSeatId: 0,
      planarDieRollsThisTurn: 2,
      activePlanes: [krosa],
      planarDeck: [naya],
    }

    refreshBattlefieldRuleEffects(seats, turnState)
    const derivedKrosa = deriveCardCharacteristics(bear, turnState.continuousEffects, seats, turnState)
    expect(derivedKrosa.power).toBe(4)
    expect(derivedKrosa.toughness).toBe(4)

    // Switch active plane to Naya -> Krosa +2/+2 disappears, Naya unlimitedLandPlays activates
    turnState.activePlanes = [naya]
    refreshBattlefieldRuleEffects(seats, turnState)
    const derivedNaya = deriveCardCharacteristics(bear, turnState.continuousEffects, seats, turnState)
    expect(derivedNaya.power).toBe(2)
    expect(getPlayerStatics(seats, turnState, 0).unlimitedLandPlays).toBe(true)

    // Turn advance transfers planarControllerSeatId to seat 1 and resets planarDieRollsThisTurn to 0 before untap
    const nextTurn = advanceTurnWithCombat(seats, turnState)
    expect(nextTurn.activeSeatId).toBe(1)
    expect(nextTurn.planarControllerSeatId).toBe(1)
    expect(nextTurn.planarDieRollsThisTurn).toBe(0)
    expect(nextTurn.planechaseEnabled).toBe(true)
    expect(nextTurn.activePlanes.length).toBe(1)
  })

  it('uses standard phasedOutPermanentGroups wrapper schema for Ferris Wheel and keeps it phased out across untap', () => {
    const bear = { id: 'bear-fw', name: 'Grizzly Bears', type_line: 'Creature — Bear', power: '2', toughness: '2', ownerSeatId: 1, controllerSeatId: 1 }
    const s0 = makeSeat(0, { battlefieldCards: [{ id: 'fw-1', name: 'Ferris Wheel', type_line: 'Artifact — Attraction', attractionLights: [4, 6], ownerSeatId: 0, controllerSeatId: 0 }] })
    const s1 = makeSeat(1, { battlefieldCards: [bear], battlefieldCount: 1 })
    const seats = [s0, s1]
    const turnState: any = { ...createRulesRuntimeState(), turnNumber: 1, activeSeatId: 0, forcedDieRolls: [2] }
    const events: any[] = []

    ferrisWheelPhaseOut.execute(
      { seats, turnState, events, bindings: {}, stackObject: { controllerSeatId: 0, sourceCardId: 'fw-1' } },
      { op: 'ferrisWheelPhaseOut', objects: { card: 'bear-fw' } },
      {},
    )
    expect(s1.battlefieldCards.length).toBe(0)
    expect(s1.phasedOutPermanentGroups.length).toBe(1)
    expect(s1.phasedOutPermanentGroups[0].id).toBe('bear-fw')
    expect(s1.phasedOutPermanentGroups[0].cards[0]).toMatchObject({ controllerSeatId: 1, battlefieldIndex: 0 })
    expect(s1.phasedOutPermanentGroups[0].cards[0].card.id).toBe('bear-fw')

    // Untap step must NOT phase back in a creature phased out by Ferris Wheel
    untapSeat(seats, s1, turnState)
    expect(s1.battlefieldCards.length).toBe(0)
    expect(s1.phasedOutPermanentGroups.length).toBe(1)

    // Rolling <= 3 on Attractions phases it back in cleanly
    performRollToVisitAttractions(seats, turnState, s0, events)
    expect(s1.battlefieldCards.map((c: any) => c.id)).toEqual(['bear-fw'])
    expect(s1.phasedOutPermanentGroups.length).toBe(0)
  })

  it('restores phased-out cards, eliminated players 50+ decks, and non-duplicated Commanders on subgame exit', () => {
    const makeDeck = (seatId: number, count: number) =>
      Array.from({ length: count }, (_, i) => ({
        id: `s${seatId}-c${i}`,
        name: `Card ${i}`,
        type_line: 'Creature — Bear',
        ownerSeatId: seatId,
      }))
    const cmd0 = { id: 'cmd-0', name: 'Commander Zero', type_line: 'Legendary Creature — Human', ownerSeatId: 0, isCommander: true }
    const s0 = makeSeat(0, { mainDeck: makeDeck(0, 55), commanderCard: cmd0, commanderIds: ['cmd-0'] })
    const s1 = makeSeat(1, { mainDeck: makeDeck(1, 55) })
    const s2 = makeSeat(2, { mainDeck: makeDeck(2, 55) })
    const seats = [s0, s1, s2]
    const turnState: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 3, activeSeatId: 0 }

    const startRes = beginSubgame(seats, turnState, { variant: 'shahrazad' }, [])
    expect(startRes.ok).toBe(true)

    // Simulate: seat 0 loses in the subgame and SBA clears seat 0's zones, EXCEPT 1 card owned by seat 0 is on seat 1's battlefield
    const stolenCard = s0.handCards.pop()!
    s1.battlefieldCards.push({ ...stolenCard, controllerSeatId: 1 })
    s0.isEliminated = true
    s0.handCards = []
    s0.mainDeck = []
    s0.battlefieldCards = []
    s0.graveyardCards = []
    s0.exileCards = []

    // Also simulate: seat 1 has a card phased out in standard wrapper format, AND seat 0's commander was cast onto seat 1's battlefield
    const phasedCard = s1.handCards.pop()!
    s1.phasedOutPermanentGroups.push({
      id: phasedCard.id,
      cards: [{ controllerSeatId: 1, battlefieldIndex: 0, card: phasedCard }],
    })
    s1.battlefieldCards.push({ ...cmd0, controllerSeatId: 1 })

    const endRes = finishSubgame(seats, turnState, 1, [])
    expect(endRes.ok).toBe(true)

    // Seat 0 must get ALL 55 main-deck cards back (not just the 1 stolen card!) and NO commander duplicate
    expect(s0.mainDeck.length).toBe(55)
    expect(s0.mainDeck.some((c: any) => c.id === 'cmd-0')).toBe(false)
    expect(s0.commanderCard?.id).toBe('cmd-0')

    // Seat 1 must get ALL 55 main-deck cards back with unwrapped card objects (no wrapper without .id/.name)
    expect(s1.mainDeck.length).toBe(55)
    expect(s1.mainDeck.every((c: any) => typeof c.id === 'string' && typeof c.name === 'string')).toBe(true)
  })

  it('persists and reloads card.stickers, Contraption/Attraction state, Planechase state, and subgameStack in table-store.mjs', () => {
    const dir = mkdtempSync(join(tmpdir(), 'mtg-table-store-403-'))
    tempDirs.push(dir)
    const filePath = join(dir, 'table-state.json')

    const sticker = {
      id: 'st-1',
      sheetName: 'Eldrazi Guacamole Tightrope',
      kind: 'pt',
      text: '5/1',
      cost: 2,
      timestamp: 5,
      power: 5,
      toughness: 1,
    }
    const defaultSeats = [makeSeat(0), makeSeat(1)]
    const seats = [
      makeSeat(0, {
        battlefieldCards: [{ id: 'bear-st', name: 'Grizzly Bears', type_line: 'Creature — Bear', stickers: [sticker, { bad: true }] }],
        scrapyardCards: [{ id: 'sc-1', name: 'Auto-Key', type_line: 'Artifact — Contraption' }],
        crankSprocket: 2,
        lastAttractionRoll: { turnNumber: 3, result: 6, visitedCardIds: ['attr-1'] },
      }),
      makeSeat(1),
    ]
    const turnState: any = {
      ...createRulesRuntimeState(),
      rulesEnabled: true,
      turnNumber: 4,
      activeSeatId: 0,
      prioritySeatId: 0,
      step: 'precombatMain',
      planechaseEnabled: true,
      planechaseSharedDeck: true,
      planarControllerSeatId: 0,
      planarDieRollsThisTurn: 2,
      lastPlanarDieRoll: { seatId: 0, face: 'chaos', rolledFaces: ['chaos'], ignoredFaces: [], rollNumber: 2, isSpecialAction: true },
      activePlanes: [{ id: 'plane-krosa', name: 'Krosa', type_line: 'Plane — Dominaria', oracle_text: 'All creatures get +2/+2.' }],
      planarDeck: [{ id: 'plane-gavony', name: 'Gavony', type_line: 'Plane — Innistrad', oracle_text: 'All creatures have vigilance.' }],
      subgameStack: [{ id: 'sg-1', variant: 'shahrazad', sourceName: 'Shahrazad', startingLife: 40, depth: 1, participantSeatIds: [0, 1], parentSeats: defaultSeats, parentTurnState: { turnNumber: 3 } }],
      subgamesPlayedThisMatch: 1,
    }

    saveTableState(filePath, seats, turnState)
    const loadedSeats = loadTableState(filePath, defaultSeats)
    const loadedTurn = loadTurnState(filePath, loadedSeats)

    expect(loadedSeats[0].battlefieldCards[0].stickers).toEqual([sticker])
    expect(loadedSeats[0].scrapyardCards).toEqual([{ id: 'sc-1', name: 'Auto-Key', type_line: 'Artifact — Contraption' }])
    expect(loadedSeats[0].crankSprocket).toBe(2)
    expect(loadedSeats[0].lastAttractionRoll).toEqual({ turnNumber: 3, result: 6, visitedCardIds: ['attr-1'] })
    expect(loadedTurn.planechaseEnabled).toBe(true)
    expect(loadedTurn.planarControllerSeatId).toBe(0)
    expect(loadedTurn.planarDieRollsThisTurn).toBe(2)
    expect(loadedTurn.activePlanes.length).toBe(1)
    expect(loadedTurn.planarDeck.length).toBe(1)
    expect(loadedTurn.subgameStack.length).toBe(1)
    expect(loadedTurn.subgamesPlayedThisMatch).toBe(1)
  })
})
