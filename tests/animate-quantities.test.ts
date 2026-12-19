import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility, queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// QB4: Animate effects with dynamic quantity power or toughness: "becomes an X/X
// Elemental creature, where X is the number of Allies you control", "power
// and toughness each equal to its mana value", "base power becomes equal to
// target creature's power". X is fixed as the effect begins (608.2h).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Vastwood Animist', "Karn's Touch", 'Riptide Mangler', 'Jolrael, Mwonvuli Recluse',
    'Belligerent Yearling', 'Kazandu Blademaster', 'Sol Ring', 'Mind Stone', 'Forest', 'Craw Wurm', 'Grizzly Bears', 'Colossal Dreadmaw'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: [1, 2, 3].map((index) => copy('Forest', `deck-${id}-${index}`, id)),
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const put = (name: string, id: string, seatId = 1) => {
    const card = copy(name, id, seatId)
    seats[seatId - 1].battlefieldCards.push(card)
    return card
  }
  const activate = (cardId: string, targetCardId?: string) => {
    const args: any[] = new Array(25).fill(undefined)
    args[0] = targetCardId
    const response: any = activateLandAbility(seats, state, 1, cardId, 0, ...args)
    expect(response.ok, response.error).toBe(true)
  }
  const resolve = () => {
    const resolved = resolveTopOfStack(seats, state)
    expect(resolved.ok, resolved.error).toBe(true)
  }
  const stats = (card: any) => {
    const characteristics = deriveCardCharacteristics(card, state.continuousEffects, seats, state)
    return [characteristics.power, characteristics.toughness]
  }
  return { seats, state, copy, put, activate, resolve, stats }
}

describe('animate with a counted power and toughness', () => {
  it('makes a land an X/X Elemental, X the Allies you control as it resolves (Vastwood Animist)', () => {
    const game = table()
    game.put('Vastwood Animist', 'animist')
    game.put('Kazandu Blademaster', 'ally')
    const forest = game.put('Forest', 'forest')
    game.activate('animist', 'forest')
    game.resolve()
    expect(game.stats(forest)).toEqual([2, 2])
    expect(deriveCardCharacteristics(forest, game.state.continuousEffects, game.seats, game.state).typeLine).toMatch(/Land.*Creature|Creature.*Land/)
    // Fixed as it resolved: another Ally later doesn't change it.
    game.put('Kazandu Blademaster', 'ally-2')
    expect(game.stats(forest)).toEqual([2, 2])
  })

  it('makes a noncreature artifact a creature with power and toughness equal to its mana value (Karn\'s Touch)', () => {
    const game = table()
    const stone = game.put('Mind Stone', 'stone')
    const spell = game.copy("Karn's Touch", 'touch')
    game.seats[0].handCards.push(spell)
    const response: any = castSpell(game.seats, game.state, 1, 'touch', getCardSpellDefinition(spell), { targetCardId: 'stone' },
      getBattlefieldTriggeredAbilities)
    expect(response.ok, response.error).toBe(true)
    game.resolve()
    expect(game.stats(stone)).toEqual([2, 2])
  })

  it('sets its base power to the target creature\'s power (Riptide Mangler)', () => {
    const game = table()
    const mangler = game.put('Riptide Mangler', 'mangler')
    game.put('Craw Wurm', 'wurm', 2)
    game.activate('mangler', 'wurm')
    game.resolve()
    expect(game.stats(mangler)).toEqual([6, 3])
  })

  it('gives each creature you control base power and toughness equal to your hand size (Jolrael, Mwonvuli Recluse)', () => {
    const game = table()
    game.put('Jolrael, Mwonvuli Recluse', 'jolrael')
    const bears = game.put('Grizzly Bears', 'bears')
    game.seats[0].handCards.push(game.copy('Forest', 'hand-1'), game.copy('Forest', 'hand-2'), game.copy('Forest', 'hand-3'))
    game.activate('jolrael')
    game.resolve()
    expect(game.stats(bears)).toEqual([3, 3])
  })

  it('may take another Dinosaur\'s power as its base power (Belligerent Yearling)', () => {
    const game = table()
    const yearling = game.put('Belligerent Yearling', 'yearling')
    game.put('Colossal Dreadmaw', 'dreadmaw')
    const event = { type: 'permanent-entered', cardId: 'dreadmaw', seatId: 1 }
    expect(queueTriggeredAbilities(game.seats, game.state, [event],
      getBattlefieldTriggeredAbilities(game.seats, [event], game.state))).toBe(1)
    game.resolve()
    const answered: any = resolvePendingKeywordChoice(game.seats, game.state, 1, { value: 'yes' })
    expect(answered.ok, answered.error).toBe(true)
    while (game.state.stack.length) game.resolve()
    expect(game.stats(yearling)[0]).toBe(6)
  })
})
