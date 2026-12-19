import { describe, expect, it } from 'vitest'
import { triggerTargetView } from './support/trigger-targets'
import {
  advanceCombatStep,
  declareBlocker,
} from '../server/combat-rules.mjs'
import {
  getBattlefieldTriggeredAbilities,
} from '../server/card-rules.mjs'
import {
  activateKeywordAbility,
  performStateBasedActions,
  queueTriggeredAbilities,
  resolvePendingKeywordChoice,
  resolveTopOfStack,
} from '../server/rules-engine.mjs'
import { deriveCardCharacteristics, isCreature } from '../server/rules-characteristics.mjs'
import { executeRuleInstruction } from '../server/rules-instructions.mjs'
import { compiled } from './support/compiled'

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
    step: 'precombatMain',
    prioritySeatId: 1,
    passedPrioritySeatIds: [],
    stack: [],
    continuousEffects: [],
    replacementEffects: [],
    ...overrides,
  }
}

describe('Aura Swap, Provoke, Reconfigure, Soulshift, and Umbra armor', () => {
  it('exchanges an attached Aura with an Aura in hand', () => {
    const seats = createSeats()
    const state = createTurnState({ step: 'declareBlockers' })
    const creature = { id: 'creature', name: 'Creature', type_line: 'Creature — Human', power: '2', toughness: '2' }
    const oldAura = {
      id: 'old-aura',
      name: 'Old Aura',
      type_line: 'Enchantment — Aura',
      keywords: ['Aura Swap'],
      keywordCosts: { 'Aura Swap': { generic: 0 } },
      attachedToCardId: creature.id,
      ownerSeatId: 1,
    }
    const newAura: any = { id: 'new-aura', name: 'New Aura', type_line: 'Enchantment — Aura', oracle_text: 'Enchant creature', ownerSeatId: 1 }
    seats[0].battlefieldCards.push(creature, oldAura)
    seats[0].handCards.push(newAura)

    expect(activateKeywordAbility(seats, state, 1, oldAura.id, 'auraSwap', newAura.id).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].handCards).toContain(oldAura)
    expect(seats[0].battlefieldCards).toContain(newAura)
    expect(newAura.attachedToCardId).toBe(creature.id)
  })

  it('untaps a Provoke target and enforces its block requirement when able', () => {
    const seats = createSeats()
    const state = createTurnState({
      step: 'declareAttackers',
      attackers: [
        { cardId: 'provoker', defenderSeatId: 2 },
        { cardId: 'other-attacker', defenderSeatId: 2 },
      ],
      blockers: [],
    })
    const attacker = {
      id: 'provoker',
      name: 'Provoker',
      type_line: 'Creature — Human',
      keywords: ['Provoke'],
      power: '2',
      toughness: '2',
    }
    const otherAttacker = {
      id: 'other-attacker',
      name: 'Other Attacker',
      type_line: 'Creature — Human',
      power: '2',
      toughness: '2',
    }
    const blocker = {
      id: 'provoked',
      name: 'Provoked Creature',
      type_line: 'Creature — Soldier',
      power: '2',
      toughness: '2',
      rotation: 90,
    }
    seats[0].battlefieldCards.push(attacker, otherAttacker)
    seats[1].battlefieldCards.push(blocker)
    const event = { type: 'creature-attacks', cardId: attacker.id, targetSeatId: 2 }
    queueTriggeredAbilities(seats, state, [event], getBattlefieldTriggeredAbilities(seats, [event], state))

    expect(state.pendingKeywordChoice?.decision?.type).toBe('chooseOption')
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: blocker.id }).ok).toBe(true)
    expect(blocker.rotation).toBe(90)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(blocker.rotation).toBe(0)
    state.step = 'declareBlockers'
    expect(declareBlocker(seats, state, 2, blocker.id, otherAttacker.id).ok).toBe(false)
    expect(declareBlocker(seats, state, 2, blocker.id, 'provoker').ok).toBe(true)
    const advanced = advanceCombatStep(seats, state)
    expect(advanced.ok).toBe(true)
    expect(advanced.turnState.provokeBlockRequirements).toEqual([])
  })

  it('keeps the optional Provoke decline choice when there are many legal targets', () => {
    const seats = createSeats()
    const state = createTurnState({
      attackers: [{ cardId: 'provoker', defenderSeatId: 2 }],
    })
    const attacker = {
      id: 'provoker',
      name: 'Provoker',
      type_line: 'Creature — Human',
      keywords: ['Provoke'],
      power: '2',
      toughness: '2',
    }
    seats[0].battlefieldCards.push(attacker)
    for (let index = 0; index < 205; index += 1) {
      seats[1].battlefieldCards.push({
        id: `defender-${index}`,
        name: `Defender ${index}`,
        type_line: 'Creature — Soldier',
        power: '2',
        toughness: '2',
      })
    }
    const event = { type: 'creature-attacks', cardId: attacker.id, targetSeatId: 2 }
    queueTriggeredAbilities(seats, state, [event], getBattlefieldTriggeredAbilities(seats, [event], state))

    // The generic optional target choice: at most 200 listed cards, and decline.
    expect(triggerTargetView(state)?.candidateCards).toHaveLength(200)
    expect(triggerTargetView(state)?.optionalSelection).toBe(true)
    expect(resolvePendingKeywordChoice(
      seats,
      state,
      1,
      { value: 'decline' },
    ).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
  }, 20_000)

  it('detaches a Reconfigure creature and removes its creature type while attached', () => {
    const seats = createSeats()
    const state = createTurnState()
    const equipment: any = {
      id: 'reconfigure',
      name: 'Reconfiguring Equipment',
      type_line: 'Artifact Creature — Equipment',
      keywords: ['Reconfigure'],
      keywordCosts: { Reconfigure: { generic: 0 } },
      power: '2',
      toughness: '2',
      ownerSeatId: 1,
    }
    const creature = { id: 'target', name: 'Target', type_line: 'Creature — Human', power: '2', toughness: '2' }
    seats[0].battlefieldCards.push(equipment, creature)

    expect(activateKeywordAbility(seats, state, 1, equipment.id, 'reconfigure', equipment.id).ok)
      .toBe(false)
    expect(activateKeywordAbility(seats, state, 1, equipment.id, 'reconfigure', creature.id).ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(equipment.attachedToCardId).toBe(creature.id)
    expect(isCreature(equipment, deriveCardCharacteristics(equipment))).toBe(false)

    expect(activateKeywordAbility(seats, state, 1, equipment.id, 'reconfigure').ok).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(equipment.attachedToCardId).toBeUndefined()
    expect(isCreature(equipment, deriveCardCharacteristics(equipment))).toBe(true)
  })

  it('returns a Spirit card of the allowed mana value with Soulshift', () => {
    const seats = createSeats()
    const state = createTurnState()
    const source = {
      id: 'soulshift-source',
      name: 'Soulshift Source',
      type_line: 'Creature — Spirit',
      keywords: ['Soulshift'],
      keywordValues: { Soulshift: 2 },
      cmc: 4,
    }
    const spirit = { id: 'spirit', name: 'Spirit', type_line: 'Creature — Spirit', cmc: 2 }
    const otherSpirit = { id: 'other-spirit', name: 'Other Spirit', type_line: 'Creature — Spirit', cmc: 1 }
    seats[0].graveyardCards.push(source, spirit, otherSpirit)
    seats[0].graveyardCount = 3
    const event = { type: 'creature-died', cardId: source.id, seatId: 1, name: source.name, typeLine: source.type_line }
    queueTriggeredAbilities(seats, state, [event], getBattlefieldTriggeredAbilities(seats, [event], state))

    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(state.pendingKeywordChoice).toMatchObject({ kind: 'effect-decision', decision: { type: 'chooseOption',
      options: [{ value: spirit.id }, { value: otherSpirit.id }] } })
    expect(resolvePendingKeywordChoice(seats, state, 1, { value: spirit.id }).ok).toBe(true)
    expect(seats[0].handCards).toContain(spirit)
    expect(seats[0].graveyardCards).not.toContain(spirit)
    expect(seats[0].graveyardCount).toBe(2)
    expect(seats[0].handCount).toBe(1)
  })

  it('queues multiple Soulshift triggers when the keyword appears more than once', () => {
    const seats = createSeats()
    const state = createTurnState()
    const source = {
      id: 'repeated-soulshift-source',
      name: 'Repeated Soulshift Source',
      type_line: 'Creature — Spirit',
      keywords: ['Soulshift'],
      keywordValues: { Soulshift: 2 },
      oracle_text: 'Soulshift 2, Soulshift 2',
      cmc: 4,
    }
    seats[0].graveyardCards.push(source)
    const event = {
      type: 'creature-died',
      cardId: source.id,
      seatId: 1,
      name: source.name,
      typeLine: source.type_line,
    }

    queueTriggeredAbilities(seats, state, [event], getBattlefieldTriggeredAbilities(seats, [event], state))

    expect(state.stack.filter((item) => item.kind === 'triggeredAbility')).toHaveLength(2)
  })

  it('uses Umbra armor against destruction and lethal damage, but not zero toughness', () => {
    const seats = createSeats()
    const state = createTurnState()
    const creature = { id: 'creature', name: 'Enchanted Creature', type_line: 'Creature — Bear', power: '2', toughness: '2' }
    const aura = {
      id: 'umbra',
      name: 'Umbra Aura',
      type_line: 'Enchantment — Aura',
      keywords: ['Umbra armor'],
      attachedToCardId: creature.id,
      ownerSeatId: 1,
    }
    seats[0].battlefieldCards.push(creature, aura)
    const events: Record<string, unknown>[] = []

    expect(executeRuleInstruction(seats, state, { controllerSeatId: 1 }, compiled({
      type: 'destroyCreature',
      targetCardId: creature.id,
    }), events)).toBeNull()
    expect(seats[0].battlefieldCards).toContain(creature)
    expect(seats[0].graveyardCards).toContain(aura)

    const lethalCreature = {
      id: 'lethal-creature',
      name: 'Lethal Creature',
      type_line: 'Creature — Bear',
      power: '2',
      toughness: '2',
      damageMarked: 2,
    }
    const lethalAura = {
      ...aura,
      id: 'lethal-umbra',
      attachedToCardId: lethalCreature.id,
    }
    seats[0].battlefieldCards.push(lethalCreature, lethalAura)
    performStateBasedActions(seats, state)
    expect(seats[0].battlefieldCards).toContain(lethalCreature)
    expect(lethalCreature.damageMarked).toBe(0)
    expect(seats[0].graveyardCards).toContain(lethalAura)

    const deathtouchCreature = {
      id: 'deathtouch-creature',
      name: 'Deathtouch Creature',
      type_line: 'Creature — Bear',
      power: '2',
      toughness: '4',
      deathtouchDamageMarked: true,
    }
    const deathtouchAura = {
      ...aura,
      id: 'deathtouch-umbra',
      attachedToCardId: deathtouchCreature.id,
    }
    seats[0].battlefieldCards.push(deathtouchCreature, deathtouchAura)
    performStateBasedActions(seats, state)
    expect(seats[0].battlefieldCards).toContain(deathtouchCreature)
    expect(deathtouchCreature.deathtouchDamageMarked).toBe(false)
    expect(seats[0].graveyardCards).toContain(deathtouchAura)

    const zeroToughnessCreature = {
      id: 'zero-toughness',
      name: 'Zero Toughness',
      type_line: 'Creature — Bear',
      power: '2',
      toughness: '0',
    }
    const zeroToughnessAura = {
      ...aura,
      id: 'zero-umbra',
      attachedToCardId: zeroToughnessCreature.id,
    }
    seats[0].battlefieldCards.push(zeroToughnessCreature, zeroToughnessAura)
    performStateBasedActions(seats, state)
    expect(seats[0].battlefieldCards).not.toContain(zeroToughnessCreature)
    expect(seats[0].battlefieldCards).not.toContain(zeroToughnessAura)
  })
})
