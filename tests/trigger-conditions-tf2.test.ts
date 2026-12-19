import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// TF2: "whenever you cast a kicked spell" (youCastKickedSpell), Metalcraft on
// a trigger, and "if you control a Desert or there is a Desert card in your
// graveyard" (multi-zone presence condition).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(["Lullmage's Familiar", 'Academy Drake', 'Blade-Tribe Berserkers', 'Ornithopter',
    'Sidewinder Naga', 'Desert of the True', 'Forest'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId: number) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true, handCards: [],
    battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  // Cast a card from the seat's hand and resolve everything.
  const cast = (seatId: number, name: string, id: string, kicked = false) => {
    const spell = copy(name, id, seatId)
    seats[seatId - 1].handCards.push(spell)
    state.activeSeatId = seatId
    state.prioritySeatId = seatId
    const response: any = castSpell(seats, state, seatId, id, getCardSpellDefinition(spell), {}, getBattlefieldTriggeredAbilities,
      kicked ? { costs: { optional: ['kicker'] } } : {})
    expect(response.ok, response.error).toBe(true)
    while (state.stack.length) {
      const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
    }
    return seats[seatId - 1].battlefieldCards.find((card: any) => card.id === id)
  }
  const stats = (card: any) => {
    refreshBattlefieldRuleEffects(seats, state)
    const characteristics = deriveCardCharacteristics(card, state.continuousEffects, seats, state)
    return { power: Number(characteristics.power), toughness: Number(characteristics.toughness), keywords: characteristics.keywords }
  }
  return { seats, state, copy, cast, stats }
}

describe('whenever you cast a kicked spell', () => {
  it("gains 2 life only for your kicked spells (Lullmage's Familiar)", () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy("Lullmage's Familiar", 'familiar', 1))
    game.cast(1, 'Academy Drake', 'unkicked')
    expect(game.seats[0].lifeTotal).toBe(20)
    game.cast(1, 'Academy Drake', 'kicked', true)
    expect(game.seats[0].lifeTotal).toBe(22)
    // An opponent's kicked spell.
    game.cast(2, 'Academy Drake', 'theirs', true)
    expect(game.seats[0].lifeTotal).toBe(22)
  })
})

describe('Metalcraft on a trigger', () => {
  it('pumps Blade-Tribe Berserkers only with three or more artifacts', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Ornithopter', 'a1', 1), game.copy('Ornithopter', 'a2', 1))
    const without = game.cast(1, 'Blade-Tribe Berserkers', 'b1')
    expect(game.stats(without).power).toBe(3)
    game.seats[0].battlefieldCards.push(game.copy('Ornithopter', 'a3', 1))
    const withMetalcraft = game.cast(1, 'Blade-Tribe Berserkers', 'b2')
    expect(game.stats(withMetalcraft)).toMatchObject({ power: 6, toughness: 6 })
    expect(game.stats(withMetalcraft).keywords).toContain('Haste')
  })
})

describe('a Desert on the battlefield or in your graveyard', () => {
  it('gives Sidewinder Naga +1/+0 and trample with a Desert you control or one in your graveyard', () => {
    const game = table()
    const naga = game.copy('Sidewinder Naga', 'naga', 1)
    game.seats[0].battlefieldCards.push(naga)
    const base = Number(cards.get('Sidewinder Naga').power)
    expect(game.stats(naga).power).toBe(base)
    // An opponent's Desert, or a Desert in an opponent's graveyard, doesn't count.
    game.seats[1].battlefieldCards.push(game.copy('Desert of the True', 'their-desert', 2))
    game.seats[1].graveyardCards.push(game.copy('Desert of the True', 'their-grave-desert', 2))
    expect(game.stats(naga).power).toBe(base)
    game.seats[0].graveyardCards.push(game.copy('Desert of the True', 'grave-desert', 1))
    expect(game.stats(naga).power).toBe(base + 1)
    expect(game.stats(naga).keywords).toContain('Trample')
    game.seats[0].graveyardCards = []
    game.seats[0].battlefieldCards.push(game.copy('Desert of the True', 'desert', 1))
    expect(game.stats(naga).power).toBe(base + 1)
  })
})
