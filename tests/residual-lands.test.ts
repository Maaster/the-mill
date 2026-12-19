import { describe, expect, it } from 'vitest'
import { asExecuted, compiled } from './support/compiled'
import {
  activateLandAbility,
  resolvePendingKeywordChoice,
  resolveTopOfStack,
  tapBasicLandForMana,
} from '../server/rules-engine.mjs'
import { getBattlefieldTriggeredAbilities, getCardLandRulesDefinition } from '../server/card-rules.mjs'
import { destroyPermanentForRules } from '../server/rules-state.mjs'
import {
  advanceCombatStep,
  advanceTurnWithCombat,
  declareAttacker,
} from '../server/combat-rules.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'

function createSeats(): any {
  return [1, 2].map((id) => ({
    id,
    resumeToken: `seat-${id}`,
    lifeTotal: 40,
    mainDeck: [],
    handCards: [],
    handCount: 0,
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 },
    battlefieldCards: [],
    battlefieldCount: 0,
    graveyardCards: [],
    graveyardCount: 0,
    exileCards: [],
    exileCount: 0,
  }))
}

function createState(overrides: Record<string, unknown> = {}): any {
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
    attackers: [],
    blockers: [],
    ...overrides,
  }
}

function createLand(name: string, id = name, typeLine = 'Land'): any {
  const card = {
    id,
    name,
    type_line: typeLine,
    mana_cost: '',
    cmc: 0,
    colors: [],
    keywords: [],
    keywordCosts: {},
    produced_mana: ['C'],
    oracle_text: '',
    card_faces: [],
    tokens: [],
    rotation: 0,
    ownerSeatId: 1,
  }
  return { ...card, landRulesDefinition: getCardLandRulesDefinition(card) }
}

describe('residual land cohorts', () => {
  it('Earthbends a land and returns it tapped after it dies', () => {
    const seats = createSeats()
    const state = createState()
    const source = createLand('Ba Sing Se')
    const target = createLand('Target land', 'target-land')
    seats[0].battlefieldCards.push(source, target)
    seats[0].manaCounters.colorless = 2
    seats[0].manaCounters.green = 1

    expect(activateLandAbility(seats, state, 1, source.id, 0, target.id).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(target).toMatchObject({
      type_line: 'Land Creature',
      power: '0',
      toughness: '0',
      plusOneCounters: 2,
      earthbendReturnPending: true,
    })
    expect(target.keywords).toContain('Haste')

    const death = destroyPermanentForRules(seats, state, target.id)
    expect(death?.event.earthbendReturn).toBe(true)
    queueTriggeredAbilities(
      seats,
      state,
      [death!.event],
      getBattlefieldTriggeredAbilities(seats, [death!.event], state),
    )
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].battlefieldCards).toContainEqual(expect.objectContaining({
      id: target.id,
      type_line: 'Land',
      rotation: 90,
    }))
    expect(seats[0].graveyardCards).toHaveLength(0)
  })

  it('exiles the selected seven cards for Sunken Palace and copies a paid activated ability', () => {
    const seats = createSeats()
    const state = createState()
    const palace = createLand('Sunken Palace')
    const abilitySource = createLand('Activated source', 'activated-source')
    abilitySource.landRulesDefinition = {
      activatedAbilities: [{
        kind: 'ruleSequence',
        manaCost: { generic: 0, blue: 1 },
        tapCost: false,
        sacrificeSource: false,
        instructions: [compiled({ type: 'drawCards', seatId: 1, count: 1 })],
      }],
    }
    const graveyardCards = Array.from({ length: 7 }, (_, index) => ({
      id: `graveyard-${index}`,
      name: `Graveyard card ${index}`,
      type_line: 'Sorcery',
      isToken: false,
    }))
    seats[0].battlefieldCards.push(palace, abilitySource)
    seats[0].graveyardCards.push(...graveyardCards)
    seats[0].graveyardCount = graveyardCards.length
    seats[0].manaCounters.colorless = 1
    seats[0].manaCounters.blue = 1

    const mana = tapBasicLandForMana(
      seats, state, 1, palace.id, undefined, 1, undefined, undefined, undefined,
      graveyardCards.map((card) => card.id),
    )
    expect(mana.ok).toBe(true)
    expect(seats[0].graveyardCards).toHaveLength(0)
    expect(seats[0].exileCards).toHaveLength(7)
    expect(seats[0].manaCounters.blue).toBe(1)

    const activation = activateLandAbility(seats, state, 1, abilitySource.id)
    expect(activation).toMatchObject({ ok: true, queuedTriggerCount: 1 })
    expect(state.stack).toHaveLength(2)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(state.stack).toHaveLength(2)
    expect(state.stack.at(-1)).toMatchObject({ kind: 'activatedAbility', abilityCopy: true })
    expect(asExecuted(state.stack.at(-1)?.instructions)).toEqual([compiled({ type: 'drawCards', seatId: 1, count: 1 })])
  })

  it('lets Sunken Palace choose a new legal target for a copied activated ability', () => {
    const seats = createSeats()
    const state = createState()
    const palace = createLand('Sunken Palace')
    const abilitySource = createLand('Activated source', 'activated-source')
    abilitySource.landRulesDefinition = {
      activatedAbilities: [{
        kind: 'ruleSequence',
        manaCost: { blue: 1 },
        tapCost: false,
        sacrificeSource: false,
        targetFilter: 'anyDamageTarget',
        instructions: [{
          type: 'effectProgram',
          targeted: false,
          targetCardId: 'targetCard',
          targetSeatId: 'targetSeat',
          amount: 2,
          program: [{
            op: 'dealDamage',
            amount: { slot: 'amount' },
            targetCardId: { slot: 'targetCardId' },
            targetSeatId: { slot: 'targetSeatId' },
          }],
        }],
      }],
    }
    const makeCreature = (id: string): any => ({
      id,
      name: id,
      type_line: 'Creature — Soldier',
      power: '2',
      toughness: '2',
      keywords: [],
      rotation: 0,
      ownerSeatId: 2,
    })
    const originalTarget = makeCreature('original-target')
    const newTarget = makeCreature('new-target')
    seats[0].battlefieldCards.push(palace, abilitySource)
    seats[0].graveyardCards.push(...Array.from({ length: 7 }, (_, index) => ({
      id: `graveyard-${index}`,
      name: `Graveyard card ${index}`,
      type_line: 'Sorcery',
      isToken: false,
    })))
    seats[0].graveyardCount = 7
    seats[1].battlefieldCards.push(originalTarget, newTarget)
    seats[0].manaCounters.colorless = 1
    seats[0].manaCounters.blue = 1

    expect(tapBasicLandForMana(
      seats, state, 1, palace.id, undefined, 1, undefined, undefined, undefined,
      seats[0].graveyardCards.map((card) => card.id),
    ).ok).toBe(true)
    expect(activateLandAbility(
      seats, state, 1, abilitySource.id, 0, originalTarget.id,
    )).toMatchObject({ ok: true, queuedTriggerCount: 1 })
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    const copy = state.stack.at(-1)
    expect(copy).toMatchObject({
      abilityCopy: true,
      copyTargetSelectionPending: true,
      targets: [{ cardId: originalTarget.id }],
    })

    expect(resolveTopOfStack(seats, state)).toMatchObject({
      ok: true,
      waitingForChoice: true,
    })
    expect(state.pendingKeywordChoice).toMatchObject({
      kind: 'effect-decision',
      decision: { type: 'chooseOption', options: expect.arrayContaining([
        expect.objectContaining({ value: 'keep' }),
        expect.objectContaining({ value: newTarget.id }),
      ]) },
    })
    expect(resolvePendingKeywordChoice(
      seats,
      state,
      1,
      { value: newTarget.id },
    ).ok).toBe(true)
    expect(copy?.targets).toEqual([
      expect.objectContaining({ cardId: newTarget.id }),
    ])
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[1].battlefieldCards).not.toContainEqual(
      expect.objectContaining({ id: newTarget.id }),
    )
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[1].battlefieldCards).not.toContainEqual(
      expect.objectContaining({ id: originalTarget.id }),
    )
  })

  it('prevents a creature from attacking if it attacked during its controller’s prior turn', () => {
    const seats = createSeats()
    const attacker = {
      id: 'attacker',
      name: 'Attacker',
      type_line: 'Creature — Soldier',
      power: '2',
      toughness: '2',
      keywords: [],
      rotation: 0,
      ownerSeatId: 1,
    }
    seats[0].battlefieldCards.push(attacker)
    seats[1].battlefieldCards.push(createLand('Halls of Mist'))
    const firstTurn = createState({
      step: 'declareAttackers',
      attackers: [],
      blockers: [],
    })
    expect(declareAttacker(seats, firstTurn, 1, attacker.id, 2).ok).toBe(true)

    const opponentTurn = advanceTurnWithCombat(seats, firstTurn)
    const nextPlayerTurn = advanceTurnWithCombat(seats, opponentTurn)
    const attackerTurn = {
      ...nextPlayerTurn,
      step: 'declareAttackers',
      prioritySeatId: 1,
      attackers: [],
      blockers: [],
    }
    expect(attacker.rotation).toBe(0)
    expect(declareAttacker(seats, attackerTurn, 1, attacker.id, 2)).toMatchObject({
      ok: false,
      error: expect.stringContaining('last turn'),
    })
  })

  it('keeps the creature when its controller pays {1} for The Tabernacle', () => {
    const seats = createSeats()
    let state = createState({ step: 'untap' })
    const creature = { id: 'creature', name: 'Creature', type_line: 'Creature — Soldier', power: '2', toughness: '2',
      keywords: [], ownerSeatId: 1 }
    seats[0].battlefieldCards.push(creature)
    seats[1].battlefieldCards.push(createLand('The Tabernacle at Pendrell Vale', 'tabernacle', 'Legendary Land'))
    state = advanceCombatStep(seats, state, getBattlefieldTriggeredAbilities).turnState
    seats[0].manaCounters.colorless = 1
    expect(resolveTopOfStack(seats, state)).toMatchObject({ ok: true, pendingKeywordChoice: true })
    expect(state.pendingKeywordChoice).toMatchObject({ kind: 'effect-decision',
      decision: { type: 'payCost', mana: { generic: 1 }, canPay: true } })
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: 'pay' }, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(state.stack).toHaveLength(0)
    expect(seats[0].battlefieldCards).toContainEqual(expect.objectContaining({ id: creature.id }))
    expect(seats[0].manaCounters.colorless).toBe(0)
  })

  it('offers the Tabernacle upkeep choice and destroys the creature when unpaid', () => {
    const seats = createSeats()
    let state = createState({ step: 'untap' })
    const creature = {
      id: 'creature',
      name: 'Creature',
      type_line: 'Creature — Soldier',
      power: '2',
      toughness: '2',
      keywords: [],
      ownerSeatId: 1,
    }
    seats[0].battlefieldCards.push(creature)
    seats[1].battlefieldCards.push(createLand('The Tabernacle at Pendrell Vale', 'tabernacle', 'Legendary Land'))
    const upkeep = advanceCombatStep(seats, state, getBattlefieldTriggeredAbilities)
    expect(upkeep.queuedTriggerCount).toBe(1)
    state = upkeep.turnState
    expect(resolveTopOfStack(seats, state)).toMatchObject({
      ok: true,
      pendingKeywordChoice: true,
    })
    expect(resolvePendingKeywordChoice(
      seats,
      state,
      1,
      { value: 'decline' },
      getBattlefieldTriggeredAbilities,
    ).ok).toBe(true)
    expect(seats[0].battlefieldCards).toHaveLength(0)
    expect(seats[0].graveyardCards).toContainEqual(expect.objectContaining({ id: creature.id }))
  })
})
