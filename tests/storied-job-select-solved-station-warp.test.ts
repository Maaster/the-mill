import { describe, expect, it } from 'vitest'
import {
  activateKeywordAbility,
  castSpell,
  deriveCardCharacteristics,
  queueTriggeredAbilities,
  resolveTopOfStack,
} from '../server/rules-engine.mjs'
import { advanceCombatStep } from '../server/combat-rules.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'

function createSeats(): any {
  return [1, 2].map((id) => ({
    id,
    resumeToken: `seat-${id}`,
    lifeTotal: 20,
    mainDeck: [],
    handCards: [],
    battlefieldCards: [],
    graveyardCards: [],
    exileCards: [],
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
  }))
}

function createTurnState(overrides = {}): any {
  return {
    turnNumber: 1,
    activeSeatId: 1,
    rulesEnabled: true,
    step: 'postcombatMain',
    prioritySeatId: 1,
    passedPrioritySeatIds: [],
    stack: [],
    continuousEffects: [],
    replacementEffects: [],
    ...overrides,
  }
}

function queueEvents(seats, state, events) {
  return queueTriggeredAbilities(
    seats,
    state,
    events,
    getBattlefieldTriggeredAbilities(seats, events, state),
  )
}

describe('Storied, Job Select, Solved, Station, and Warp', () => {
  it('grants an enduring story at end step after controlling three qualifying permanents', () => {
    const seats = createSeats()
    seats[0].battlefieldCards.push(
      { id: 'storied', name: 'Storied card', type_line: 'Enchantment', keywords: ['Storied'] },
      { id: 'artifact', name: 'Artifact', type_line: 'Artifact', keywords: [] },
      { id: 'saga', name: 'Saga', type_line: 'Enchantment — Saga', keywords: [] },
      { id: 'legendary', name: 'Legendary', type_line: 'Legendary Creature — Human', keywords: [], power: '1', toughness: '1' },
    )
    const state = createTurnState()

    const result = advanceCombatStep(seats, state, getBattlefieldTriggeredAbilities)
    expect(result.ok).toBe(true)
    expect(result.queuedTriggerCount).toBe(1)
    expect(result.turnState.stack).toHaveLength(1)
    expect(seats[0].hasEnduringStory).toBeUndefined()
    expect(resolveTopOfStack(seats, result.turnState).ok).toBe(true)
    expect(seats[0].hasEnduringStory).toBe(true)
  })

  it('creates and attaches a colorless Hero token for Job Select', () => {
    const seats = createSeats()
    const equipment: any = {
      id: 'equipment',
      name: 'Hero Equipment',
      type_line: 'Artifact — Equipment',
      keywords: ['Job Select'],
    }
    seats[0].battlefieldCards.push(equipment)
    const state = createTurnState()
    const events = [{
      type: 'permanent-entered',
      cardId: equipment.id,
      seatId: 1,
      scryfallUri: 'https://scryfall.com/card/test/1/hero-equipment',
    }]

    expect(queueEvents(seats, state, events)).toBe(1)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    const hero = seats[0].battlefieldCards.find((card) => card.isToken)
    expect(hero).toMatchObject({
      name: 'Hero',
      type_line: 'Token Creature — Hero',
      power: '1',
      toughness: '1',
      colors: [],
    })
    expect(equipment.attachedToCardId).toBe(hero.id)
  })

  it('solves Case of the Trampled Garden at end step and applies its solved trigger', () => {
    const seats = createSeats()
    const caseCard: any = {
      id: 'case',
      name: 'Case of the Trampled Garden',
      type_line: 'Enchantment — Case',
      keywords: ['Solved'],
    }
    seats[0].battlefieldCards.push(
      caseCard,
      { id: 'creature-a', name: 'A', type_line: 'Creature', power: '4', toughness: '4', keywords: [] },
      { id: 'creature-b', name: 'B', type_line: 'Creature', power: '4', toughness: '4', keywords: [] },
    )
    const state = createTurnState()

    const result = advanceCombatStep(seats, state, getBattlefieldTriggeredAbilities)
    expect(result.turnState.stack).toHaveLength(1)
    expect(resolveTopOfStack(seats, result.turnState).ok).toBe(true)
    expect(caseCard.isCaseSolved).toBe(true)

    const enteredCreature: any = {
      id: 'creature-c',
      name: 'C',
      type_line: 'Creature',
      power: '2',
      toughness: '2',
      keywords: [],
    }
    seats[0].battlefieldCards.push(enteredCreature)
    const entryEvents = [{ type: 'permanent-entered', cardId: enteredCreature.id, seatId: 1 }]
    expect(queueEvents(seats, state, entryEvents)).toBe(1)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(enteredCreature.plusOneCounters).toBe(1)
  })

  it('taps another creature to station and animates a Spacecraft at its threshold', () => {
    const seats = createSeats()
    const spacecraft = {
      id: 'spacecraft',
      name: 'Spacecraft',
      type_line: 'Artifact — Spacecraft',
      keywords: ['Station'],
      keywordValues: { Station: 3 },
      power: '5',
      toughness: '5',
      chargeCounters: 0,
      rotation: 0,
    }
    const creature = {
      id: 'crew',
      name: 'Station crew',
      type_line: 'Creature — Human',
      keywords: [],
      power: '3',
      toughness: '3',
      rotation: 0,
    }
    seats[0].battlefieldCards.push(spacecraft, creature)
    const state = createTurnState({ step: 'precombatMain' })

    const result = activateKeywordAbility(seats, state, 1, spacecraft.id, 'station', creature.id)
    expect(result.ok, result.error).toBe(true)
    expect(creature.rotation).toBe(90)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(spacecraft.chargeCounters).toBe(3)
    expect(deriveCardCharacteristics(spacecraft).typeLine).toContain('Creature')
  })

  it('casts for Warp, exiles at the next end step, and permits a later normal-cost cast', () => {
    const seats = createSeats()
    const card = {
      id: 'warp-card',
      ownerSeatId: 1,
      name: 'Warp Spacecraft',
      type_line: 'Artifact Creature — Spacecraft',
      scryfall_uri: 'https://scryfall.com/card/test/2/warp-spacecraft',
      keywords: ['Warp'],
      keywordCosts: { Warp: { generic: 1 } },
      mana_cost: '{2}{U}',
      cmc: 3,
      power: '3',
      toughness: '3',
    }
    seats[0].handCards.push(card)
    seats[0].manaCounters.colorless = 1
    const state = createTurnState()
    const definition = getCardSpellDefinition(card)

    expect(definition?.warpCost).toEqual({ generic: 1 })
    expect(castSpell(seats, state, 1, card.id, definition, {}, [], { warp: true }).ok).toBe(true)
    expect(state.stack[0].warpPaid).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    const onBattlefield = seats[0].battlefieldCards.find((item) => item.id === card.id)
    expect(onBattlefield?.warpExileTurnNumber).toBe(1)

    const endStep = advanceCombatStep(seats, state, getBattlefieldTriggeredAbilities)
    expect(endStep.turnState.stack).toHaveLength(1)
    expect(resolveTopOfStack(seats, endStep.turnState).ok).toBe(true)
    expect(seats[0].exileCards[0]).toMatchObject({ id: card.id, warpReadyTurnNumber: 2 })

    const exiledCard = seats[0].exileCards[0]
    seats[0].manaCounters.blue = 1
    seats[0].manaCounters.colorless = 2
    const laterTurn = createTurnState({ turnNumber: 2, step: 'precombatMain' })
    expect(castSpell(
      seats,
      laterTurn,
      1,
      exiledCard.id,
      getCardSpellDefinition(exiledCard),
      {},
      [],
      { sourceZone: 'warp' },
    ).ok).toBe(true)
    expect(seats[0].exileCards).toHaveLength(0)
    expect(resolveTopOfStack(seats, laterTurn).ok).toBe(true)
    expect(seats[0].battlefieldCards.some((item) => item.id === card.id)).toBe(true)
  })
})
