import { describe, expect, it } from 'vitest'
import {
  advanceCombatStep,
  advanceTurnWithCombat,
} from '../server/combat-rules.mjs'
import {
  arePartnerCommanders,
  getBattlefieldTriggeredAbilities,
  getCardKeywordAbilitySummary,
  getCardSpellDefinition,
} from '../server/card-rules.mjs'
import {
  activateKeywordAbility,
  castSpell,
  resolvePendingKeywordChoice,
  resolveTopOfStack,
} from '../server/rules-engine.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'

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

function registerSpell(cardName: string, spell: Record<string, unknown>) {
  const uri = `manual:${cardName}`
  return uri
}

describe('Choose a Background, Increment, Level Up, Paradigm, and Gift', () => {
  it('pairs Choose a Background commanders with Backgrounds in either order', () => {
    const commander = { name: 'Background Commander', keywords: ['Choose a Background'] }
    const background = {
      name: 'Helpful Background',
      type_line: 'Legendary Enchantment — Background',
      keywords: [],
    }

    expect(arePartnerCommanders(commander, background)).toBe(true)
    expect(arePartnerCommanders(background, commander)).toBe(true)
    expect(arePartnerCommanders(commander, { ...background, type_line: 'Legendary Enchantment' }))
      .toBe(false)
  })

  it('triggers Increment from the mana actually spent when it exceeds current power or toughness', () => {
    const seats = createSeats()
    const incrementCreature = {
      id: 'increment-creature',
      name: 'Increment Creature',
      type_line: 'Creature — Human',
      keywords: ['Increment'],
      power: '2',
      toughness: '3',
      plusOneCounters: 0,
      ownerSeatId: 1,
      rotation: 0,
    }
    const spell = {
      id: 'increment-test-spell',
      name: 'Test Spell',
      type_line: 'Sorcery',
      keywords: [],
      ownerSeatId: 1,
    }
    seats[0].battlefieldCards.push(incrementCreature)
    seats[0].handCards.push(spell)
    seats[0].manaCounters.colorless = 3
    const state = createTurnState()

    expect(castSpell(
      seats,
      state,
      1,
      spell.id,
      { speed: 'sorcery', manaCost: { generic: 3 }, instructions: [] },
      {},
      getBattlefieldTriggeredAbilities,
    ).ok).toBe(true)
    expect(state.stack).toContainEqual(expect.objectContaining({
      kind: 'triggeredAbility',
      label: "Increment Creature's Increment",
    }))
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(incrementCreature.plusOneCounters).toBe(1)
  })

  it('activates Level Up at sorcery speed and derives the active level band', () => {
    const seats = createSeats()
    const creature: any = {
      id: 'level-up-creature',
      name: 'Level Up Creature',
      type_line: 'Creature — Human',
      keywords: ['Level Up', 'Flying', 'Vigilance'],
      keywordCosts: {
        'Level up': { generic: 2, white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
      },
      oracle_text: 'Level up {2}\nLEVEL 2-3\n3/3\nFlying\nLEVEL 4+\n4/4\nFlying, vigilance',
      power: '1',
      toughness: '1',
      ownerSeatId: 1,
      enteredTurnNumber: 0,
      rotation: 0,
    }
    seats[0].battlefieldCards.push(creature)
    seats[0].manaCounters.colorless = 4
    const state = createTurnState()

    expect(getCardKeywordAbilitySummary(creature)?.levelUp).toMatchObject({
      sourceZone: 'battlefield',
      manaCost: { generic: 2 },
      sorcerySpeed: true,
    })
    expect(deriveCardCharacteristics(creature).keywords).not.toContain('Flying')
    expect(activateKeywordAbility(seats, state, 1, creature.id, 'levelUp').ok).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(creature.levelCounters).toBe(1)
    expect(activateKeywordAbility(seats, state, 1, creature.id, 'levelUp').ok).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)

    expect(deriveCardCharacteristics(creature)).toMatchObject({
      power: 3,
      toughness: 3,
      keywords: expect.arrayContaining(['Flying']),
    })
    expect(deriveCardCharacteristics(creature).keywords).not.toContain('Vigilance')
  })

  it('validates a Gift opponent and draws for the chosen recipient before resolving the spell', () => {
    const seats = createSeats()
    const name = 'Gift Card Draw'
    const uri = registerSpell(name, {
      speed: 'sorcery',
      manaCost: { generic: 0 },
      instructions: [],
    })
    const card = {
      id: 'gift-card-draw',
      name,
      type_line: 'Sorcery',
      keywords: ['Gift'],
      oracle_text: 'Gift a card (You may promise an opponent a Gift. If you do, they draw a card before its other effects.)',
      scryfall_uri: uri,
      ownerSeatId: 1,
    }
    seats[0].handCards.push(card)
    seats[1].mainDeck.push({ id: 'gift-recipient-draw', name: 'Drawn Card' })
    const state = createTurnState()

    try {
      expect(getCardSpellDefinition(card)?.gift).toMatchObject({
        kind: 'card',
        timing: 'beforeEffects',
      })
      expect(castSpell(
        seats,
        state,
        1,
        card.id,
        getCardSpellDefinition(card)!,
        {},
        [],
        { giftPromised: true, giftTargetSeatId: 1 },
      )).toMatchObject({ ok: false })
      expect(castSpell(
        seats,
        state,
        1,
        card.id,
        getCardSpellDefinition(card)!,
        {},
        [],
        { giftPromised: true, giftTargetSeatId: 2 },
      ).ok).toBe(true)
      expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
      expect(seats[1].handCards.map((item) => item.id)).toContain('gift-recipient-draw')
    } finally {
    }
  })

  it('creates an imported tapped Gift token for the recipient when the permanent enters', () => {
    const seats = createSeats()
    const name = 'Gift Fish Creator'
    const uri = registerSpell(name, {
      speed: 'sorcery',
      permanentType: 'creature',
      manaCost: { generic: 0 },
      instructions: [],
    })
    const card = {
      id: 'gift-fish-creator',
      name,
      type_line: 'Creature — Merfolk',
      keywords: ['Gift'],
      oracle_text: 'Gift a tapped Fish (You may promise an opponent a Gift. If you do, they create a tapped Fish token when this creature enters.)',
      tokens: [{
        name: 'Fish',
        type_line: 'Token Creature — Fish',
        scryfall_uri: 'manual:fish-token',
        power: '1',
        toughness: '1',
      }],
      scryfall_uri: uri,
      ownerSeatId: 1,
      power: '2',
      toughness: '2',
    }
    seats[0].handCards.push(card)
    const state = createTurnState()

    try {
      expect(getCardSpellDefinition(card)?.gift).toMatchObject({
        kind: 'token',
        timing: 'enters',
        tokenName: 'Fish',
        tapped: true,
      })
      expect(castSpell(
        seats,
        state,
        1,
        card.id,
        getCardSpellDefinition(card)!,
        {},
        [],
        { giftPromised: true, giftTargetSeatId: 2 },
      ).ok).toBe(true)
      expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
      expect(state.stack).toHaveLength(1)
      expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
      expect(seats[1].battlefieldCards).toContainEqual(expect.objectContaining({
        name: 'Fish',
        isToken: true,
        rotation: 90,
      }))
    } finally {
    }
  })

  it('queues an extra turn for the Gift recipient after the current turn', () => {
    const seats = createSeats()
    const name = 'Gift Extra Turn'
    const uri = registerSpell(name, {
      speed: 'sorcery',
      manaCost: { generic: 0 },
      instructions: [],
    })
    const card = {
      id: 'gift-extra-turn',
      name,
      type_line: 'Sorcery',
      keywords: ['Gift'],
      oracle_text: 'Gift an extra turn (You may promise an opponent an extra turn. If you do, they take an extra turn after this one.)',
      scryfall_uri: uri,
      ownerSeatId: 1,
    }
    seats[0].handCards.push(card)
    const state = createTurnState()

    try {
      expect(castSpell(
        seats,
        state,
        1,
        card.id,
        getCardSpellDefinition(card)!,
        {},
        [],
        { giftPromised: true, giftTargetSeatId: 2 },
      ).ok).toBe(true)
      expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
      expect(state.extraTurnSeatIds).toEqual([2])
      expect(advanceTurnWithCombat(seats, state).activeSeatId).toBe(2)
    } finally {
    }
  })

  it('exiles a resolved Paradigm spell and offers its copy in each precombat main phase', () => {
    const seats = createSeats()
    const name = 'Paradigm Test'
    const uri = registerSpell(name, {
      speed: 'sorcery',
      manaCost: { generic: 1 },
      instructions: [],
    })
    const card = {
      id: 'paradigm-test',
      name,
      type_line: 'Sorcery',
      keywords: ['Paradigm'],
      scryfall_uri: uri,
      ownerSeatId: 1,
    }
    seats[0].handCards.push(card)
    seats[0].manaCounters.colorless = 1
    let state = createTurnState()

    try {
      expect(castSpell(
        seats,
        state,
        1,
        card.id,
        getCardSpellDefinition(card)!,
      ).ok).toBe(true)
      expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
      expect(seats[0].exileCards.map((item) => item.id)).toContain(card.id)
      expect(state.paradigmSpells).toHaveLength(1)

      state = {
        ...state,
        step: 'draw',
        prioritySeatId: 1,
      }
      const advanced = advanceCombatStep(seats, state, getBattlefieldTriggeredAbilities)
      expect(advanced.ok).toBe(true)
      state = advanced.turnState
      expect(state.step).toBe('precombatMain')
      expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
      expect(state.pendingKeywordChoice).toMatchObject({ chooserSeatId: 1, decision: { type: 'castOffer' } })
      const copy = state.pendingKeywordChoice.decision.options[0]
      expect(copy).toMatchObject({ copy: true, free: true, name })
      const cast = castSpell(seats, state, 1, copy.id, copy.spellCard.rulesSpell, {},
        getBattlefieldTriggeredAbilities, { sourceZone: 'effect' })
      expect(cast.ok, cast.error).toBe(true)
      expect(state.stack).toHaveLength(1)
      expect(state.stack.at(-1)).toMatchObject({ kind: 'spell', spellCopy: true })
      expect(seats[0].exileCards.map((item) => item.id)).toContain(card.id)
      expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
      expect(state.paradigmSpells).toHaveLength(1)
    } finally {
    }
  })
})
