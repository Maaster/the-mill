import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it, afterEach } from 'vitest'
import {
  buildPlanarDeck,
  canTakePlanarDieSpecialAction,
  checkPhenomenonSba,
  getPlanarDieSpecialActionCost,
  initializePlanechaseGame,
  performPlaneswalk,
  performRollPlanarDie,
  resetPlanarTurnState,
  triggerChaosEnsues,
} from '../server/engine/planechase.mjs'
import { startGame } from '../server/engine/pregame.mjs'
import { resetRandomIntForTests, setRandomIntForTests } from '../server/engine/random.mjs'
import { getPublicTurnState } from '../server/table-view.mjs'
import { getBattlefieldTriggeredAbilities } from '../server/card-rules/triggers.mjs'
import { AUTHORED_CARD_FILE_DEFINITIONS } from '../server/card-scripts/authored/cards/index.mjs'

function makeSeat(id, extra = {}): any {
  return {
    id,
    resumeToken: `tok-${id}`,
    playerName: `Player ${id}`,
    isEliminated: false,
    lifeTotal: 40,
    commanderCard: {
      id: `cmd-${id}`,
      name: 'Susan Foreman',
      type_line: 'Legendary Creature — Time Lord',
      oracle_text: '',
      colors: ['G'],
      keywords: [],
      cmc: 2,
    },
    mainDeck: Array.from({ length: 99 }, (_, i) => ({
      id: `deck-${id}-${i}`,
      name: `Forest`,
      type_line: 'Basic Land — Forest',
      oracle_text: '{T}: Add {G}.',
      colors: [],
      keywords: [],
      cmc: 0,
    })),
    deckCount: 99,
    handCards: [],
    handCount: 0,
    battlefieldCards: [],
    graveyardCards: [],
    exileCards: [],
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
    ...extra,
  }
}

afterEach(() => {
  resetRandomIntForTests()
})

describe('Planechase CR 901 Engine (#401)', () => {
  it('is opt-in (off by default) and initializes starting Plane skipping Phenomena when enabled (CR 901.5)', () => {
    const seats = [makeSeat(1), makeSeat(2)]
    const defaultStart = startGame(seats, { planechaseEnabled: false }, { startingSeatId: 1 })
    expect(defaultStart.ok).toBe(true)
    expect(defaultStart.turnState.planechaseEnabled).toBe(false)
    expect(defaultStart.turnState.activePlanes ?? []).toHaveLength(0)

    const seats2 = [makeSeat(1), makeSeat(2)]
    const customDeck = [
      { id: 'ph-1', name: 'Chaotic Aether', type_line: 'Phenomenon', oracle_text: 'When you encounter Chaotic Aether, each blank roll of the planar die is a chaos roll until a player planeswalks away from a plane.' },
      { id: 'pl-1', name: 'Krosa', type_line: 'Plane — Dominaria', oracle_text: 'All creatures get +2/+2.\nWhenever chaos ensues, you may add {W}{U}{B}{R}{G}.' },
      { id: 'pl-2', name: 'Gavony', type_line: 'Plane — Innistrad', oracle_text: 'All creatures have vigilance.\nWhenever chaos ensues, creatures you control are indestructible this turn.' },
    ]
    const turnState: any = {
      planechaseEnabled: true,
      planechaseSharedDeck: true,
      activeSeatId: 1,
      planarDeck: [...customDeck],
    }
    initializePlanechaseGame(seats2, turnState)
    expect(turnState.activePlanes).toHaveLength(1)
    expect(turnState.activePlanes[0].name).toBe('Krosa')
    expect(turnState.planarDeck.map((c) => c.name)).toEqual(['Gavony', 'Chaotic Aether'])

    // Public turn state redacts hidden planarDeck into planarDeckCount
    const publicState = getPublicTurnState(turnState, 1)
    expect(publicState.planarDeck).toBeUndefined()
    expect(publicState.planarDeckCount).toBe(2)
    expect(publicState.activePlanes[0].name).toBe('Krosa')
  })

  it('supports per-player planar decks (CR 901.3) and shared planar deck (CR 901.15)', () => {
    const seats = [makeSeat(1), makeSeat(2)]
    const turnState: any = {
      planechaseEnabled: true,
      planechaseSharedDeck: false,
      activeSeatId: 1,
    }
    initializePlanechaseGame(seats, turnState)
    expect(seats[0].planarDeck.length).toBeGreaterThanOrEqual(9)
    expect(seats[1].planarDeck.length).toBeGreaterThanOrEqual(10)
    expect(turnState.activePlanes).toHaveLength(1)
    expect(turnState.planarControllerSeatId).toBe(1)

    const sharedDeck = buildPlanarDeck(null, { deckSize: 15, maxPhenomena: 2 })
    expect(sharedDeck.length).toBe(15)
  })

  it('enforces CR 901.9 planar die special action timing and escalating generic mana cost', () => {
    const seats = [makeSeat(1), makeSeat(2)]
    const turnState: any = {
      gameStarted: true,
      gameOver: false,
      planechaseEnabled: true,
      planechaseSharedDeck: true,
      activeSeatId: 1,
      prioritySeatId: 1,
      step: 'precombatMain',
      stack: [],
      planarDieRollsThisTurn: 0,
      activePlanes: [{ id: 'pl-1', name: 'Krosa', type_line: 'Plane — Dominaria', oracle_text: 'All creatures get +2/+2.\nWhenever chaos ensues, you may add {W}{U}{B}{R}{G}.' }],
      planarDeck: [{ id: 'pl-2', name: 'Gavony', type_line: 'Plane — Innistrad', oracle_text: 'All creatures have vigilance.' }],
    }

    // Wrong phase fails
    expect(canTakePlanarDieSpecialAction(seats, { ...turnState, step: 'declareAttackers' }, 1).ok).toBe(false)
    // Non-empty stack fails
    expect(canTakePlanarDieSpecialAction(seats, { ...turnState, stack: [{ id: 's1' }] }, 1).ok).toBe(false)
    // Non-active player fails
    expect(canTakePlanarDieSpecialAction(seats, turnState, 2).ok).toBe(false)

    // 1st roll is free (roll blank: index 2)
    setRandomIntForTests(() => 2)
    const events1: any[] = []
    const r1 = performRollPlanarDie(seats, turnState, 1, { isSpecialAction: true }, events1)
    expect(r1.ok).toBe(true)
    expect(r1.face).toBe('blank')
    expect(getPlanarDieSpecialActionCost(turnState)).toBe(1)
    expect(events1.some((e) => e.type === 'dice-rolled' && e.isPlanarDie === true)).toBe(true)

    // 2nd roll without mana fails
    const r2Fail = performRollPlanarDie(seats, turnState, 1, { isSpecialAction: true }, [])
    expect(r2Fail.ok).toBe(false)

    // Pay {1} for 2nd roll (roll chaos: index 1)
    seats[0].manaCounters.colorless = 1
    setRandomIntForTests(() => 1)
    const events2: any[] = []
    const r2 = performRollPlanarDie(seats, turnState, 1, { isSpecialAction: true }, events2)
    expect(r2.ok).toBe(true)
    expect(r2.face).toBe('chaos')
    expect(seats[0].manaCounters.colorless).toBe(0)
    expect(events2.some((e) => e.type === 'chaos-ensues')).toBe(true)

    // Reset on next turn
    resetPlanarTurnState(turnState, 2)
    expect(getPlanarDieSpecialActionCost(turnState)).toBe(0)
    expect(turnState.planarControllerSeatId).toBe(2)
  })

  it('queues planeswalking ability on stack when Planeswalk symbol is rolled and handles Phenomenon SBA (CR 312.7)', () => {
    const seats = [makeSeat(1), makeSeat(2)]
    const turnState: any = {
      gameStarted: true,
      gameOver: false,
      planechaseEnabled: true,
      planechaseSharedDeck: true,
      activeSeatId: 1,
      prioritySeatId: 1,
      step: 'precombatMain',
      stack: [],
      planarDieRollsThisTurn: 0,
      activePlanes: [{ id: 'pl-1', name: 'Krosa', type_line: 'Plane — Dominaria', oracle_text: '' }],
      planarDeck: [
        { id: 'ph-1', name: 'Interplanar Tunnel', type_line: 'Phenomenon', oracle_text: 'When you encounter Interplanar Tunnel, reveal cards from the top of your planar deck until you reveal five plane cards.' },
        { id: 'pl-2', name: 'Gavony', type_line: 'Plane — Innistrad', oracle_text: '' },
      ],
    }

    // Roll Planeswalk (index 0)
    setRandomIntForTests(() => 0)
    const events = []
    const roll = performRollPlanarDie(seats, turnState, 1, { isSpecialAction: true }, events)
    expect(roll.ok).toBe(true)
    expect(roll.face).toBe('planeswalk')
    expect(turnState.stack).toHaveLength(1)
    expect(turnState.stack[0].isPlaneswalkingAbility).toBe(true)

    // Planeswalk encounters the Phenomenon
    turnState.stack = []
    const pwEvents = []
    const pw = performPlaneswalk(seats, turnState, 1, {}, pwEvents)
    expect(pw.ok).toBe(true)
    expect(pw.arrived.name).toBe('Interplanar Tunnel')
    expect(pw.isPhenomenon).toBe(true)
    expect(turnState.phenomenonAwaitingPlaneswalk).toBe(true)

    // With encounter trigger on stack, SBA does NOT planeswalk yet
    turnState.stack = [{ id: 'trig-1', sourceCardId: 'ph-1', sourceName: 'Interplanar Tunnel' }]
    expect(checkPhenomenonSba(seats, turnState, [])).toBe(false)

    // Once encounter trigger leaves stack, SBA planeswalks to Gavony
    turnState.stack = []
    const sbaEvents: any[] = []
    expect(checkPhenomenonSba(seats, turnState, sbaEvents)).toBe(true)
    expect(turnState.activePlanes[0].name).toBe('Gavony')
    expect(sbaEvents.some((e) => e.type === 'planeswalked' && e.toPlane === 'Gavony')).toBe(true)
  })

  it('fires active Plane chaosEnsues triggers from the command zone', () => {
    const seats = [makeSeat(1), makeSeat(2)]
    const krosa = {
      id: 'plane-krosa',
      name: 'Krosa',
      type_line: 'Plane — Dominaria',
      oracle_text: 'All creatures get +2/+2.\nWhenever chaos ensues, you may add {W}{U}{B}{R}{G}.',
    }
    const turnState: any = {
      gameStarted: true,
      planechaseEnabled: true,
      planarControllerSeatId: 1,
      activeSeatId: 1,
      activePlanes: [krosa],
    }
    const events = []
    triggerChaosEnsues(seats, turnState, 1, events)
    const triggers = getBattlefieldTriggeredAbilities(seats, events, turnState)
    expect(triggers.some((t) => t.sourceCardId === 'plane-krosa' && t.event?.type === 'chaos-ensues')).toBe(true)
  })

  it('covers all 11 Commander-legal Planechase cards and all 161 official Planes & Phenomena (excluding OUNK)', () => {
    const PLANECHASE_LEGAL_NAMES = [
      'Fractured Powerstone',
      'Ichor Elixir',
      'Missy',
      'Path of the Animist',
      'Path of the Enigma',
      'Path of the Ghosthunter',
      'Path of the Pyromancer',
      'Path of the Schemer',
      'Start the TARDIS',
      'Susan Foreman',
      'TARDIS',
    ]
    const authoredByName = new Map(AUTHORED_CARD_FILE_DEFINITIONS.map((entry) => [entry.name, entry]))
    const db = new DatabaseSync('data/cards.sqlite', { readOnly: true, timeout: 5000 })
    try {
      const lookup = db.prepare(`
        SELECT cards.oracle_text
        FROM card_names
        JOIN cards ON cards.id = card_names.card_id
        WHERE card_names.name_key = ?
        LIMIT 1
      `)
      for (const name of PLANECHASE_LEGAL_NAMES) {
        const entry: any = authoredByName.get(name)
        expect(entry, `Missing authored definition for ${name}`).toBeTruthy()
        const row = lookup.get(name.toLocaleLowerCase('en'))
        expect(row, `Missing catalog entry for ${name}`).toBeTruthy()
        expect((row as any).oracle_text).toBe(entry.oracleText)
      }
      const planeRows = db.prepare(`
        SELECT DISTINCT name
        FROM cards
        WHERE (type_line LIKE 'Plane —%' OR type_line = 'Plane' OR type_line LIKE 'Phenomenon%')
          AND LOWER(COALESCE(set_code, '')) NOT IN ('ounk', 'unk', 'cmb1', 'cmb2')
      `).all()
      expect(planeRows).toHaveLength(161)
      for (const { name } of planeRows) {
        expect(authoredByName.has(name), `Missing authored definition for Plane/Phenomenon ${name}`).toBe(true)
      }
    } finally {
      db.close()
    }
  })
})
