import { beforeAll, describe, expect, it } from 'vitest'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// "N if kicked, else M", Morbid ("... instead if a creature died this turn")
// and Domain (the basic land types among lands you control) as amounts (QN1).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Roil Eruption', 'Tragic Slip', 'Tribal Flames', 'Kavu Scout',
    'Grizzly Bears', 'Forest', 'Island', 'Mountain', 'Breeding Pool'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId: number) =>
    ({ ...structuredClone(cards.get(name)), id, ownerSeatId, rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }
  const cast = (name: string, id: string, targets: Record<string, unknown>, choices: Record<string, unknown> = {}) => {
    const card = copy(name, id, 1)
    seats[0].handCards.push(card)
    const result: any = castSpell(seats, state, 1, id, getCardSpellDefinition(card), targets, getBattlefieldTriggeredAbilities, choices)
    expect(result.ok, result.error).toBe(true)
    while (state.stack.length) expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
  }
  return { seats, state, copy, cast }
}

describe('conditional and domain amounts', () => {
  it('deals 3 damage, or 5 if kicked (Roil Eruption)', () => {
    const game = table()
    game.cast('Roil Eruption', 'eruption', { targetSeatId: 2 })
    expect(game.seats[1].lifeTotal).toBe(17)
    game.cast('Roil Eruption', 'kicked', { targetSeatId: 2 }, { costs: { optional: ['kicker'] } })
    expect(game.seats[1].lifeTotal).toBe(12)
  })

  it('gives -1/-1, or -13/-13 if a creature died this turn (Tragic Slip)', () => {
    const game = table()
    const bear = game.copy('Grizzly Bears', 'bear', 2)
    game.seats[1].battlefieldCards.push(bear)
    game.cast('Tragic Slip', 'slip', { targetCardId: 'bear' })
    expect(game.seats[1].graveyardCards.map((card: any) => card.id)).toEqual([])
    const other = table()
    other.state.creaturesDiedThisTurn = 1
    other.state.permanentsDiedThisTurn = 1
    const big = other.copy('Grizzly Bears', 'bear', 2)
    big.plusOneCounters = 5
    other.seats[1].battlefieldCards.push(big)
    other.cast('Tragic Slip', 'slip', { targetCardId: 'bear' })
    expect(other.seats[1].graveyardCards.map((card: any) => card.id)).toEqual(['bear'])
  })

  it('deals damage equal to the basic land types among your lands (Tribal Flames)', () => {
    const game = table()
    // Forest, Island and Mountain, and Breeding Pool (a Forest Island): three types.
    for (const [name, id] of [['Forest', 'f'], ['Island', 'i'], ['Mountain', 'm'], ['Breeding Pool', 'pool']]) {
      game.seats[0].battlefieldCards.push(game.copy(name, id, 1))
    }
    game.cast('Tribal Flames', 'flames', { targetSeatId: 2 })
    expect(game.seats[1].lifeTotal).toBe(17)
  })

  it('gets +1/+0 for each basic land type among your lands (Kavu Scout)', () => {
    const game = table()
    const scout = game.copy('Kavu Scout', 'scout', 1)
    game.seats[0].battlefieldCards.push(scout, game.copy('Forest', 'f', 1), game.copy('Breeding Pool', 'pool', 1))
    refreshBattlefieldRuleEffects(game.seats, game.state)
    expect(deriveCardCharacteristics(scout, game.state.continuousEffects ?? [], game.seats, game.state).power).toBe(2)
  })
})
