import { beforeAll, describe, expect, it } from 'vitest'
// Loads the effect engine, which registers the object-filter matcher.
import '../server/engine/index.mjs'
import { refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// Imported static abilities whose affected permanents are an object filter,
// matched per layer with 613.8 dependency (SF1, docs/static-filter-design.md).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Lord of the Accursed', 'Walking Corpse', 'Grizzly Bears', 'Paragon of New Dawns',
    'Neheb, the Worthy', 'Forest'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId: number) =>
    ({ ...structuredClone(cards.get(name)), id, ownerSeatId, rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  // As the server does after each action: the battlefield's static abilities
  // join the turn's continuous effects.
  const stats = (card: any) => {
    refreshBattlefieldRuleEffects(seats, state)
    const derived = deriveCardCharacteristics(card, state.continuousEffects ?? [], seats, state)
    return [derived.power, derived.toughness]
  }
  // A continuous effect on one permanent, as a resolved spell would leave it.
  const effect = (targetCardId: string, layer: string, operation: any) => state.continuousEffects.push({
    id: `${targetCardId}-${layer}`, targetCardId, layer, operation, duration: 'untilEndOfTurn',
    timestamp: state.continuousEffects.length + 1 })
  return { seats, state, copy, stats, effect }
}

describe('static abilities with object filters', () => {
  it('pumps other Zombies you control, including one that enters later, until the lord leaves (Lord of the Accursed)', () => {
    const game = table()
    const lord = game.copy('Lord of the Accursed', 'lord', 1)
    const theirs = game.copy('Walking Corpse', 'theirs', 2)
    game.seats[0].battlefieldCards.push(lord)
    game.seats[1].battlefieldCards.push(theirs)
    const mine = game.copy('Walking Corpse', 'mine', 1)
    game.seats[0].battlefieldCards.push(mine)
    expect(game.stats(mine)).toEqual([3, 3])
    expect(game.stats(theirs)).toEqual([2, 2])
    expect(game.stats(lord)).toEqual([2, 3])
    game.seats[0].battlefieldCards = game.seats[0].battlefieldCards.filter((card: any) => card.id !== 'lord')
    expect(game.stats(mine)).toEqual([2, 2])
  })

  it('sees a creature made a Zombie in the type layer', () => {
    const game = table()
    const bear = game.copy('Grizzly Bears', 'bear', 1)
    game.seats[0].battlefieldCards.push(game.copy('Lord of the Accursed', 'lord', 1), bear)
    expect(game.stats(bear)).toEqual([2, 2])
    game.effect('bear', 'type', { type: 'addAllCreatureTypes' })
    expect(game.stats(bear)).toEqual([3, 3])
  })

  it('sees a creature turned white in the color layer (Paragon of New Dawns)', () => {
    const game = table()
    const bear = game.copy('Grizzly Bears', 'bear', 1)
    game.seats[0].battlefieldCards.push(game.copy('Paragon of New Dawns', 'paragon', 1), bear)
    expect(game.stats(bear)).toEqual([2, 2])
    game.effect('bear', 'color', { type: 'setColors', colors: ['W'] })
    expect(game.stats(bear)).toEqual([3, 3])
  })

  it('stops when the lord loses its abilities', () => {
    const game = table()
    const zombie = game.copy('Walking Corpse', 'zombie', 1)
    game.seats[0].battlefieldCards.push(game.copy('Lord of the Accursed', 'lord', 1), zombie)
    expect(game.stats(zombie)).toEqual([3, 3])
    game.effect('lord', 'ability', { type: 'removeAllAbilities' })
    expect(game.stats(zombie)).toEqual([2, 2])
  })

  it('applies a conditional filter static only while the condition holds (Neheb, the Worthy)', () => {
    const game = table()
    const neheb = game.copy('Neheb, the Worthy', 'neheb', 1)
    game.seats[0].battlefieldCards.push(neheb)
    game.seats[0].handCards.push(game.copy('Forest', 'a', 1), game.copy('Forest', 'b', 1))
    expect(game.stats(neheb)).toEqual([2, 2])
    game.seats[0].handCards.pop()
    expect(game.stats(neheb)).toEqual([4, 2])
  })

  it('works out a crowded board of lords in reasonable time', () => {
    const game = table()
    for (let index = 0; index < 8; index += 1) game.seats[0].battlefieldCards.push(game.copy('Lord of the Accursed', `lord-${index}`, 1))
    for (let index = 0; index < 40; index += 1) game.seats[(index % 2)].battlefieldCards.push(game.copy('Walking Corpse', `zombie-${index}`, index % 2 + 1))
    const started = performance.now()
    const all = game.seats.flatMap((seat: any) => seat.battlefieldCards)
    for (const card of all) game.stats(card)
    const elapsed = performance.now() - started
    expect(game.stats(game.seats[0].battlefieldCards[8])).toEqual([10, 10])
    // A generous bound: it guards against a pathological slowdown, not a benchmark.
    expect(elapsed).toBeLessThan(10000)
    console.log(`SF1 crowded board: ${all.length} permanents, 8 lords, ${Math.round(elapsed)} ms for every card once`)
  })
})
