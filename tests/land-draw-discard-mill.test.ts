import { describe, expect, it } from 'vitest'
import {
  activateLandAbility,
  createRulesRuntimeState,
  resolvePendingKeywordChoice,
  resolveTopOfStack,
} from '../server/rules-engine.mjs'
import { getCardLandRulesDefinition } from '../server/card-rules.mjs'

function createSeats(): any {
  return [1, 2].map((id) => ({
    id,
    resumeToken: `seat-${id}`,
    lifeTotal: 40,
    mainDeck: Array.from({ length: 8 }, (_, index) => ({
      id: `deck-${id}-${index}`,
      name: `Card ${id}-${index}`,
    })),
    handCards: [],
    handCount: 0,
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
    battlefieldCards: [],
    graveyardCards: [],
    graveyardCount: 0,
  }))
}

function land(name: string, typeLine: string, producedMana: string[], oracleText: string) {
  const card = {
    id: name,
    name,
    type_line: typeLine,
    mana_cost: '',
    cmc: 0,
    keywords: [],
    keywordCosts: {},
    produced_mana: producedMana,
    oracle_text: oracleText,
    card_faces: [],
    tokens: [],
    rotation: 0,
  }
  return { ...card, landRulesDefinition: getCardLandRulesDefinition(card) }
}

function addLand(seats: ReturnType<typeof createSeats>, card: ReturnType<typeof land>) {
  seats[0].battlefieldCards.push(card)
}

function createGameState() {
  return {
    ...createRulesRuntimeState(),
    rulesEnabled: true,
    activeSeatId: 1,
    step: 'precombatMain',
    prioritySeatId: 1,
    passedPrioritySeatIds: [],
  }
}

function activate(
  seats: ReturnType<typeof createSeats>,
  state: ReturnType<typeof createRulesRuntimeState>,
  cardId: string,
  targetSeatId?: number,
) {
  return activateLandAbility(
    seats, state, 1, cardId, 0, undefined, undefined, targetSeatId,
  )
}

describe('draw, discard, mill, and shuffle land abilities', () => {
  it('parses the full cohort with printed mana costs, tap costs, timing, and Madblind Mountain entry', () => {
    const definitions = [
      land('Duskmantle, House of Shadow', 'Land', ['C'],
        '{T}: Add {C}.\n{U}{B}, {T}: Target player mills a card.'),
      land('Geier Reach Sanitarium', 'Legendary Land', ['C'],
        '{T}: Add {C}.\n{2}, {T}: Each player draws a card, then discards a card.'),
      land('Madblind Mountain', 'Land — Mountain', ['R'],
        'Madblind Mountain enters the battlefield tapped.\n{T}: Add {R}.\n{R}, {T}: Shuffle your library. Activate only if you control two or more red permanents.'),
      land('Mikokoro, Center of the Sea', 'Legendary Land', ['C'],
        '{T}: Add {C}.\n{2}, {T}: Each player draws a card.'),
      land('Nephalia Drownyard', 'Land', ['C'],
        '{T}: Add {C}.\n{1}{U}{B}, {T}: Target player mills three cards.'),
      land('Rix Maadi, Dungeon Palace', 'Legendary Land', ['C'],
        '{T}: Add {C}.\n{1}{B}{R}, {T}: Each player discards a card. Activate only as a sorcery.'),
      land('Trenchpost', 'Land — Locus', ['C'],
        '{T}: Add {C}.\n{3}, {T}: Target player mills a card for each Locus you control.'),
    ]
    expect(definitions.every((card) => card.landRulesDefinition)).toBe(true)
    expect(definitions[0].landRulesDefinition?.activatedAbilities?.[0]).toMatchObject({
      manaCost: { blue: 1, black: 1 },
      tapCost: true,
      targetKind: 'player',
    })
    expect(definitions[1].landRulesDefinition?.activatedAbilities?.[0]).toMatchObject({
      manaCost: { generic: 2 },
      tapCost: true,
    })
    expect(definitions[2].landRulesDefinition).toMatchObject({
      entry: { kind: 'tapped' },
      activatedAbilities: [{
        manaCost: { red: 1 },
        activationCondition: { type: 'controlledColorPermanentCountAtLeast', color: 'red', minimum: 2 },
      }],
    })
    expect(definitions[4].landRulesDefinition?.activatedAbilities?.[0]).toMatchObject({
      manaCost: { generic: 1, blue: 1, black: 1 },
    })
    expect(definitions[5].landRulesDefinition?.activatedAbilities?.[0]).toMatchObject({
      manaCost: { generic: 1, black: 1, red: 1 },
      sorcerySpeed: true,
    })
    expect(definitions[6].landRulesDefinition?.activatedAbilities?.[0]).toMatchObject({
      manaCost: { generic: 3 },
      targetKind: 'player',
    })
  })

  it('pays Duskmantle and Nephalia costs and mills only a legal targeted player', () => {
    const seats = createSeats()
    const state = createGameState()
    const dusk = land('Duskmantle, House of Shadow', 'Land', ['C'],
      '{T}: Add {C}.\n{U}{B}, {T}: Target player mills a card.')
    addLand(seats, dusk)
    seats[0].manaCounters.blue = 1

    expect(activate(seats, state, dusk.id, 2)).toMatchObject({ ok: false })
    expect(dusk.rotation).toBe(0)
    seats[0].manaCounters.black = 1
    expect(activate(seats, state, dusk.id)).toMatchObject({ ok: false })
    expect(seats[0].manaCounters).toMatchObject({ blue: 1, black: 1 })
    expect(activate(seats, state, dusk.id, 2).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[1].graveyardCards).toHaveLength(1)
    expect(seats[0].graveyardCards).toHaveLength(0)

    const drownyard = land('Nephalia Drownyard', 'Land', ['C'],
      '{T}: Add {C}.\n{1}{U}{B}, {T}: Target player mills three cards.')
    addLand(seats, drownyard)
    seats[0].manaCounters.colorless = 1
    seats[0].manaCounters.blue = 1
    seats[0].manaCounters.black = 1
    seats[1].mainDeck = Array.from({ length: 4 }, (_, index) => ({
      id: `drownyard-card-${index}`,
      name: `Drownyard card ${index}`,
    }))
    drownyard.rotation = 0
    state.prioritySeatId = 1
    expect(activate(seats, state, drownyard.id, 2).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[1].graveyardCards).toHaveLength(4)
    expect(seats[0].graveyardCards).toHaveLength(0)
  })

  it('draws for every player before Geier Reach Sanitarium makes sequential discard choices', () => {
    const seats = createSeats()
    seats.forEach((seat) => {
      seat.handCards.push({ id: `old-${seat.id}`, name: 'Old card' })
      seat.handCount = 1
    })
    const state = createGameState()
    const sanitarium = land('Geier Reach Sanitarium', 'Legendary Land', ['C'],
      '{T}: Add {C}.\n{2}, {T}: Each player draws a card, then discards a card.')
    addLand(seats, sanitarium)
    seats[0].manaCounters.colorless = 2
    expect(activate(seats, state, sanitarium.id).ok).toBe(true)
    expect(resolveTopOfStack(seats, state)).toMatchObject({
      ok: true,
      pendingKeywordChoice: true,
    })
    expect(seats.map((seat) => seat.handCards.length)).toEqual([2, 2])

    const firstChooser = state.pendingKeywordChoice!.chooserSeatId
    const firstCard = seats.find((seat) => seat.id === firstChooser)!.handCards[0]
    expect(resolvePendingKeywordChoice(
      seats, state, firstChooser, { value: firstCard.id },
    )).toMatchObject({ ok: true })
    expect(state.pendingKeywordChoice?.chooserSeatId).not.toBe(firstChooser)
    expect(seats[1].handCards.length).toBe(2)

    const secondChooser = state.pendingKeywordChoice!.chooserSeatId
    const secondCard = seats.find((seat) => seat.id === secondChooser)!.handCards[0]
    expect(resolvePendingKeywordChoice(
      seats, state, secondChooser, { value: secondCard.id },
    )).toMatchObject({ ok: true })
    expect(state.pendingKeywordChoice ?? null).toBeNull()
    expect(seats.map((seat) => seat.handCards.length)).toEqual([1, 1])
    expect(seats.every((seat) => seat.graveyardCards.length === 1)).toBe(true)
  })

  it('lets Mikokoro draw one for every player', () => {
    const seats = createSeats()
    const state = createGameState()
    const mikokoro = land('Mikokoro, Center of the Sea', 'Legendary Land', ['C'],
      '{T}: Add {C}.\n{2}, {T}: Each player draws a card.')
    addLand(seats, mikokoro)
    seats[0].manaCounters.colorless = 2
    expect(activate(seats, state, mikokoro.id).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats.map((seat) => seat.handCards.length)).toEqual([1, 1])
  })

  it('enforces Rix Maadi sorcery timing and lets each player choose their discard', () => {
    const seats = createSeats()
    seats.forEach((seat) => {
      seat.handCards.push({ id: `hand-${seat.id}`, name: `Hand ${seat.id}` })
      seat.handCount = 1
    })
    const state = createGameState()
    const rix = land('Rix Maadi, Dungeon Palace', 'Legendary Land', ['C'],
      '{T}: Add {C}.\n{1}{B}{R}, {T}: Each player discards a card. Activate only as a sorcery.')
    addLand(seats, rix)
    seats[0].manaCounters = { white: 0, blue: 0, black: 1, red: 1, green: 0, colorless: 0 }
    state.step = 'endStep'
    expect(activate(seats, state, rix.id).ok).toBe(false)
    state.stack.push({ id: 'existing-stack-object' } as never)
    state.step = 'precombatMain'
    expect(activate(seats, state, rix.id).ok).toBe(false)
    state.stack = []
    state.step = 'postcombatMain'
    seats[0].manaCounters.colorless = 1
    expect(activate(seats, state, rix.id).ok).toBe(true)
    expect(resolveTopOfStack(seats, state)).toMatchObject({ ok: true, pendingKeywordChoice: true })
    expect(seats.every((seat) => seat.handCards.length === 1)).toBe(true)

    const firstChooser = state.pendingKeywordChoice!.chooserSeatId
    expect(resolvePendingKeywordChoice(seats, state, firstChooser, {
      value: seats.find((seat) => seat.id === firstChooser)!.handCards[0].id,
    })).toMatchObject({ ok: true })
    expect(state.pendingKeywordChoice?.chooserSeatId).not.toBe(firstChooser)
    const secondChooser = state.pendingKeywordChoice!.chooserSeatId
    expect(resolvePendingKeywordChoice(seats, state, secondChooser, {
      value: seats.find((seat) => seat.id === secondChooser)!.handCards[0].id,
    })).toMatchObject({ ok: true })
    expect(state.pendingKeywordChoice ?? null).toBeNull()
    expect(seats.every((seat) => seat.handCards.length === 0)).toBe(true)
    expect(seats.every((seat) => seat.graveyardCards.length === 1)).toBe(true)
  })

  it('requires two red permanents for Madblind Mountain and shuffles its controller library', () => {
    const seats = createSeats()
    const state = createGameState()
    const mountain = land('Madblind Mountain', 'Land — Mountain', ['R'],
      'Madblind Mountain enters the battlefield tapped.\n{T}: Add {R}.\n{R}, {T}: Shuffle your library. Activate only if you control two or more red permanents.')
    addLand(seats, mountain)
    seats[0].manaCounters.red = 1
    expect(activate(seats, state, mountain.id)).toMatchObject({ ok: false })
    expect(mountain.rotation).toBe(0)
    seats[0].battlefieldCards.push(
      { id: 'red-one', name: 'Red one', type_line: 'Creature', colors: ['R'], rotation: 0 },
      { id: 'red-two', name: 'Red two', type_line: 'Creature', colors: ['R'], rotation: 0 },
    )
    expect(activate(seats, state, mountain.id).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].mainDeck).toHaveLength(8)
    expect(new Set(seats[0].mainDeck.map((card) => card.id)).size).toBe(8)
  })

  it('counts Trenchpost as a Locus and uses the resolution-time Locus count', () => {
    const seats = createSeats()
    const state = createGameState()
    const trenchpost = land('Trenchpost', 'Land — Locus', ['C'],
      '{T}: Add {C}.\n{3}, {T}: Target player mills a card for each Locus you control.')
    addLand(seats, trenchpost)
    seats[0].manaCounters.colorless = 3
    expect(activate(seats, state, trenchpost.id, 2).ok).toBe(true)
    seats[0].battlefieldCards.push({
      id: 'another-locus',
      name: 'Another locus',
      type_line: 'Land — Locus',
      rotation: 0,
    })
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[1].graveyardCards).toHaveLength(2)
    expect(seats[0].graveyardCards).toHaveLength(0)
  })

  it('rejects targeted milling against an eliminated player', () => {
    const seats = createSeats()
    seats[1].isEliminated = true
    const state = createGameState()
    const dusk = land('Duskmantle, House of Shadow', 'Land', ['C'],
      '{T}: Add {C}.\n{U}{B}, {T}: Target player mills a card.')
    addLand(seats, dusk)
    seats[0].manaCounters.blue = 1
    seats[0].manaCounters.black = 1
    expect(activate(seats, state, dusk.id, 2)).toMatchObject({ ok: false })
  })

  it('rechecks a targeted player when a land mill ability resolves', () => {
    const seats = createSeats()
    const state = createGameState()
    const dusk = land('Duskmantle, House of Shadow', 'Land', ['C'],
      '{T}: Add {C}.\n{U}{B}, {T}: Target player mills a card.')
    addLand(seats, dusk)
    seats[0].manaCounters.blue = 1
    seats[0].manaCounters.black = 1
    expect(activate(seats, state, dusk.id, 2).ok).toBe(true)
    seats[1].isEliminated = true
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[1].graveyardCards).toHaveLength(0)
  })

  it('mills zero cards if Trenchpost is no longer a Locus when its ability resolves', () => {
    const seats = createSeats()
    const state = createGameState()
    const trenchpost = land('Trenchpost', 'Land — Locus', ['C'],
      '{T}: Add {C}.\n{3}, {T}: Target player mills a card for each Locus you control.')
    addLand(seats, trenchpost)
    seats[0].manaCounters.colorless = 3
    expect(activate(seats, state, trenchpost.id, 2).ok).toBe(true)
    seats[0].battlefieldCards = []
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[1].graveyardCards).toHaveLength(0)
  })
})
