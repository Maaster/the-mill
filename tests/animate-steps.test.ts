import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { deriveCardCharacteristics, isCreature } from '../server/rules-characteristics.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility, queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// AN4: Animate steps that make a permanent an N/N creature with fixed values,
// keeping its other types (layer 4) and setting its base power and toughness
// (layer 7b).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Wakeroot Elemental', 'Still Life', 'Answered Prayers', "Tawnos's Tinkering",
    'Grizzly Bears', 'Forest', 'Jump Scare', 'Dragonsoul Knight',
    'Wind Shear', 'Cyberdrive Awakener', 'Root Manipulation', 'Sol Ring', 'Serra Angel',
    'Opal Caryatid'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const put = (name: string, id: string) => {
    const card = copy(name, id)
    seats[0].battlefieldCards.push(card)
    return card
  }
  const resolveAll = () => {
    while (state.stack.length > 0) {
      const resolved: any = resolveTopOfStack(seats, state)
      expect(resolved.ok, resolved.error).toBe(true)
      queueTriggeredAbilities(seats, state, resolved.events ?? [], getBattlefieldTriggeredAbilities)
    }
  }
  let spells = 0
  const cast = (name: string, targets: object = {}, seatId = 1) => {
    spells += 1
    const spell = copy(name, `spell-${spells}`, seatId)
    seats[seatId - 1].handCards.push(spell)
    const response: any = castSpell(seats, state, seatId, spell.id, getCardSpellDefinition(spell), targets,
      getBattlefieldTriggeredAbilities)
    expect(response.ok, response.error).toBe(true)
    resolveAll()
  }
  const activate = (cardId: string, targetCardId?: string) => {
    const response: any = activateLandAbility(seats, state, 1, cardId, 0, targetCardId)
    expect(response.ok, response.error).toBe(true)
    resolveAll()
  }
  const characteristics = (card: any) => deriveCardCharacteristics(card, state.continuousEffects, seats, state)
  return { seats, state, put, cast, activate, characteristics, resolveAll }
}

describe('Animate steps that make a permanent a creature', () => {
  it('untaps a land and makes it a 5/5 Elemental creature with haste that is still a land, for good (Wakeroot Elemental)', () => {
    const game = table()
    game.put('Wakeroot Elemental', 'wakeroot')
    const forest = game.put('Forest', 'forest')
    forest.rotation = 90
    game.activate('wakeroot', 'forest')
    expect(forest.rotation).toBe(0)
    const result = game.characteristics(forest)
    expect(isCreature(forest, result)).toBe(true)
    expect(result.typeLine).toMatch(/^Basic Land Creature — Forest Elemental$/)
    expect([result.power, result.toughness]).toEqual([5, 5])
    expect(result.keywords).toContain('Haste')
    expect(game.state.continuousEffects.filter((effect: any) => effect.targetCardId === 'forest')
      .every((effect: any) => effect.duration === 'permanent')).toBe(true)
  })

  it('makes itself a 4/3 Centaur creature that is still an enchantment until end of turn (Still Life)', () => {
    const game = table()
    const stillLife = game.put('Still Life', 'still-life')
    expect(isCreature(stillLife, game.characteristics(stillLife))).toBe(false)
    game.activate('still-life')
    const result = game.characteristics(stillLife)
    expect(result.typeLine).toBe('Enchantment Creature — Centaur')
    expect([result.power, result.toughness]).toEqual([4, 3])
    expect(game.state.continuousEffects.filter((effect: any) => effect.targetCardId === 'still-life')
      .every((effect: any) => effect.duration === 'untilEndOfTurn')).toBe(true)
  })

  it('gains 1 life and becomes a 3/3 flying Angel only while it isn\'t a creature (Answered Prayers)', () => {
    const game = table()
    const prayers = game.put('Answered Prayers', 'prayers')
    game.cast('Grizzly Bears')
    expect(game.seats[0].lifeTotal).toBe(21)
    const result = game.characteristics(prayers)
    expect(result.typeLine).toBe('Enchantment Creature — Angel')
    expect([result.power, result.toughness]).toEqual([3, 3])
    expect(result.keywords).toContain('Flying')
    // Already a creature: it gains life, and nothing more is applied.
    const effects = game.state.continuousEffects.length
    game.cast('Grizzly Bears')
    expect(game.seats[0].lifeTotal).toBe(22)
    expect(game.state.continuousEffects.length).toBe(effects)
  })

  it('makes a noncreature target a 0/0 creature with its two counters, and leaves a creature as it is (Tawnos\'s Tinkering)', () => {
    const game = table()
    const forest = game.put('Forest', 'forest')
    forest.rotation = 90
    game.cast("Tawnos's Tinkering", { targetCardId: 'forest' })
    expect(forest.rotation).toBe(0)
    const result = game.characteristics(forest)
    expect(isCreature(forest, result)).toBe(true)
    expect([result.power, result.toughness]).toEqual([2, 2])
    const bears = game.put('Grizzly Bears', 'bears')
    const before = game.state.continuousEffects.length
    game.cast("Tawnos's Tinkering", { targetCardId: 'bears' })
    expect(game.state.continuousEffects.length).toBe(before)
    expect([game.characteristics(bears).power, game.characteristics(bears).toughness]).toEqual([4, 4])
  })
})

// AN5: "becomes a <creature type> (an enchantment creature, blue) in addition
// to its other types" on a creature: types and subtypes added in layer 4, its
// own power and toughness kept.
describe('Animate steps that add types to a creature', () => {
  it('makes target creature a Horror enchantment creature with +2/+2 and flying until end of turn (Jump Scare)', () => {
    const game = table()
    const bears = game.put('Grizzly Bears', 'bears')
    game.cast('Jump Scare', { targetCardId: 'bears' })
    const result = game.characteristics(bears)
    // Card types in either order; subtypes kept, Horror added.
    const [cardTypes, subtypes] = result.typeLine.split(' — ')
    expect(cardTypes.split(' ').sort()).toEqual(['Creature', 'Enchantment'])
    expect(subtypes).toBe('Bear Horror')
    expect([result.power, result.toughness]).toEqual([4, 4])
    expect(result.keywords).toContain('Flying')
    expect(game.state.continuousEffects.filter((effect: any) => effect.targetCardId === 'bears')
      .every((effect: any) => effect.duration === 'untilEndOfTurn')).toBe(true)
  })

  it('becomes a Dragon in addition to its types, gets +5/+3 and gains flying and trample (Dragonsoul Knight)', () => {
    const game = table()
    const knight = game.put('Dragonsoul Knight', 'knight')
    const printed = game.characteristics(knight)
    game.activate('knight')
    const result = game.characteristics(knight)
    expect(result.typeLine).toBe(`${printed.typeLine} Dragon`)
    expect([result.power, result.toughness]).toEqual([printed.power + 5, printed.toughness + 3])
    expect(result.keywords).toEqual(expect.arrayContaining(['First strike', 'Flying', 'Trample'].filter((keyword) =>
      keyword !== 'First strike' || printed.keywords.includes(keyword))))
  })
})

// AN6: AnimateAll as a follow-up step: every permanent the filter matches as
// the step resolves (611.2c).
describe('AnimateAll follow-up steps', () => {
  it('gives attacking creatures with flying -2/-2 and removes their flying, not others\' (Wind Shear)', () => {
    const game = table()
    const attacker = game.put('Serra Angel', 'attacker')
    const home = game.put('Serra Angel', 'home')
    game.state.attackers = [{ cardId: 'attacker', defenderSeatId: 2 }]
    game.cast('Wind Shear')
    const result = game.characteristics(attacker)
    expect([result.power, result.toughness]).toEqual([2, 2])
    expect(result.keywords).not.toContain('Flying')
    expect(result.keywords).toContain('Vigilance')
    expect(game.characteristics(home).keywords).toContain('Flying')
  })

  it('makes each noncreature artifact you control a 4/4 artifact creature until end of turn (Cyberdrive Awakener)', () => {
    const game = table()
    const ring = game.put('Sol Ring', 'ring')
    game.cast('Cyberdrive Awakener')
    const result = game.characteristics(ring)
    expect(result.typeLine).toBe('Artifact Creature')
    expect([result.power, result.toughness]).toEqual([4, 4])
    // Its second ability: other artifact creatures you control have flying.
    expect(result.keywords).toContain('Flying')
  })

  it('gives creatures you control +2/+2, menace and "whenever this creature attacks, you gain 1 life" (Root Manipulation)', () => {
    const game = table()
    const bears = game.put('Grizzly Bears', 'bears')
    game.cast('Root Manipulation')
    const result = game.characteristics(bears)
    expect([result.power, result.toughness]).toEqual([4, 4])
    expect(result.keywords).toContain('Menace')
    // The granted trigger: when the Bears attack, you gain 1 life.
    queueTriggeredAbilities(game.seats, game.state, [{ type: 'creature-attacks', cardId: 'bears', seatId: 1, attackIndex: 0,
      attackCount: 1, defenderSeatId: 2, targetSeatId: 2 }], getBattlefieldTriggeredAbilities)
    expect(game.state.stack.length).toBe(1)
    game.resolveAll()
    expect(game.seats[0].lifeTotal).toBe(21)
  })
})

// AN7: "it becomes a 2/2 Soldier creature" without "in addition to its other
// types": Creature replaces its card types and subtypes (205.1a).
describe('Animate steps that replace the types', () => {
  it('stops being an enchantment and becomes a 2/2 Soldier creature when an opponent casts a creature spell (Opal Caryatid)', () => {
    const game = table()
    const caryatid = game.put('Opal Caryatid', 'caryatid')
    game.state.activeSeatId = 2
    game.state.prioritySeatId = 2
    game.cast('Grizzly Bears', {}, 2)
    const result = game.characteristics(caryatid)
    expect(result.typeLine).toBe('Creature — Soldier')
    expect([result.power, result.toughness]).toEqual([2, 2])
    // No longer an enchantment: the trigger's condition fails from now on.
    const effects = game.state.continuousEffects.length
    game.cast('Grizzly Bears', {}, 2)
    expect(game.state.continuousEffects.length).toBe(effects)
  })
})
