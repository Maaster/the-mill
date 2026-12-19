import { describe, expect, it } from 'vitest'
import { getBattlefieldTriggeredAbilities } from '../server/card-rules.mjs'
import {
  castSpell,
  queueTriggeredAbilities,
  resolvePendingKeywordChoice,
  resolveTopOfStack,
} from '../server/rules-engine.mjs'
import { getCardSpellDefinition } from '../server/card-rules.mjs'
import { deriveCardCharacteristics, isCreature } from '../server/rules-characteristics.mjs'

function createSeats(): any {
  return [1, 2].map((id) => ({
    id,
    resumeToken: `seat-${id}`,
    lifeTotal: 20,
    handCards: [],
    mainDeck: [],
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
    step: 'declareAttackers',
    prioritySeatId: 1,
    passedPrioritySeatIds: [],
    stack: [],
    continuousEffects: [],
    replacementEffects: [],
    attackers: [{ cardId: 'double-teamer', defenderSeatId: 2 }],
    ...overrides,
  }
}

describe('Compleated, Double team, Impending, Cipher, and Soulbond', () => {
  it('creates a tapped nonlegendary copy attacking the same opponent for Double team', () => {
    const seats = createSeats()
    const state = createTurnState()
    const creature: any = {
      id: 'double-teamer',
      name: 'Double Teamer',
      type_line: 'Legendary Creature — Human Warrior',
      keywords: ['Double team'],
      power: '3',
      toughness: '3',
      rotation: 0,
    }
    seats[0].battlefieldCards.push(creature)
    const event = { type: 'creature-attacks', cardId: creature.id, seatId: 1, targetSeatId: 2 }
    const definitions = getBattlefieldTriggeredAbilities(seats, [event], state)

    expect(definitions.some((ability) => ability.label === "Double Teamer's Double team")).toBe(true)
    queueTriggeredAbilities(seats, state, [event], definitions)

    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    const copy = seats[0].battlefieldCards.find((card) => card.id !== creature.id)
    expect(copy).toMatchObject({
      name: creature.name,
      rotation: 90,
      isToken: true,
    })
    expect(copy?.type_line).not.toMatch(/\bLegendary\b/)
    expect(copy?.keywords).toContain('Double team')
    expect(state.attackers).toContainEqual({ cardId: copy?.id, defenderSeatId: 2 })
    expect(creature.doubleTeamed).toBe(true)
  })

  it('lets Compleated replace Phyrexian mana with life and reduces starting loyalty', () => {
    const seats = createSeats()
    const state = createTurnState({ step: 'precombatMain', attackers: [] })
    const planeswalker = {
      id: 'compleated-walker',
      ownerSeatId: 1,
      name: 'Compleated Walker',
      type_line: 'Planeswalker — Phyrexian',
      keywords: ['Compleated'],
      mana_cost: '{2}{G/P}',
      loyalty: '4',
      cmc: 3,
    }
    seats[0].handCards.push(planeswalker)
    seats[0].manaCounters.colorless = 2

    const result = castSpell(
      seats,
      state,
      1,
      planeswalker.id,
      getCardSpellDefinition(planeswalker),
      {},
      [],
      { phyrexianLifePayments: { green: 1 } },
    )

    expect(result.ok).toBe(true)
    expect(state.stack[0].permanentType).toBe('planeswalker')
    expect(state.stack[0].compleatedLifeSymbolsPaid).toBe(1)
    expect(seats[0].lifeTotal).toBe(18)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].battlefieldCards[0].loyalty).toBe('2')
  })

  it('casts for Impending, stays noncreature with time counters, and becomes a creature at zero', () => {
    const seats = createSeats()
    const state = createTurnState({ step: 'precombatMain', attackers: [] })
    const creature: any = {
      id: 'impending-creature',
      ownerSeatId: 1,
      name: 'Impending Creature',
      type_line: 'Creature — Elemental',
      keywords: ['Impending'],
      power: '4',
      toughness: '4',
      mana_cost: '{2}{G}',
      keywordCosts: { Impending: { generic: 1 } },
      keywordValues: { Impending: 2 },
    }
    seats[0].handCards.push(creature)
    seats[0].manaCounters.colorless = 1

    const result = castSpell(seats, state, 1, creature.id, {
      speed: 'sorcery',
      permanentType: 'creature',
      manaCost: { generic: 2, green: 1 },
      impendingCost: { generic: 1 },
      impendingAmount: 2,
      instructions: [],
    }, {}, [], { impending: true })

    expect(result.ok).toBe(true)
    expect(state.stack[0].impendingPaid).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    const entered = seats[0].battlefieldCards[0]
    expect(entered.timeCounters).toBe(2)
    expect(isCreature(entered, deriveCardCharacteristics(entered))).toBe(false)

    for (let remaining = 1; remaining >= 0; remaining -= 1) {
      // SU1: at the beginning of its controller's end step (702.176a).
      const event = { type: 'turn-end-step-begins', seatId: 1 }
      queueTriggeredAbilities(seats, state, [event], getBattlefieldTriggeredAbilities(seats, [event], state))
      expect(resolveTopOfStack(seats, state).ok).toBe(true)
      expect(entered.timeCounters).toBe(remaining)
    }
    expect(isCreature(entered, deriveCardCharacteristics(entered))).toBe(true)
  })

  it('allows Soulbond to pair an entering creature with a controlled creature', () => {
    const seats = createSeats()
    const state = createTurnState({ step: 'precombatMain', attackers: [] })
    const soulbond: any = {
      id: 'soulbond',
      name: 'Soulbond',
      type_line: 'Creature — Human',
      keywords: ['Soulbond'],
      power: '2',
      toughness: '2',
    }
    const entering: any = {
      id: 'entering',
      name: 'Entering Creature',
      type_line: 'Creature — Spirit',
      power: '2',
      toughness: '2',
    }
    seats[0].battlefieldCards.push(soulbond, entering)
    const event = { type: 'permanent-entered', cardId: entering.id, seatId: 1 }
    queueTriggeredAbilities(seats, state, [event], getBattlefieldTriggeredAbilities(seats, [event], state))

    expect(resolveTopOfStack(seats, state).pendingKeywordChoice).toBe(true)
    expect(state.pendingKeywordChoice).toMatchObject({ kind: 'effect-decision', decision: { type: 'yesNo' } })
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: 'yes' }).ok).toBe(true)
    expect(soulbond.pairedCardId).toBe(entering.id)
    expect(entering.pairedCardId).toBe(soulbond.id)
  })

  it('encodes a Cipher spell and offers its copy after combat damage to a player', () => {
    const seats = createSeats()
    const state = createTurnState({ step: 'precombatMain', attackers: [] })
    const cipherSpell = {
      id: 'cipher-spell',
      ownerSeatId: 1,
      name: 'Shock',
      type_line: 'Instant',
      keywords: ['Cipher'],
      mana_cost: '{R}',
      cmc: 1,
    }
    const encodedCreature: any = {
      id: 'encoded-creature',
      name: 'Encoded Creature',
      type_line: 'Creature — Rogue',
      power: '2',
      toughness: '2',
    }
    seats[0].handCards.push(cipherSpell)
    seats[0].battlefieldCards.push(encodedCreature)
    seats[0].manaCounters.red = 1

    expect(castSpell(
      seats,
      state,
      1,
      cipherSpell.id,
      getCardSpellDefinition(cipherSpell),
      { targetSeatId: 2 },
    ).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).pendingKeywordChoice).toBe(true)
    expect(state.pendingKeywordChoice).toMatchObject({ kind: 'effect-decision', decision: { type: 'chooseObjects', min: 0, max: 1 } })
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: encodedCreature.id }).ok).toBe(true)
    expect(state.stack).toHaveLength(0)
    expect(seats[1].lifeTotal).toBe(18)
    expect(encodedCreature.cipherEncodedCardId).toBe(cipherSpell.id)
    expect(seats[0].exileCards[0].id).toBe(cipherSpell.id)

    const damageEvent = {
      type: 'damage-dealt',
      sourceCardId: encodedCreature.id,
      targetSeatId: 2,
      amount: 1,
      combatDamage: true,
    }
    queueTriggeredAbilities(
      seats,
      state,
      [damageEvent],
      getBattlefieldTriggeredAbilities(seats, [damageEvent], state),
    )
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(state.pendingKeywordChoice?.decision?.type).toBe('castOffer')
    const copy = state.pendingKeywordChoice.decision.options[0]
    expect(copy).toMatchObject({ copy: true, free: true, name: cipherSpell.name })
    // The copy is cast (choosing its target) and the trigger finishes first.
    const cast = castSpell(seats, state, 1, copy.id, copy.spellCard.rulesSpell, { targetSeatId: 2 }, [],
      { sourceZone: 'effect' })
    expect(cast.ok, cast.error).toBe(true)
    expect(state.stack).toHaveLength(1)
    expect(state.stack[0]).toMatchObject({ kind: 'spell', spellCopy: true })
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[1].lifeTotal).toBe(16)
    // The copy is not encoded again; the card stays exiled.
    expect(seats[0].exileCards.map((card) => card.id)).toEqual([cipherSpell.id])
  })
})
