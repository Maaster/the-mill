import { describe, expect, it } from 'vitest'
import {
  activateKeywordAbility,
  castSpell,
  deriveCardCharacteristics,
  getKeywordValue,
  resolvePendingKeywordChoice,
  resolveTopOfStack,
} from '../server/rules-engine.mjs'
import { advanceCombatStep } from '../server/combat-rules.mjs'
import {
  getBattlefieldTriggeredAbilities,
  getCardKeywordAbilitySummary,
  getCardSpellDefinition,
} from '../server/card-rules.mjs'
import { compiled } from './support/compiled'

function createSeats(): any {
  return [1, 2].map((id) => ({
    id,
    resumeToken: `seat-${id}`,
    lifeTotal: 20,
    mainDeck: [
      { id: `library-${id}-1`, name: 'Library card one' },
      { id: `library-${id}-2`, name: 'Library card two' },
      { id: `library-${id}-3`, name: 'Library card three' },
    ],
    handCards: [],
    handCount: 0,
    battlefieldCards: [],
    graveyardCards: [],
    graveyardCount: 0,
    exileCards: [],
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
  }))
}

function createTurnState(step = 'precombatMain'): any {
  return {
    turnNumber: 1,
    activeSeatId: 1,
    rulesEnabled: true,
    step,
    prioritySeatId: 1,
    passedPrioritySeatIds: [],
    stack: [],
    continuousEffects: [],
    replacementEffects: [],
  }
}

describe('Demonstrate, Disguise, Dredge, Epic, Exhaust, and Dash', () => {
  it('copies a Demonstrate spell for its caster and the chosen opponent and resolves controller-relative effects', () => {
    const seats = createSeats()
    const card: any = {
      id: 'demonstrate-spell',
      name: 'Demonstrate spell',
      type_line: 'Sorcery',
      keywords: ['Demonstrate'],
      ownerSeatId: 1,
    }
    seats[0].handCards.push(card)
    seats[0].manaCounters.colorless = 1
    const state = createTurnState()
    const definition = {
      speed: 'sorcery' as const,
      manaCost: { generic: 1 },
      demonstrate: true,
      instructions: [compiled({ type: 'gainLife', seatId: 'controller', amount: 3 })],
    }

    expect(castSpell(seats, state, 1, card.id, definition).ok).toBe(true)
    // The Demonstrate trigger goes on the stack above the spell.
    expect(state.stack.map((item) => item.label)).toEqual(['Demonstrate spell', "Demonstrate spell's Demonstrate"])
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(state.pendingKeywordChoice?.decision).toMatchObject({ type: 'yesNo', chooserSeatId: 1 })
    // With one opponent, that opponent is chosen.
    const copied = resolvePendingKeywordChoice(seats, state, 1, { value: 'yes' })
    expect(copied.ok, copied.error).toBe(true)
    expect(state.stack.map((item) => item.controllerSeatId)).toEqual([1, 1, 2])

    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[1].lifeTotal).toBe(23)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].lifeTotal).toBe(23)
    expect(seats[0].graveyardCards).toHaveLength(0)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].lifeTotal).toBe(26)
    expect(seats[0].graveyardCards).toHaveLength(1)
  })

  it('lets the Demonstrate caster choose among opponents, or decline to copy', () => {
    const cast = (seats: ReturnType<typeof createSeats>) => {
      const card: any = { id: 'demonstrate-two', name: 'Demonstrate two', type_line: 'Sorcery', keywords: ['Demonstrate'],
        ownerSeatId: 1 }
      seats[0].handCards.push(card)
      seats[0].manaCounters.colorless = 1
      const state = createTurnState()
      expect(castSpell(seats, state, 1, card.id, { speed: 'sorcery' as const, manaCost: { generic: 1 },
        demonstrate: true, instructions: [compiled({ type: 'gainLife', seatId: 'controller', amount: 1 })] }).ok).toBe(true)
      expect(resolveTopOfStack(seats, state).ok).toBe(true)
      return state
    }
    const seats = createSeats()
    seats.push({ ...structuredClone(seats[1]), id: 3, resumeToken: 'seat-3' })
    const state = cast(seats)
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: 'yes' }).ok).toBe(true)
    expect(state.pendingKeywordChoice?.decision).toMatchObject({ type: 'choosePlayer', chooserSeatId: 1 })
    const chosen = resolvePendingKeywordChoice(seats, state, 1, { seatId: 3 })
    expect(chosen.ok, chosen.error).toBe(true)
    expect(state.stack.map((item) => item.controllerSeatId)).toEqual([1, 1, 3])

    const declineSeats = createSeats()
    const declined = cast(declineSeats)
    expect(resolvePendingKeywordChoice(declineSeats, declined, 1, { value: 'no' }).ok).toBe(true)
    expect(declined.stack.map((item) => item.controllerSeatId)).toEqual([1])
  })

  it('casts Disguise face down with Ward {2} and turns it face up for its Disguise cost', () => {
    const seats = createSeats()
    const card: any = {
      id: 'disguised-creature',
      name: 'Disguised creature',
      type_line: 'Creature — Beast',
      keywords: ['Disguise', 'Trample'],
      keywordCosts: { Disguise: { generic: 2 } },
      power: '4',
      toughness: '4',
      colors: ['G'],
      ownerSeatId: 1,
      rotation: 0,
      x: 50,
      y: 50,
    }
    seats[0].handCards.push(card)
    // CW6: a face-down spell costs {3} (702.168a), not its disguise cost.
    seats[0].manaCounters.green = 3
    const state = createTurnState()
    const definition = {
      speed: 'sorcery' as const,
      permanentType: 'creature' as const,
      manaCost: { green: 1 },
      disguiseCost: { generic: 2 },
      instructions: [],
    }

    expect(castSpell(seats, state, 1, card.id, definition, {}, [], { disguise: true }).ok).toBe(true)
    expect(seats[0].manaCounters.green).toBe(0)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    const disguised = seats[0].battlefieldCards[0]
    expect(disguised).toMatchObject({ isFlipped: true, isDisguisedFaceDown: true })
    expect(deriveCardCharacteristics(disguised, [], seats, state)).toMatchObject({
      power: 2,
      toughness: 2,
      typeLine: 'Creature',
      colors: [],
      keywords: ['Ward'],
    })
    expect(getKeywordValue(disguised, 'Ward')).toBe(2)
    expect(getCardKeywordAbilitySummary(disguised, seats)?.disguise?.manaCost)
      .toEqual({ generic: 2 })

    seats[0].manaCounters.green = 2
    expect(activateKeywordAbility(seats, state, 1, disguised.id, 'disguise').ok).toBe(true)
    expect(disguised).toMatchObject({ isFlipped: false })
    expect(disguised.isDisguisedFaceDown).toBeUndefined()
    expect(deriveCardCharacteristics(disguised, [], seats, state)).toMatchObject({
      power: 4,
      toughness: 4,
      typeLine: 'Creature — Beast',
      colors: ['G'],
      keywords: ['Disguise', 'Trample'],
    })
  })

  it('replaces a draw-step draw with Dredge, milling cards and returning the selected card', () => {
    const seats = createSeats()
    const dredgeCard = {
      id: 'dredge-card',
      name: 'Dredge card',
      keywords: ['Dredge'],
      keywordValues: { Dredge: 2 },
    }
    seats[0].graveyardCards.push(dredgeCard)
    seats[0].graveyardCount = 1
    const state = createTurnState('upkeep')

    const drawStep = advanceCombatStep(seats, state)
    expect(drawStep).toMatchObject({ ok: true, pendingKeywordChoice: true })
    expect(drawStep.turnState.pendingKeywordChoice).toMatchObject({
      kind: 'effect-decision',
      sourceCardName: 'Dredge',
      decision: { type: 'chooseOption', options: [{ value: 'draw', label: 'Draw normally' },
        expect.objectContaining({ value: dredgeCard.id })] },
    })
    expect(resolvePendingKeywordChoice(
      seats,
      drawStep.turnState,
      1,
      { value: dredgeCard.id },
    ).ok).toBe(true)

    expect(seats[0].handCards).toContainEqual(expect.objectContaining({ id: dredgeCard.id }))
    expect(seats[0].handCount).toBe(seats[0].handCards.length)
    expect(seats[0].mainDeck).toHaveLength(1)
    expect(seats[0].deckCount).toBe(1)
    expect(seats[0].graveyardCards).toHaveLength(2)
    expect(seats[0].graveyardCount).toBe(2)
  })

  it('locks spellcasting after Epic resolves and copies the spell at future upkeeps', () => {
    const seats = createSeats()
    const epic = {
      id: 'epic-spell',
      name: 'Epic spell',
      type_line: 'Sorcery',
      keywords: ['Epic'],
      ownerSeatId: 1,
    }
    seats[0].handCards.push(epic)
    seats[0].manaCounters.colorless = 1
    const state = createTurnState()
    const definition = {
      speed: 'sorcery' as const,
      manaCost: { generic: 1 },
      epic: true,
      instructions: [compiled({ type: 'gainLife', seatId: 'controller', amount: 2 })],
    }

    expect(castSpell(seats, state, 1, epic.id, definition).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(state.epicLockedSeatIds).toContain(1)
    expect(state.epicSpells).toHaveLength(1)
    expect(seats[0].lifeTotal).toBe(22)
    expect(castSpell(seats, state, 1, 'another-spell', definition).error).toMatch(/Epic prevents/)

    const upkeep = advanceCombatStep(seats, { ...state, step: 'untap', turnNumber: 2 })
    expect(upkeep.turnState.stack).toHaveLength(1)
    expect(upkeep.turnState.stack?.[0]).toMatchObject({ spellCopy: true, epicCopy: true })
    expect(resolveTopOfStack(seats, upkeep.turnState).ok).toBe(true)
    expect(seats[0].lifeTotal).toBe(24)
    expect(seats[0].graveyardCards).toHaveLength(1)
    expect(upkeep.turnState.epicSpells).toHaveLength(1)
  })

  it('requires a structured Exhaust cost and effect before activating the ability', () => {
    const seats = createSeats()
    const card: any = {
      id: 'unsupported-exhaust',
      name: 'Unsupported Exhaust',
      type_line: 'Creature',
      keywords: ['Exhaust'],
      keywordCosts: { Exhaust: { generic: 1 } },
      ownerSeatId: 1,
      rotation: 0,
    }
    seats[0].battlefieldCards.push(card)
    seats[0].manaCounters.colorless = 1

    const result = activateKeywordAbility(seats, createTurnState(), 1, card.id, 'exhaust')
    expect(result).toMatchObject({ ok: false })
    expect(seats[0].manaCounters.colorless).toBe(1)
    expect(card.exhaustUsedAbilityIndexes).toBeUndefined()
  })

  it('allows each structured Exhaust ability once independently', () => {
    const seats = createSeats()
    const card: any = {
      id: 'exhaust-fixture',
      name: 'Exhaust Fixture',
      type_line: 'Creature',
      keywords: ['Exhaust'],
      keywordCosts: { Exhaust: [{ generic: 1 }, { green: 1 }] },
      ownerSeatId: 1,
      rotation: 0,
      plusOneCounters: 0,
    }
    const definitionKey = 'manual:Exhaust Fixture'
    seats[0].battlefieldCards.push(card)
    seats[0].manaCounters.white = 1
    seats[0].manaCounters.green = 1
    const state = createTurnState()

    try {
      expect(activateKeywordAbility(seats, state, 1, card.id, 'exhaust', undefined, [], [], 0).ok).toBe(true)
      expect(activateKeywordAbility(seats, state, 1, card.id, 'exhaust', undefined, [], [], 0))
        .toMatchObject({ ok: false, error: 'This Exhaust ability has already been activated.' })
      expect(activateKeywordAbility(seats, state, 1, card.id, 'exhaust', undefined, [], [], 1))
        .toMatchObject({ ok: true })
      expect(card.exhaustUsedAbilityIndexes).toEqual([0, 1])
      expect(seats[0].manaCounters.white).toBe(0)
      expect(seats[0].manaCounters.green).toBe(0)

      expect(resolveTopOfStack(seats, state).ok).toBe(true)
      expect(resolveTopOfStack(seats, state).ok).toBe(true)
      expect(card.plusOneCounters).toBe(3)
      expect(activateKeywordAbility(seats, state, 1, card.id, 'exhaust', undefined, [], [], 1).ok).toBe(false)
    } finally {
    }
  })

  it('casts Mardu Scout for Dash, grants haste, and returns it to hand at end step', () => {
    const seats = createSeats()
    const scout = {
      id: 'mardu-scout',
      name: 'Mardu Scout',
      type_line: 'Creature — Goblin Scout',
      scryfall_uri: 'manual:Mardu Scout',
      keywords: ['Dash'],
      ownerSeatId: 1,
      power: '3',
      toughness: '1',
    }
    seats[0].handCards.push(scout)
    seats[0].manaCounters.red = 2
    seats[0].manaCounters.colorless = 2
    const state = createTurnState()

    expect(castSpell(
      seats,
      state,
      1,
      scout.id,
      getCardSpellDefinition(scout),
      {},
      [],
      { dash: true },
    ).ok).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[0].battlefieldCards[0]).toMatchObject({
      id: scout.id,
      dashHasteUntilTurnEnd: true,
      dashReturnTurnNumber: 1,
    })

    const postcombat = advanceCombatStep(
      seats,
      { ...state, step: 'endOfCombat', damageResolved: true },
      getBattlefieldTriggeredAbilities,
    )
    expect(postcombat.turnState.step).toBe('postcombatMain')
    const endStep = advanceCombatStep(
      seats,
      postcombat.turnState,
      getBattlefieldTriggeredAbilities,
    )
    expect(endStep.turnState.step).toBe('endStep')
    expect(endStep.queuedTriggerCount).toBe(1)
    expect(resolveTopOfStack(seats, endStep.turnState, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(seats[0].battlefieldCards).toHaveLength(0)
    expect(seats[0].handCards).toContainEqual(expect.objectContaining({ id: scout.id }))
  })
})
