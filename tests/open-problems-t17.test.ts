import { describe, expect, it } from 'vitest'
import { getPendingChoiceActions } from '../server/ai/decision-responder.mjs'
import { getCardSpell } from '../server/card-rules.mjs'
import { getCardSpellSummary } from '../server/card-rules/spell-summaries.mjs'
import { printedColors } from '../server/engine/object-characteristics.mjs'
import { canTakePlanarDieSpecialAction } from '../server/engine/planechase.mjs'
import { beginPregameWindow } from '../server/engine/pregame.mjs'
import { castSpell, performStateBasedActions, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'

function makeSeat(id: number, overrides: Record<string, unknown> = {}): Record<string, any> {
  return {
    id,
    name: `Player ${id}`,
    playerName: `Player ${id}`,
    resumeToken: `tok-${id}`,
    occupied: true,
    connected: true,
    isEliminated: false,
    lifeTotal: 40,
    poisonCounters: 0,
    energyCounters: 0,
    mainDeck: [],
    handCards: [],
    handCount: 0,
    battlefieldCards: [],
    graveyardCards: [],
    graveyardCount: 0,
    exileCards: [],
    exileCount: 0,
    sideboardCards: [],
    commanderCard: null,
    partnerCommanderCard: null,
    commandZoneCards: [],
    manaCounters: { white: 0, blue: 2, black: 0, red: 0, green: 3, colorless: 0, generic: 0 },
    ...overrides,
  }
}

function makeTurnState(overrides: Record<string, unknown> = {}): Record<string, any> {
  return {
    rulesEnabled: true,
    gameStarted: true,
    mulliganWindowOpen: false,
    gameOver: false,
    winnerSeatId: null,
    turnNumber: 1,
    activeSeatId: 1,
    prioritySeatId: 1,
    step: 'precombatMain',
    stack: [],
    continuousEffects: [],
    attackers: [],
    blockers: [],
    damageResolved: false,
    passedPrioritySeatIds: [],
    pendingKeywordChoice: null,
    spellCastingPermissions: [],
    playerEffects: [],
    spellsCastThisTurn: [],
    ...overrides,
  }
}

describe('openProblems.md (mtg-boardstate-t17) regressions', () => {
  it('derives colors from mana_cost when card.colors is omitted so Emerald Medallion reduces green spells', () => {
    const parcelbeast = {
      id: 'pb-1',
      name: 'Parcelbeast',
      type_line: 'Creature — Elemental Beast',
      mana_cost: '{2}{G}{U}',
      cmc: 4,
      keywords: ['Mutate'],
      keywordCosts: { Mutate: { generic: 0, white: 0, blue: 1, black: 0, red: 0, green: 1, colorless: 0 } },
      oracle_text: 'Mutate {G}{U} (If you cast this spell for its mutate cost, put it over or under target non-Human creature you own. They mutate into the creature on top plus all abilities from under it.)\n{1}, {T}: Look at the top card of your library. If it\'s a land card, you may put it onto the battlefield. If you don\'t put the card onto the battlefield, put it into your hand.',
      // Intentionally omit `colors` to match older saved decks in the boardstate export.
    }
    const emeraldMedallion = {
      id: 'em-1',
      name: 'Emerald Medallion',
      type_line: 'Artifact',
      mana_cost: '{2}',
      cmc: 2,
      oracle_text: 'Green spells you cast cost {1} less to cast.',
    }

    expect(printedColors(parcelbeast, null)).toEqual(['U', 'G'])

    // Explicit empty `colors: []` must still stay colorless (e.g. artifacts).
    expect(printedColors({ ...parcelbeast, colors: [] }, null)).toEqual([])
    // Devoid stays colorless even when `colors` is omitted.
    expect(printedColors(parcelbeast, null, { keywords: ['Devoid'] })).toEqual([])

    const seat = makeSeat(1, {
      handCards: [parcelbeast],
      handCount: 1,
      battlefieldCards: [emeraldMedallion],
    })
    const turnState = makeTurnState()
    const cast = castSpell([seat], turnState, 1, 'pb-1', getCardSpell(parcelbeast), {}, [], {})
    expect(cast.ok).toBe(true)
    // Emerald Medallion reduces {2}{G}{U} to {1}{G}{U} (3 total mana spent, leaving 2 mana in pool from {3}{G}{2}{U}).
    const remainingMana = Object.values(seat.manaCounters as Record<string, number>).reduce((sum, n) => sum + (n ?? 0), 0)
    expect(remainingMana).toBe(2)
  })

  it('exposes mutateCost in getCardSpellSummary from keywordCosts when permanentSpell.mutate is absent', () => {
    const parcelbeast = {
      id: 'pb-1',
      name: 'Parcelbeast',
      type_line: 'Creature — Elemental Beast',
      mana_cost: '{2}{G}{U}',
      cmc: 4,
      keywords: ['Mutate'],
      keywordCosts: { Mutate: { generic: 0, white: 0, blue: 1, black: 0, red: 0, green: 1, colorless: 0 } },
      oracle_text: 'Mutate {G}{U} (If you cast this spell for its mutate cost, put it over or under target non-Human creature you own. They mutate into the creature on top plus all abilities from under it.)\n{1}, {T}: Look at the top card of your library. If it\'s a land card, you may put it onto the battlefield. If you don\'t put the card onto the battlefield, put it into your hand.',
    }
    const seat = makeSeat(1, { handCards: [parcelbeast], handCount: 1 })
    const summary = getCardSpellSummary(parcelbeast, [seat], makeTurnState(), 1)
    expect(summary?.mutateCost).toEqual({
      generic: 0,
      white: 0,
      blue: 1,
      black: 0,
      red: 0,
      green: 1,
      colorless: 0,
    })
  })

  it('prompts CR 903.9a when a commander dies into graveyard and moves it back to command zone or leaves it', () => {
    const jackal = {
      id: 'cmd-1',
      name: 'Jackal, Genius Geneticist',
      type_line: 'Legendary Creature — Human Scientist Villain',
      mana_cost: '{G}{U}',
      colors: ['G', 'U'],
      cmc: 2,
      isCommander: true,
      ownerSeatId: 1,
    }
    const seat = makeSeat(1, {
      graveyardCards: [jackal],
      graveyardCount: 1,
    })
    const turnState = makeTurnState()

    const sba = performStateBasedActions([seat], turnState)
    expect(turnState.pendingKeywordChoice).toBeTruthy()
    expect(turnState.pendingKeywordChoice?.decision?.prompt).toContain('Jackal, Genius Geneticist')
    expect(sba.events.length).toBeGreaterThanOrEqual(0)

    // Choose "Put in command zone" (option value: 'return').
    const returnRes = resolvePendingKeywordChoice([seat], turnState, 1, { value: 'return' })
    expect(returnRes.ok).toBe(true)
    expect(seat.commanderCard?.id).toBe('cmd-1')
    expect(seat.graveyardCards).toHaveLength(0)
    expect(seat.graveyardCount).toBe(0)
    expect(returnRes.events.some((e: { type?: string }) => e.type === 'commander-put-into-command-zone')).toBe(true)

    // If it dies again and owner chooses "leave", SBA should not re-prompt while in graveyard.
    seat.commanderCard = null
    seat.graveyardCards = [jackal]
    seat.graveyardCount = 1
    performStateBasedActions([seat], turnState)
    expect(turnState.pendingKeywordChoice).toBeTruthy()
    const leaveRes = resolvePendingKeywordChoice([seat], turnState, 1, { value: 'leave' })
    expect(leaveRes.ok).toBe(true)
    expect(seat.commanderCard).toBeNull()
    expect(seat.graveyardCards).toHaveLength(1)

    performStateBasedActions([seat], turnState)
    expect(turnState.pendingKeywordChoice).toBeNull()
  })

  it('initializes Planechase when locking in opening hands without start-game and allows rolling planar die', () => {
    const seat1 = makeSeat(1, { openingHandLockedIn: true })
    const seat2 = makeSeat(2, { openingHandLockedIn: true })
    const turnState = makeTurnState({
      gameStarted: false,
      mulliganWindowOpen: true,
      turnNumber: 0,
      planechaseEnabled: true,
      planechaseSharedDeck: true,
      activePlanes: [],
      planarDeck: [],
    })

    const res = beginPregameWindow([seat1, seat2], turnState, 1)
    expect(res.ok).toBe(true)
    expect(res.turnState.gameStarted).toBe(true)
    expect(res.turnState.activePlanes.length).toBe(1)
    expect(res.turnState.planarDeck.length).toBeGreaterThan(0)

    const canRoll = canTakePlanarDieSpecialAction([seat1, seat2], {
      ...res.turnState,
      gameStarted: false,
      rulesEnabled: true,
      turnNumber: 1,
      activeSeatId: 1,
      prioritySeatId: 1,
      step: 'precombatMain',
    }, 1)
    expect(canRoll.ok).toBe(true)
  })

  it('prevents AI from auto-locking an empty opening hand before start-game deals cards', () => {
    const aiSeat = makeSeat(2, { isAi: true, openingHandLockedIn: false, handCards: [], handCount: 0 })
    const turnState = makeTurnState({
      gameStarted: false,
      mulliganWindowOpen: true,
      turnNumber: 0,
    })

    const actions = getPendingChoiceActions([aiSeat], turnState, aiSeat)
    expect(actions).toEqual([])

    // Once the game starts and cards are dealt (or even if 0 cards after gameStarted), AI can act.
    const startedActions = getPendingChoiceActions([aiSeat], { ...turnState, gameStarted: true }, aiSeat)
    expect(startedActions.length).toBe(1)
    expect(startedActions[0].event).toBe('lock-in-opening-hand')
  })
})
