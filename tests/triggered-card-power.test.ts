import { beforeAll, describe, expect, it } from 'vitest'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// "That creature's power", "its toughness" for the creature a trigger names:
// as it is now, or as it last existed once it has died (QN7).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Bottle Golems', 'Proper Burial', 'Arni, Renowned Champion', 'Murder',
    'Hill Giant'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) =>
    ({ ...structuredClone(cards.get(name)), id, ownerSeatId, rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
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
  const cast = (name: string, id: string, targets: object = {}) => {
    const card = copy(name, id)
    seats[0].handCards.push(card)
    const result: any = castSpell(seats, state, 1, id, getCardSpellDefinition(card), targets,
      getBattlefieldTriggeredAbilities, {})
    expect(result.ok, result.error).toBe(true)
    while (state.stack.length) {
      const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
    }
  }
  return { seats, state, put, cast }
}

describe("the triggering creature's power and toughness", () => {
  it('gains life equal to its power as it last existed, pumps included (Bottle Golems)', () => {
    const game = table()
    game.put('Bottle Golems', 'golems')
    game.state.continuousEffects.push({ id: 'pump', targetCardId: 'golems', layer: 'powerToughnessModify',
      operation: { type: 'modifyPowerToughness', power: 2, toughness: 0 }, duration: 'untilEndOfTurn', timestamp: 1 })
    game.cast('Murder', 'murder', { targetCardId: 'golems' })
    expect(game.seats[0].graveyardCards.map((card: any) => card.id)).toContain('golems')
    expect(game.seats[0].lifeTotal).toBe(25)
  })

  it("gains life equal to the dead creature's toughness (Proper Burial)", () => {
    const game = table()
    game.put('Proper Burial', 'burial')
    game.put('Hill Giant', 'giant')
    game.cast('Murder', 'murder', { targetCardId: 'giant' })
    expect(game.seats[0].lifeTotal).toBe(23)
  })

  it("gets +X/+0 where X is the entering creature's power (Arni, Renowned Champion)", () => {
    const game = table()
    const arni = game.put('Arni, Renowned Champion', 'arni')
    const before = deriveCardCharacteristics(arni, game.state.continuousEffects, game.seats, game.state).power
    game.cast('Hill Giant', 'giant')
    expect(deriveCardCharacteristics(arni, game.state.continuousEffects, game.seats, game.state).power).toBe(before + 3)
  })
})
