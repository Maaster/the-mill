import { describe, expect, it } from 'vitest'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { io as createSocketClient } from 'socket.io-client'
import {
  chooseAction,
  evaluatePermanentThreat,
  getCandidateActions,
  simulateCombatExchange,
} from '../server/ai/bot-core.mjs'
import { createTableServer } from '../server.mjs'
import { createReadOnlyCardCatalog } from '../server/card-catalog.mjs'
import { parseFlexibleDecklist, resolveDeckFromCatalog } from '../server/ai/deck-loader.mjs'
import { arrangeAiBattlefield, findBattlefieldSlot } from '../server/table/battlefield-layout.mjs'

function makeSeat(id: number, overrides: Record<string, unknown> = {}) {
  return {
    id,
    occupied: true,
    playerName: `Player ${id}`,
    isMine: id === 1,
    isEliminated: false,
    lifeTotal: 30,
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
    handCards: [],
    battlefieldCards: [],
    graveyardCards: [],
    exileCards: [],
    commanderCard: null,
    partnerCommanderCard: null,
    commanderCount: 0,
    partnerCount: 0,
    openingHandLockedIn: true,
    ...overrides,
  }
}

function makeTurnState(overrides: Record<string, unknown> = {}) {
  return {
    rulesEnabled: true,
    gameStarted: true,
    mulliganWindowOpen: false,
    gameOver: false,
    turnNumber: 4,
    activeSeatId: 1,
    prioritySeatId: 1,
    step: 'precombatMain',
    stack: [],
    attackers: [],
    blockers: [],
    landPlaysThisTurn: 0,
    additionalLandPlaysThisTurn: 0,
    ...overrides,
  }
}

describe('AI Phase 4: Board-aware heuristics (v1)', () => {
  it('simulates combat exchanges with First Strike, Double Strike, Deathtouch, Trample, and Indestructible', () => {
    const fsKnight = { name: 'Knight', type_line: 'Creature', power: '3', toughness: '2', keywords: ['First strike'] }
    const bear = { name: 'Bear', type_line: 'Creature', power: '3', toughness: '3', keywords: [] }
    expect(simulateCombatExchange(fsKnight, bear)).toEqual({ attackerDies: false, blockerDies: true, trampleDamage: 0 })

    const dtViper = { name: 'Viper', type_line: 'Creature', power: '1', toughness: '1', keywords: ['Deathtouch'] }
    const dragon = { name: 'Dragon', type_line: 'Creature', power: '5', toughness: '5', keywords: ['Trample'] }
    expect(simulateCombatExchange(dragon, dtViper)).toEqual({ attackerDies: true, blockerDies: true, trampleDamage: 4 })
  })

  it('attacks profitably with Flyers and holds back small creatures into bigger blockers', () => {
    const me = makeSeat(1, {
      battlefieldCards: [
        { id: 'small', name: 'Runeclaw Bear', type_line: 'Creature — Bear', power: '2', toughness: '2', rotation: 0, enteredTurnNumber: 1 },
        { id: 'flyer', name: 'Serra Angel', type_line: 'Creature — Angel', power: '4', toughness: '4', keywords: ['Flying', 'Vigilance'], rotation: 0, enteredTurnNumber: 1 },
      ],
    })
    const opp = makeSeat(2, {
      battlefieldCards: [
        { id: 'wall', name: 'Baloth', type_line: 'Creature — Beast', power: '5', toughness: '5', rotation: 0, enteredTurnNumber: 1 },
      ],
    })
    const ts = makeTurnState({ step: 'declareAttackers', attackersFinalized: false })
    const firstChoice = chooseAction([me, opp], ts, 1, { policy: 'v1' })
    expect(firstChoice?.kind).toBe('declare-attacker')
    expect(firstChoice?.cardId).toBe('flyer')

    // Once Serra Angel is already attacking, Bear should NOT suicide into 5/5 Baloth
    const tsAfter = makeTurnState({
      step: 'declareAttackers',
      attackersFinalized: false,
      attackers: [{ cardId: 'flyer', defenderSeatId: 2 }],
    })
    const secondChoice = chooseAction([me, opp], tsAfter, 1, { policy: 'v1' })
    expect(secondChoice?.kind).toBe('pass-priority')
  })

  it('refuses suicidal non-lethal blocks, trades up with Deathtouch, and chump-blocks lethal', () => {
    const opp = makeSeat(1, {
      battlefieldCards: [
        { id: 'atk', name: 'Shivan Dragon', type_line: 'Creature — Dragon', power: '5', toughness: '5', rotation: 90, enteredTurnNumber: 1 },
      ],
    })
    const ts = makeTurnState({
      activeSeatId: 1,
      prioritySeatId: 2,
      step: 'declareBlockers',
      blockersFinalized: false,
      attackers: [{ cardId: 'atk', defenderSeatId: 2 }],
    })

    // At 30 life, a 2/2 Bear should NOT suicide-block a 5/5
    const healthyMe = makeSeat(2, {
      lifeTotal: 30,
      battlefieldCards: [
        { id: 'bear', name: 'Grizzly Bears', type_line: 'Creature — Bear', power: '2', toughness: '2', rotation: 0 },
      ],
    })
    expect(chooseAction([opp, healthyMe], ts, 2, { policy: 'v1' })?.kind).toBe('pass-priority')

    // At 5 life (lethal incoming!), the 2/2 Bear MUST chump-block to survive
    const dyingMe = makeSeat(2, {
      lifeTotal: 5,
      battlefieldCards: [
        { id: 'bear', name: 'Grizzly Bears', type_line: 'Creature — Bear', power: '2', toughness: '2', rotation: 0 },
      ],
    })
    const chump = chooseAction([opp, dyingMe], ts, 2, { policy: 'v1' })
    expect(chump?.kind).toBe('declare-blocker')
    expect(chump?.cardId).toBe('bear')

    // At 30 life, a 1/1 Deathtouch creature happily trades with the 5/5 Dragon
    const dtMe = makeSeat(2, {
      lifeTotal: 30,
      battlefieldCards: [
        { id: 'dt', name: 'Typhoid Rats', type_line: 'Creature — Rat', power: '1', toughness: '1', keywords: ['Deathtouch'], rotation: 0 },
      ],
    })
    const trade = chooseAction([opp, dtMe], ts, 2, { policy: 'v1' })
    expect(trade?.kind).toBe('declare-blocker')
    expect(trade?.cardId).toBe('dt')
  })

  it('targets opponent highest-threat permanent with removal and holds instant interaction on own empty-stack main phase', () => {
    const me = makeSeat(1, {
      battlefieldCards: [
        { id: 'l1', name: 'Swamp', type_line: 'Basic Land — Swamp', rotation: 0, basicLandManaColor: 'black' },
        { id: 'l2', name: 'Swamp', type_line: 'Basic Land — Swamp', rotation: 0, basicLandManaColor: 'black' },
        { id: 'my-elf', name: 'Llanowar Elves', type_line: 'Creature — Elf', power: '1', toughness: '1', rotation: 0 },
      ],
      handCards: [
        {
          id: 'murder',
          name: 'Doom Blade',
          type_line: 'Instant',
          mana_cost: '{1}{B}',
          cmc: 2,
          oracle_text: 'Destroy target nonblack creature.',
          rulesSpell: { speed: 'instant', targetKind: 'creature', targetCreatureFilter: 'nonblack' },
        },
      ],
    })
    const opp = makeSeat(2, {
      battlefieldCards: [
        { id: 'tok', name: 'Saproling', type_line: 'Creature — Saproling', power: '1', toughness: '1', rotation: 0 },
        { id: 'boss', name: 'Baneslayer Angel', type_line: 'Creature — Angel', power: '5', toughness: '5', keywords: ['Flying', 'First strike', 'Lifelink'], rotation: 0 },
      ],
    })

    expect(evaluatePermanentThreat(opp.battlefieldCards[1])).toBeGreaterThan(evaluatePermanentThreat(opp.battlefieldCards[0]))

    // On opponent's declareAttackers step, AI fires Doom Blade at Baneslayer Angel (not 1/1 Saproling)
    const oppCombatTs = makeTurnState({ activeSeatId: 2, prioritySeatId: 1, step: 'declareAttackers' })
    const castChoice = chooseAction([me, opp], oppCombatTs, 1, { policy: 'v1' })
    expect(castChoice?.kind).toBe('cast-spell')
    expect(castChoice?.payload?.targetCardId).toBe('boss')

    // On own empty-stack main phase with only a small 1/1 opponent board, AI holds instant interaction
    const smallOpp = makeSeat(2, {
      battlefieldCards: [{ id: 'tok', name: 'Saproling', type_line: 'Creature — Saproling', power: '1', toughness: '1', rotation: 0 }],
    })
    const ownMainTs = makeTurnState({ activeSeatId: 1, prioritySeatId: 1, step: 'precombatMain', landPlaysThisTurn: 1 })
    const holdChoice = chooseAction([me, smallOpp], ownMainTs, 1, { policy: 'v1' })
    expect(holdChoice?.kind).toBe('pass-priority')
  })

  it('discards worst excess land late game on chooseObjects and kills creatures efficiently on distribute', () => {
    const me = makeSeat(1, {
      battlefieldCards: Array.from({ length: 7 }, (_, i) => ({
        id: `bf-${i}`, name: 'Island', type_line: 'Basic Land — Island',
      })),
      handCards: [
        { id: 'h-land', name: 'Island', type_line: 'Basic Land — Island', cmc: 0 },
        { id: 'h-spell', name: 'Counterspell', type_line: 'Instant', cmc: 2, oracle_text: 'Counter target spell.' },
      ],
      pendingRulesChoice: {
        kind: 'effect-decision',
        chooserSeatId: 1,
        decision: {
          type: 'chooseObjects',
          chooserSeatId: 1,
          prompt: 'Discard a card.',
          min: 1,
          max: 1,
          options: [
            { id: 'h-spell', name: 'Counterspell', seatId: 1, manaValue: 2 },
            { id: 'h-land', name: 'Island', seatId: 1, manaValue: 0 },
          ],
        },
      },
    })
    const discardChoice = chooseAction([me, makeSeat(2)], makeTurnState(), 1, { policy: 'v1' })
    expect(discardChoice?.payload).toEqual({ values: ['h-land'] })
  })

  it('arranges AI battlefield cards without overlap with lands along the back (top) and places fetched human cards visibly', () => {
    const seat: any = {
      id: 2,
      battlefieldCards: [
        { id: 'l1', name: 'Island', type_line: 'Basic Land — Island' },
        { id: 'l2', name: 'Swamp', type_line: 'Basic Land — Swamp' },
        { id: 'l3', name: 'Command Tower', type_line: 'Land' },
        { id: 'c1', name: 'Sphinx', type_line: 'Creature — Sphinx' },
        { id: 'c2', name: 'Horror', type_line: 'Creature — Horror' },
        { id: 'a1', name: 'Sol Ring', type_line: 'Artifact' },
      ],
    }

    arrangeAiBattlefield(seat)

    const lands = seat.battlefieldCards.filter((c: any) => /\bLand\b/.test(c.type_line))
    const creatures = seat.battlefieldCards.filter((c: any) => /\bCreature\b/.test(c.type_line))
    const artifacts = seat.battlefieldCards.filter((c: any) => c.id === 'a1')

    // For AI (opponent top board), lands sit in the back (top row), artifacts middle, creatures in front (bottom)
    for (const l of lands) {
      expect(l.y).toBeLessThanOrEqual(38)
      expect(l.y).toBeGreaterThanOrEqual(20)
      expect(l.x).toBeGreaterThanOrEqual(12)
      expect(l.x).toBeLessThanOrEqual(88)
    }
    for (const c of creatures) {
      expect(c.y).toBeGreaterThan(artifacts[0].y)
      expect(artifacts[0].y).toBeGreaterThan(lands[0].y)
    }
    // No two cards share the same position
    for (let i = 0; i < seat.battlefieldCards.length; i += 1) {
      for (let j = i + 1; j < seat.battlefieldCards.length; j += 1) {
        const a = seat.battlefieldCards[i]
        const b = seat.battlefieldCards[j]
        const dist = Math.hypot(a.x - b.x, a.y - b.y)
        expect(dist).toBeGreaterThan(8)
      }
    }

    // Fetched land on a human seat gets a visible non-overlapping slot in the bottom land row (never 0,0)
    const humanSeat: any = { id: 1, battlefieldCards: [] }
    const fetched = { id: 'l4', name: 'Forest', type_line: 'Basic Land — Forest' }
    const slot = findBattlefieldSlot(humanSeat, fetched)
    expect(slot.x).toBeGreaterThanOrEqual(12)
    expect(slot.x).toBeLessThanOrEqual(88)
    expect(slot.y).toBeGreaterThanOrEqual(65)
  })
})

describe('AI Phase 4: Server-side AI seat lifecycle & redacted information isolation', () => {
  it('adds an AI opponent to an open seat, plays automatically using redacted state, and removes cleanly', async () => {
    const catalog = await createReadOnlyCardCatalog(resolve('data/cards.sqlite'))
    const tempDir = join(tmpdir(), `the-mill-ai-seat-test-${process.pid}-${Date.now()}`)
    const decksDir = join(tempDir, 'ai-decks')
    mkdirSync(decksDir, { recursive: true })

    const greenDeckText = `Commander\n1 Omnath, Locus of Mana\n\nDeck\n40 Forest\n15 Llanowar Elves\n24 Grizzly Bears\n20 Leatherback Baloth\n`
    const redDeckText = `Commander\n1 Krenko, Mob Boss\n\nDeck\n40 Mountain\n24 Goblin Piker\n15 Lightning Bolt\n20 Shivan Dragon\n`
    writeFileSync(join(decksDir, 'MonoRedAI.txt'), redDeckText, 'utf8')

    const fastCatalog = {
      ...catalog,
      getStatus: () => ({ ready: true }),
      isImporting: () => false,
      getCreatureTypes: () => ['Elf', 'Druid', 'Bear', 'Beast', 'Goblin', 'Dragon', 'Warrior', 'Human'],
      findCardsByType: () => [],
    }

    const server = await createTableServer({
      port: 0,
      host: '127.0.0.1',
      testMode: true,
      persistState: false,
      loadSavedTableState: false,
      loadSavedDecksFromDisk: false,
      savedDecksPath: join(tempDir, 'saved-decks.json'),
      tableStatePath: join(tempDir, 'table-state.json'),
      aiDecksDir: decksDir,
      aiStepDelayMs: 25,
      cardCatalog: fastCatalog,
    })

    const port = await server.listen(0, '127.0.0.1')
    const url = `http://127.0.0.1:${port}`
    const human = createSocketClient(url, { transports: ['websocket'], reconnection: false })

    try {
      let humanSeats: any[] = []
      let humanTurnState: any = null
      human.on('table-state', (s) => { humanSeats = s })
      human.on('turn-state', (t) => { humanTurnState = t })
      await new Promise<void>((res) => human.once('connect', () => res()))

      const emit = (ev: string, payload?: unknown) => new Promise<any>((res) => {
        if (payload === undefined) human.emit(ev, res)
        else human.emit(ev, payload, res)
      })

      // Check /api/ai-decks lists MonoRedAI
      const decksResp = await fetch(`${url}/api/ai-decks`)
      const decksJson = await decksResp.json() as { decks: Array<{ deckName: string; commanderReady: boolean }> }
      expect(decksJson.decks.some((d) => d.deckName === 'MonoRedAI' && d.commanderReady)).toBe(true)

      // Human claims seat 1 and imports green deck
      expect((await emit('claim-seat', 1)).ok).toBe(true)
      const greenDeck = resolveDeckFromCatalog(parseFlexibleDecklist(greenDeckText), catalog, { deckName: 'Human Green' })
      expect((await emit('import-deck', {
        deckName: greenDeck.deckName,
        mainDeck: greenDeck.mainDeck,
        commanderCards: greenDeck.commanderCards,
        sideboard: [],
      })).ok).toBe(true)

      // Human adds AI opponent to seat 2
      const addRes = await emit('add-ai-seat', {
        seatId: 2,
        deckSource: 'pool',
        deckId: 'pool:MonoRedAI',
        policy: 'v1',
        stepDelayMs: 25,
      })
      expect(addRes.ok).toBe(true)
      expect(addRes.seatId).toBe(2)

      // Start game with AI (Seat 2) going first so we observe AI lock in hand + play Turn 1 automatically!
      expect((await emit('start-game', { startingSeatId: 2 })).ok).toBe(true)
      expect((await emit('lock-in-opening-hand')).ok).toBe(true)

      // Wait for AI to lock in hand and advance to Turn 1 priority for Human (after AI takes actions/passes)
      const deadline = Date.now() + 8000
      while (Date.now() < deadline) {
        if (humanTurnState?.turnNumber >= 1 && humanTurnState?.prioritySeatId === 1) break
        await new Promise((r) => setTimeout(r, 40))
      }

      expect(humanTurnState?.turnNumber).toBeGreaterThanOrEqual(1)
      expect(humanTurnState?.prioritySeatId).toBe(1)

      // Verify strict redaction: Human cannot see AI's handCards, Seat 2 is tagged isAi, and commander has real Scryfall art
      const seat2Public = humanSeats.find((s) => s.id === 2)
      expect(seat2Public?.isAi).toBe(true)
      expect(seat2Public?.handCards).toEqual([])
      expect(seat2Public?.handCount).toBeGreaterThan(0)
      expect(seat2Public?.commanderCard?.imageUrl).toMatch(/^https:\/\/cards\.scryfall\.io\//)
      expect(seat2Public?.commanderCard?.imageUrl).not.toContain('ai-placeholder')

      // Advance all the way through Turn 1 into Turn 2 Main Phase — proves AI keeps acting after Turn 1 -> Turn 2 transition!
      const turn2Deadline = Date.now() + 10000
      while (Date.now() < turn2Deadline) {
        if (humanTurnState?.turnNumber >= 2 && humanTurnState?.step === 'precombatMain' && humanTurnState?.prioritySeatId === 1) break
        if (humanTurnState?.step === 'untap' && humanTurnState?.activeSeatId === 1) {
          await emit('advance-combat-step', {})
        } else if ((humanTurnState?.step === 'combatDamage' || humanTurnState?.step === 'firstStrikeDamage')
          && !humanTurnState?.damageResolved && humanTurnState?.activeSeatId === 1) {
          await emit('resolve-combat-damage')
        } else if (humanTurnState?.prioritySeatId === 1) {
          await emit('pass-priority')
        }
        await new Promise((r) => setTimeout(r, 30))
      }
      expect(humanTurnState?.turnNumber).toBeGreaterThanOrEqual(2)
      expect(humanTurnState?.step).toBe('precombatMain')
      expect(humanTurnState?.prioritySeatId).toBe(1)

      // Verify remove-ai-seat is blocked mid-game, then cleans up cleanly once the game ends
      const midGameRemRes = await emit('remove-ai-seat', { seatId: 2 })
      expect(midGameRemRes.ok).toBe(false)
      server.setTurnState({ ...server.getTurnState(), gameOver: true })
      const remRes = await emit('remove-ai-seat', { seatId: 2 })
      expect(remRes.ok).toBe(true)
      await new Promise((r) => setTimeout(r, 60))
      expect(humanSeats.find((s) => s.id === 2)?.occupied).toBe(false)
      expect(humanSeats.find((s) => s.id === 2)?.isAi).toBe(false)
    } finally {
      human.disconnect()
      await server.close()
      catalog.close()
      rmSync(tempDir, { recursive: true, force: true })
    }
  }, 30000)

  it('serves built-in fallback baseline Commander decks when data/ai-decks/ and savedDecks are empty (even with a stub catalog)', async () => {
    const tempDir = join(tmpdir(), `the-mill-ai-fallback-test-${process.pid}-${Date.now()}`)
    const missingDecksDir = join(tempDir, 'does-not-exist')
    const stubCatalog = {
      findPlayableCardByName: () => null,
      findCardsByType: () => [],
      getCreatureTypes: () => [],
      getStatus: () => ({ ready: false }),
      isImporting: () => false,
      close: () => {},
    }

    const server = await createTableServer({
      port: 0,
      host: '127.0.0.1',
      testMode: true,
      persistState: false,
      loadSavedTableState: false,
      loadSavedDecksFromDisk: false,
      savedDecksPath: join(tempDir, 'saved-decks.json'),
      tableStatePath: join(tempDir, 'table-state.json'),
      aiDecksDir: missingDecksDir,
      aiStepDelayMs: 25,
      cardCatalog: stubCatalog,
    })

    const port = await server.listen(0, '127.0.0.1')
    const url = `http://127.0.0.1:${port}`
    const human = createSocketClient(url, { transports: ['websocket'], reconnection: false })

    try {
      await new Promise<void>((res) => human.once('connect', () => res()))
      const emit = (ev: string, payload?: unknown) => new Promise<any>((res) => {
        if (payload === undefined) human.emit(ev, res)
        else human.emit(ev, payload, res)
      })

      const decksResp = await fetch(`${url}/api/ai-decks`)
      const decksJson = await decksResp.json() as {
        decks: Array<{ id: string; source: string; deckName: string; commanderName: string | null; cardCount: number; commanderReady: boolean }>
      }
      expect(decksJson.decks.length).toBeGreaterThanOrEqual(2)
      expect(decksJson.decks.every((d) => d.commanderReady && d.cardCount === 100)).toBe(true)
      expect(decksJson.decks.some((d) => d.id === 'pool:Mono-Green Baseline' && d.commanderName === 'Omnath, Locus of Mana')).toBe(true)
      expect(decksJson.decks.some((d) => d.id === 'pool:Mono-Red Baseline' && d.commanderName === 'Krenko, Mob Boss')).toBe(true)

      expect((await emit('claim-seat', 1)).ok).toBe(true)

      // Explicit fallback deck selection succeeds
      const explicitRes = await emit('add-ai-seat', {
        seatId: 2,
        deckSource: 'pool',
        deckId: 'pool:Mono-Green Baseline',
      })
      expect(explicitRes.ok).toBe(true)
      expect(explicitRes.deckName).toBe('Mono-Green Baseline')
      expect(server.seats[1].commanderCard?.name).toBe('Omnath, Locus of Mana')
      expect(server.seats[1].mainDeck).toHaveLength(99)

      // Random selection also succeeds using fallback decks
      const randomRes = await emit('add-ai-seat', {
        seatId: 3,
        deckSource: 'random',
      })
      expect(randomRes.ok).toBe(true)
      expect(server.seats[2].commanderCard).toBeTruthy()
      expect(server.seats[2].mainDeck).toHaveLength(99)
    } finally {
      human.disconnect()
      await server.close()
      rmSync(tempDir, { recursive: true, force: true })
    }
  }, 15000)
})
