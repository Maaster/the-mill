import { describe, expect, it } from 'vitest'
import { resolveCombatDamage } from '../server/combat-rules.mjs'
import {
  castSpell,
  cycleCard,
  discardMadnessCard,
  performDrawEvent,
  resolvePendingKeywordChoice,
  startDrawReplacement,
} from '../server/rules-engine.mjs'
import {
  getCardSpellDefinition,
  getCardSpellSummary,
} from '../server/card-rules.mjs'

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

function createTurnState(overrides: Record<string, unknown> = {}): any {
  return {
    turnNumber: 1,
    activeSeatId: 1,
    rulesEnabled: true,
    step: 'precombatMain',
    prioritySeatId: 1,
    passedPrioritySeatIds: [],
    stack: [],
    continuousEffects: [],
    replacementEffects: [],
    ...overrides,
  }
}

function createSpell(id: string, keywords: string[], type_line = 'Sorcery'): any {
  return { id, name: id, type_line, keywords, ownerSeatId: 1 }
}

describe('Mayhem, Freerunning, Prowl, Offering, and Miracle', () => {
  it('projects extracted costs and explicit subtype requirements into spell summaries', () => {
    const cardName = 'Alternate keyword summary'
    const definitionKey = `manual:${cardName}`
    const card = {
      ...createSpell('alternate-summary', ['Mayhem', 'Freerunning', 'Prowl', 'Miracle', 'Offering']),
      name: cardName,
      keywordCosts: {
        Mayhem: { black: 1 },
        Freerunning: { blue: 1 },
        Prowl: { generic: 1 },
        Miracle: { white: 1 },
      },
    }

    try {
      expect(getCardSpellDefinition(card)).toMatchObject({
        mayhemCost: { black: 1 },
        freerunningCost: { blue: 1 },
        prowlCost: { generic: 1 },
        miracleCost: { white: 1 },
      })
      expect(getCardSpellSummary(card)).toMatchObject({
        offering: true,
        offeringSubtype: 'Elf',
        prowlSubtype: 'Rogue',
      })
    } finally {
    }
  })

  it('infers Offering and Prowl subtype requirements from Oracle text', () => {
    const cardName = 'Oracle keyword subtypes'
    const definitionKey = `manual:${cardName}`
    const card = {
      ...createSpell('oracle-subtypes', ['Offering', 'Prowl']),
      name: cardName,
      oracle_text: 'Rat offering (You may cast this card by sacrificing a Rat.)\n'
        + 'Prowl {1}{B} (You may cast this spell for its prowl cost if you dealt combat damage '
        + 'to a player this turn with a Goblin or Rogue.)',
      keywordCosts: { Prowl: { black: 1, generic: 1 } },
    }

    try {
      expect(getCardSpellDefinition(card)).toMatchObject({
        offering: true,
        offeringSubtype: 'Rat',
        prowlSubtype: 'Goblin',
        prowlSubtypes: ['Goblin', 'Rogue'],
      })
      expect(getCardSpellSummary(card)).toMatchObject({
        offering: true,
        offeringSubtype: 'Rat',
        prowlSubtype: 'Goblin',
        prowlSubtypes: ['Goblin', 'Rogue'],
      })
    } finally {
    }
  })

  it('permits Mayhem casting from the graveyard only after the card was discarded this turn', () => {
    const seats = createSeats()
    const card = createSpell('mayhem', ['Mayhem'])
    seats[0].graveyardCards.push(card)
    seats[0].manaCounters.red = 1
    const state = createTurnState()
    const definition = {
      speed: 'sorcery',
      manaCost: { generic: 3 },
      mayhemCost: { red: 1 },
      instructions: [],
    }

    expect(castSpell(seats, state, 1, card.id, definition, {}, [], { sourceZone: 'mayhem' }))
      .toMatchObject({ ok: false })
    state.discardedCardIdsThisTurn = [card.id]
    expect(castSpell(seats, state, 1, card.id, definition, {}, [], { sourceZone: 'mayhem' }).ok)
      .toBe(true)
    expect(state.discardedCardIdsThisTurn).toEqual([])
    expect(seats[0].graveyardCards).toHaveLength(0)
  })

  it('tracks discarding a Mayhem card and moves it to the graveyard without opening a Madness choice', () => {
    const seats = createSeats()
    const card = createSpell('discarded-mayhem', ['Mayhem'])
    seats[0].handCards.push(card)
    const state = createTurnState()

    expect(discardMadnessCard(seats[0], card.id, state)).toMatchObject({
      ok: true,
      destination: 'graveyard',
    })
    expect(state.discardedCardIdsThisTurn).toEqual([card.id])
    expect(seats[0].graveyardCards).toContainEqual(card)
  })

  it('tracks a Mayhem card discarded to pay a Cycling cost', () => {
    const seats = createSeats()
    const card = {
      ...createSpell('cycling-mayhem', ['Mayhem', 'Cycling']),
      keywordCosts: { Cycling: { generic: 1 } },
    }
    seats[0].handCards.push(card)
    seats[0].manaCounters.colorless = 1
    const state = createTurnState()

    expect(cycleCard(seats, state, 1, card.id).ok).toBe(true)
    expect(state.discardedCardIdsThisTurn).toEqual([card.id])
    expect(seats[0].graveyardCards).toContainEqual(card)
  })

  it('requires combat damage to a player before paying Freerunning', () => {
    const seats = createSeats()
    const card = createSpell('freerunning', ['Freerunning'])
    seats[0].handCards.push(card)
    seats[0].manaCounters.blue = 1
    const definition = {
      speed: 'sorcery',
      manaCost: { generic: 3 },
      freerunningCost: { blue: 1 },
      instructions: [],
    }
    const state = createTurnState()

    expect(castSpell(seats, state, 1, card.id, definition, {}, [], { freerunning: true }))
      .toMatchObject({ ok: false })
    // ED6: 702.173a: the damage must come from an Assassin or a commander you controlled.
    state.combatDamageSeatIdsThisTurn = [1]
    state.prowlDamageThisTurn = [{ seatId: 1, subtypes: ['bear'], changeling: false }]
    expect(castSpell(seats, state, 1, card.id, definition, {}, [], { freerunning: true }))
      .toMatchObject({ ok: false })
    state.prowlDamageThisTurn.push({ seatId: 1, subtypes: ['human', 'assassin'], changeling: false })
    expect(castSpell(seats, state, 1, card.id, definition, {}, [], { freerunning: true }).ok)
      .toBe(true)
    expect(seats[0].manaCounters.blue).toBe(0)
  })

  it('requires combat damage from the defined creature subtype before paying Prowl', () => {
    const seats = createSeats()
    const card = createSpell('prowl', ['Prowl'])
    seats[0].handCards.push(card)
    seats[0].manaCounters.blue = 1
    const definition = {
      speed: 'sorcery',
      manaCost: { generic: 3 },
      prowlCost: { blue: 1 },
      prowlSubtypes: ['goblin', 'rogue'],
      instructions: [],
    }
    const state = createTurnState()

    expect(castSpell(seats, state, 1, card.id, definition, {}, [], { prowl: true }))
      .toMatchObject({ ok: false })
    state.prowlDamageThisTurn = [{ seatId: 1, subtypes: ['rogue'], changeling: false }]
    expect(castSpell(seats, state, 1, card.id, definition, {}, [], { prowl: true }).ok)
      .toBe(true)
  })

  it('records creature subtype damage from combat against a player', () => {
    const seats = createSeats()
    seats[0].battlefieldCards.push({
      id: 'attacker',
      name: 'Rogue',
      type_line: 'Creature — Elf Rogue',
      power: '2',
      toughness: '2',
      keywords: [],
      rotation: 90,
    })
    const state = createTurnState({
      step: 'combatDamage',
      attackers: [{ cardId: 'attacker', defenderSeatId: 2 }],
    })

    expect(resolveCombatDamage(seats, state).ok).toBe(true)
    expect(state.combatDamageSeatIdsThisTurn).toContain(1)
    expect(state.prowlDamageThisTurn).toContainEqual({
      seatId: 1,
      subtypes: ['elf', 'rogue'],
      changeling: false,
    })
  })

  it('sacrifices a matching Offering creature and reduces generic mana by its mana value', () => {
    const seats = createSeats()
    const card = createSpell('offering', ['Offering'])
    seats[0].handCards.push(card)
    seats[0].manaCounters.colorless = 2
    seats[0].battlefieldCards.push({
      id: 'elf',
      name: 'Elf',
      type_line: 'Creature — Elf',
      cmc: 2,
      power: '1',
      toughness: '1',
      rotation: 0,
    })
    const state = createTurnState({ activeSeatId: 2, step: 'combatDamage' })

    const result = castSpell(seats, state, 1, card.id, {
      speed: 'sorcery',
      manaCost: { generic: 4 },
      offeringSubtype: 'Elf',
      instructions: [],
    }, {}, [], { offeringSacrificeCardId: 'elf' })

    expect(result.ok).toBe(true)
    expect(seats[0].manaCounters.colorless).toBe(0)
    expect(seats[0].battlefieldCards).toHaveLength(0)
    expect(seats[0].graveyardCards.map((item) => item.id)).toContain('elf')
  })

  it("offers Miracle on a player's first actual draw and casts from that offer", () => {
    const seats = createSeats()
    const miracle = {
      ...createSpell('miracle', ['Miracle']),
      keywordCosts: { Miracle: { generic: 1 } },
    }
    seats[0].mainDeck.push(miracle)
    seats[0].manaCounters.colorless = 1
    const state = createTurnState()

    expect(performDrawEvent(seats, state, 1, 1).drawnCount).toBe(1)
    const drawnCard = seats[0].handCards[0]
    expect(state.pendingKeywordChoice).toMatchObject({
      kind: 'effect-decision',
      chooserSeatId: 1,
      decision: { type: 'castOffer', options: [expect.objectContaining({ id: drawnCard.id, zone: 'hand',
        manaCost: { generic: 1 } })] },
    })
    const cast = castSpell(seats, state, 1, drawnCard.id, {
      speed: 'sorcery',
      manaCost: { generic: 3 },
      instructions: [],
    }, {}, [], { sourceZone: 'effect' })

    expect(cast.ok, cast.error).toBe(true)
    expect(state.pendingKeywordChoice).toBeNull()
    expect(state.pendingProcedure).toBeUndefined()
    expect(state.stack).toHaveLength(1)
    expect(seats[0].manaCounters.colorless).toBe(0)
  })

  it('lets the Miracle chooser decline and prevents a later draw from opening a second choice', () => {
    const seats = createSeats()
    seats[0].mainDeck.push(
      createSpell('ordinary', []),
      {
      ...createSpell('miracle', ['Miracle']),
      keywordCosts: { Miracle: { generic: 1 } },
      },
    )
    const state = createTurnState()

    performDrawEvent(seats, state, 1, 1)
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: 'decline' }).ok).toBe(true)
    expect(performDrawEvent(seats, state, 1, 1).drawnCount).toBe(1)
    expect(state.pendingKeywordChoice).toBeNull()
  })

  it('offers Miracle on the first real draw after a Dredge replacement', () => {
    const seats = createSeats()
    const miracle = {
      ...createSpell('miracle', ['Miracle']),
      keywordCosts: { Miracle: { generic: 1 } },
    }
    seats[0].mainDeck.push(miracle)
    seats[0].graveyardCards.push({
      ...createSpell('dredge', ['Dredge']),
      keywordValues: { Dredge: 1 },
    })
    const state = createTurnState()
    expect(startDrawReplacement(seats, state, { seatId: 1, count: 1, sourceCardId: null,
      candidates: [{ id: 'dredge', name: 'dredge', seatId: 1 }] }, 'Dredge').status).toBe('waiting')

    expect(resolvePendingKeywordChoice(seats, state, 1, { value: 'draw' }).ok).toBe(true)
    expect(state.pendingKeywordChoice).toMatchObject({
      kind: 'effect-decision',
      chooserSeatId: 1,
      decision: { type: 'castOffer', options: [expect.objectContaining({ id: miracle.id })] },
    })
    expect(state.pendingProcedure).toMatchObject({ kind: 'miracle' })
    expect(seats[0].handCards[0]).toMatchObject({ id: miracle.id })
  })
})
