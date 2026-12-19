import { describe, expect, it } from 'vitest'
import {
  beginSubgame,
  checkAndFinishSubgameIfOver,
  concedeSubgame,
  finishSubgame,
} from '../server/engine/subgames.mjs'
import { createContinuation, runContinuation } from '../server/engine/interpreter.mjs'
import { performStateBasedActions } from '../server/rules-state/sba.mjs'
import { getPublicTurnState } from '../server/table-view.mjs'
import { AUTHORED_CARD_FILE_DEFINITIONS } from '../server/card-scripts/authored/cards/index.mjs'
import { getCardRuleDefinition, getCardSpell } from '../server/card-rules.mjs'

const SUBGAME_NAMES = new Set(['Enter the Dungeon', 'Shahrazad', 'Shahrazad and Sindbad', 'The Countdown Is at One', 'Tug of War'])
const subgameCards = AUTHORED_CARD_FILE_DEFINITIONS.filter((c: any) => SUBGAME_NAMES.has(c.name))

function makeDeck(prefix: string, seatId: number, count: number) {
  return Array.from({ length: count }, (_, i) => ({
    id: `${prefix}-${i + 1}`,
    name: `${prefix} Creature ${i + 1}`,
    type_line: 'Creature — Bear',
    power: '2',
    toughness: '2',
    ownerSeatId: seatId,
    controllerSeatId: seatId,
  }))
}

function makeSeat(id: number, overrides: Record<string, unknown> = {}) {
  const deck = makeDeck(`P${id}`, id, 15)
  return {
    id,
    playerName: `Player ${id}`,
    resumeToken: `token-${id}`,
    isEliminated: false,
    lifeTotal: 40,
    poisonCounters: 0,
    energyCounters: 0,
    experienceCounters: 0,
    radCounters: 0,
    ticketCounters: 0,
    stickerSheets: [] as string[],
    attractionPile: [] as any[],
    junkyardCards: [] as any[],
    contraptionPile: [] as any[],
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
    endOfTurnManaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
    snowManaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
    restrictedManaCounters: {},
    landManaProvenance: [],
    commanderDamage: {},
    mainDeck: deck,
    deckCount: deck.length,
    sideboard: [] as any[],
    sideboardCards: [] as any[],
    handCards: [{ id: `hand-${id}`, name: 'Main Hand Card', type_line: 'Instant', ownerSeatId: id }],
    handCount: 1,
    graveyardCards: [] as any[],
    graveyardCount: 0,
    exileCards: [] as any[],
    exileCount: 0,
    battlefieldCards: [{ id: `bf-${id}`, name: 'Main Battlefield Permanent', type_line: 'Artifact', ownerSeatId: id, controllerSeatId: id }],
    phasedOutPermanentGroups: [],
    ...overrides,
  }
}

describe('Subgames (#387, CR 730)', () => {
  it('runs a full Shahrazad subgame, restores parent zones, shuffles subgame cards back, and halves non-winner life rounded up', () => {
    const s1 = makeSeat(1, { lifeTotal: 25 })
    const s2 = makeSeat(2, { lifeTotal: 31 })
    const seats = [s1, s2]
    const turnState: any = { turnNumber: 4, activeSeatId: 1, step: 'precombatMain', stack: [], continuousEffects: [] }
    const events: any[] = []

    // Start Shahrazad subgame
    const started = beginSubgame(seats, turnState, { variant: 'shahrazad', sourceName: 'Shahrazad' }, events)
    expect(started.ok).toBe(true)
    expect(turnState.subgameStack).toHaveLength(1)
    expect(s1.lifeTotal).toBe(40)
    expect(s2.lifeTotal).toBe(40)
    expect(s1.battlefieldCards).toHaveLength(0)
    expect(s1.handCards).toHaveLength(7)
    expect(s1.mainDeck).toHaveLength(8)

    // Public turn state exposes subgame banner metadata without leaking parent subgameStack
    const pub = getPublicTurnState(turnState)
    expect(pub.subgameDepth).toBe(1)
    expect(pub.subgameSourceName).toBe('Shahrazad')
    expect((pub as any).subgameStack).toBeUndefined()

    // Player 2 drops to 0 life in subgame -> SBA automatically ends subgame & resumes main game!
    s2.lifeTotal = 0
    const sba = performStateBasedActions(seats, turnState)
    expect(sba.gameOver).toBe(false)
    expect(turnState.subgameStack).toHaveLength(0)
    expect(turnState.turnNumber).toBe(4)

    // Parent battlefield & hand restored; all 15 subgame library cards shuffled back into mainDeck
    expect(s1.battlefieldCards[0].id).toBe('bf-1')
    expect(s1.handCards[0].id).toBe('hand-1')
    expect(s1.mainDeck).toHaveLength(15)
    expect(s2.mainDeck).toHaveLength(15)

    // Shahrazad outcome: Player 1 won (keeps 25), Player 2 lost half of 31 rounded up (16) -> 15
    expect(s1.lifeTotal).toBe(25)
    expect(s2.lifeTotal).toBe(15)
  })

  it('supports nested subgames (Shahrazad inside a Shahrazad) cleanly via LIFO stack', () => {
    const s1 = makeSeat(1, { lifeTotal: 40 })
    const s2 = makeSeat(2, { lifeTotal: 40 })
    const seats = [s1, s2]
    const turnState: any = { turnNumber: 2, activeSeatId: 1, step: 'precombatMain', stack: [], continuousEffects: [] }

    beginSubgame(seats, turnState, { variant: 'shahrazad', sourceName: 'Shahrazad' }, [])
    expect(turnState.subgameStack).toHaveLength(1)
    expect(getPublicTurnState(turnState).subgameDepth).toBe(1)

    // Nested subgame (depth 2)
    beginSubgame(seats, turnState, { variant: 'enterTheDungeon', sourceName: 'Enter the Dungeon', startingLife: 5 }, [])
    expect(turnState.subgameStack).toHaveLength(2)
    expect(getPublicTurnState(turnState).subgameDepth).toBe(2)
    expect(s1.lifeTotal).toBe(5)

    // Finish inner subgame -> back to depth 1
    finishSubgame(seats, turnState, 1, [])
    expect(turnState.subgameStack).toHaveLength(1)
    expect(getPublicTurnState(turnState).subgameDepth).toBe(1)
    expect(s1.lifeTotal).toBe(40)

    // Finish outer subgame -> back to main game (depth 0)
    finishSubgame(seats, turnState, 2, [])
    expect(turnState.subgameStack).toHaveLength(0)
    expect(getPublicTurnState(turnState).subgameDepth).toBeUndefined()
    expect(s1.lifeTotal).toBe(20) // lost half of 40
    expect(s2.lifeTotal).toBe(40)
  })

  it('handles Enter the Dungeon (5 life, winner tutors 2 cards) and The Countdown Is at One (1 life, double damage)', () => {
    const s1 = makeSeat(1, { lifeTotal: 30 })
    const s2 = makeSeat(2, { lifeTotal: 30 })
    const turnState: any = { turnNumber: 1, activeSeatId: 1, step: 'precombatMain', stack: [], continuousEffects: [] }

    // Enter the Dungeon
    beginSubgame([s1, s2], turnState, { variant: 'enterTheDungeon', startingLife: 5, sourceName: 'Enter the Dungeon' }, [])
    expect(s1.lifeTotal).toBe(5)
    expect(s2.lifeTotal).toBe(5)
    finishSubgame([s1, s2], turnState, 1, [])
    expect(turnState.delayedTriggers.some((t: any) => t.controllerSeatId === 1 && t.sourceName === 'Enter the Dungeon')).toBe(true)

    // The Countdown Is at One
    beginSubgame([s1, s2], turnState, { variant: 'countdownIsAtOne', startingLife: 1, sourceName: 'The Countdown Is at One' }, [])
    expect(s1.lifeTotal).toBe(1)
    expect(s2.lifeTotal).toBe(1)
    finishSubgame([s1, s2], turnState, 1, [])
    expect(turnState.replacementEffects.some((e: any) => e.targetSeatId === 2 && e.operation?.type === 'multiplyDamage' && e.operation?.factor === 2)).toBe(true)
    expect(turnState.replacementEffects.some((e: any) => e.targetSeatId === 1)).toBe(false)
  })

  it('handles Tug of War interactive permanent selection and puts winner\'s chosen permanent onto the main-game battlefield', () => {
    const s1 = makeSeat(1)
    const s2 = makeSeat(2)
    const seats = [s1, s2]
    const turnState: any = { turnNumber: 3, activeSeatId: 1, step: 'precombatMain', stack: [], continuousEffects: [] }
    const events: any[] = []
    const cont = createContinuation([{ op: 'startSubgame', variant: 'tugOfWar', startingLife: 5, sourceName: 'Tug of War' }])

    // Player 1 chooses 2 permanent cards from their library
    const step1 = runContinuation({ seats, turnState, stackObject: { id: 's1', controllerSeatId: 1 }, events }, cont)
    expect(step1.status).toBe('waiting')
    expect(step1.decision?.chooserSeatId).toBe(1)
    cont.answer = { type: 'chooseObjects', cardIds: ['P1-1', 'P1-2'] }

    // Player 2 chooses 1 permanent card from their library
    const step2 = runContinuation({ seats, turnState, stackObject: { id: 's1', controllerSeatId: 1 }, events }, cont)
    expect(step2.status).toBe('waiting')
    expect(step2.decision?.chooserSeatId).toBe(2)
    cont.answer = { type: 'chooseObjects', cardIds: ['P2-1'] }

    // Subgame begins at 5 life with chosen permanents on the battlefield!
    const step3 = runContinuation({ seats, turnState, stackObject: { id: 's1', controllerSeatId: 1 }, events }, cont)
    expect(step3.status).toBe('done')
    expect(s1.lifeTotal).toBe(5)
    expect(s1.battlefieldCards.map((c: any) => c.id)).toEqual(['P1-1', 'P1-2'])
    expect(s2.battlefieldCards.map((c: any) => c.id)).toEqual(['P2-1'])

    // Player 1 wins Tug of War and chooses P1-2 to enter the main-game battlefield
    finishSubgame(seats, turnState, 1, events, { tugOfWarChosenCardId: 'P1-2' })
    expect(s1.battlefieldCards.some((c: any) => c.id === 'P1-2')).toBe(true)
    expect(s1.mainDeck).toHaveLength(14) // 15 - 1 kept on battlefield
    expect(s2.mainDeck).toHaveLength(15)
  })

  it('enforces Shahrazad and Sindbad once-per-match gate (onlyIfNoSubgamesThisMatch)', () => {
    const s1 = makeSeat(1)
    const s2 = makeSeat(2)
    const turnState: any = { turnNumber: 1, activeSeatId: 1, step: 'precombatMain', stack: [], continuousEffects: [], subgamesPlayedThisMatch: 1 }
    const cont = createContinuation([{ op: 'startSubgame', variant: 'shahrazad', sourceName: 'Shahrazad and Sindbad', onlyIfNoSubgamesThisMatch: true }])
    const res = runContinuation({ seats: [s1, s2], turnState, stackObject: { id: 's1', controllerSeatId: 1 }, events: [] }, cont)
    expect(res.status).toBe('done')
    expect(turnState.subgameStack ?? []).toHaveLength(0)
  })

  it('marks players with fewer than 7 cards in subgame library as losing on SBA (CR 730.3)', () => {
    const s1 = makeSeat(1, { mainDeck: makeDeck('Small', 1, 4), deckCount: 4 })
    const s2 = makeSeat(2)
    const turnState: any = { turnNumber: 1, activeSeatId: 1, step: 'precombatMain', stack: [], continuousEffects: [] }
    beginSubgame([s1, s2], turnState, { variant: 'shahrazad' }, [])
    expect((s1 as any).drewFromEmptyLibrary).toBe(true)
    expect((s2 as any).drewFromEmptyLibrary).toBe(false)
    // Check helper directly
    s1.isEliminated = true
    expect(checkAndFinishSubgameIfOver([s1, s2], turnState, [])).toBe(true)
    expect(s1.lifeTotal).toBe(20)
    expect(s2.lifeTotal).toBe(40)
  })

  it('supports conceding only the active subgame (CR 104.3a) and projects public-only subgameParentBoards', () => {
    const s1 = makeSeat(1, { lifeTotal: 28 })
    const s2 = makeSeat(2, { lifeTotal: 34 })
    const seats = [s1, s2]
    const turnState: any = { turnNumber: 5, activeSeatId: 1, step: 'precombatMain', stack: [], continuousEffects: [] }
    const events: any[] = []

    beginSubgame(seats, turnState, { variant: 'shahrazad', sourceName: 'Shahrazad' }, events)

    // Public turn state exposes public parent board (life + battlefield) without leaking hidden handCards/mainDeck
    const pub = getPublicTurnState(turnState)
    expect(pub.subgameParentBoards).toHaveLength(1)
    expect(pub.subgameParentBoards![0].label).toBe('Main Game')
    expect(pub.subgameParentBoards![0].turnNumber).toBe(5)
    expect(pub.subgameParentBoards![0].seats[0].lifeTotal).toBe(28)
    expect(pub.subgameParentBoards![0].seats[0].battlefieldCards[0].name).toBe('Main Battlefield Permanent')
    expect((pub.subgameParentBoards![0].seats[0] as any).handCards).toBeUndefined()
    expect((pub.subgameParentBoards![0].seats[0] as any).mainDeck).toBeUndefined()

    // Player 2 concedes just the subgame -> Player 1 wins subgame, Player 2 loses half of 34 (17) -> 17 in main game
    const res = concedeSubgame(seats, turnState, 2, events)
    expect(res.ok).toBe(true)
    expect(res.finished).toBe(true)
    expect(turnState.subgameStack).toHaveLength(0)
    expect(s1.lifeTotal).toBe(28)
    expect(s2.lifeTotal).toBe(17)
    expect(s2.isEliminated).toBe(false)
    expect(events.some((e) => e.type === 'subgame-conceded' && e.seatId === 2)).toBe(true)
  })

  it('loads all 5 authored subgame cards with compiled definitions', () => {
    expect(subgameCards).toHaveLength(5)
    for (const card of subgameCards) {
      const probe = { name: card.name, oracle_text: card.oracleText, type_line: '', card_faces: [] }
      expect(getCardSpell(probe) || getCardRuleDefinition(probe), `${card.name} should compile`).toBeTruthy()
    }
  })
})
