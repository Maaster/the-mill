import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { cycleCard } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// KE4: "Whenever you cycle a card / another card", "Whenever a nontoken
// creature is put into your graveyard from the battlefield" (the owner's
// graveyard), and "Destroy all <kind> target player / opponent controls".
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Drannith Healer', 'Drannith Stinger', 'Snare Tactician', 'Field of Souls',
    'Overwhelming Forces', 'Primeval Light', 'Grizzly Bears', 'Hill Giant', 'Murder', 'Pacifism', 'Island'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: [1, 2, 3, 4, 5].map((index) => copy('Island', `library-${id}-${index}`, id)),
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const resolveAll = () => {
    for (let guard = 0; state.stack.length > 0; guard += 1) {
      expect(guard).toBeLessThan(10)
      const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
    }
  }
  const cast = (name: string, id: string, targets: any) => {
    const spell = copy(name, id)
    seats[0].handCards.push(spell)
    refreshBattlefieldRuleEffects(seats, state)
    const response: any = castSpell(seats, state, 1, id, getCardSpellDefinition(spell), targets, getBattlefieldTriggeredAbilities)
    expect(response.ok, response.error).toBe(true)
    resolveAll()
  }
  const cycle = (name: string, id: string) => {
    // Cycling {1}, as the table's catalog import records it (server/card-catalog.mjs keywordValues).
    const card = { ...copy(name, id), keywordValues: { Cycling: 1 } }
    seats[0].handCards.push(card)
    refreshBattlefieldRuleEffects(seats, state)
    const cycled: any = cycleCard(seats, state, 1, id, getBattlefieldTriggeredAbilities)
    expect(cycled.ok, cycled.error).toBe(true)
    resolveAll()
  }
  return { seats, state, copy, cast, cycle, resolveAll }
}

describe('whenever you cycle another card', () => {
  it('gains life and deals damage when you cycle another card (Drannith Healer, Drannith Stinger)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Drannith Healer', 'healer'), game.copy('Drannith Stinger', 'stinger'))
    game.cycle('Drannith Healer', 'cycled-healer')
    expect(game.seats[0].lifeTotal).toBe(21)
    expect(game.seats[1].lifeTotal).toBe(19)
    expect(game.seats[0].handCards).toHaveLength(1)
  })

  it("doesn't trigger when an opponent cycles (Drannith Healer)", () => {
    const game = table()
    game.seats[1].battlefieldCards.push(game.copy('Drannith Healer', 'healer', 2))
    game.cycle('Drannith Stinger', 'cycled-stinger')
    expect(game.seats[1].lifeTotal).toBe(20)
  })
})

describe('a creature put into your graveyard from the battlefield', () => {
  it("creates a Spirit for your nontoken creature, not for an opponent's (Field of Souls)", () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Field of Souls', 'field'), game.copy('Grizzly Bears', 'bears'))
    game.seats[1].battlefieldCards.push(game.copy('Hill Giant', 'giant', 2))
    game.cast('Murder', 'murder-1', { targetCardId: 'giant' })
    expect(game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Spirit')).toHaveLength(0)
    game.cast('Murder', 'murder-2', { targetCardId: 'bears' })
    expect(game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Spirit')).toHaveLength(1)
  })
})

describe('destroy all permanents of a kind target player controls', () => {
  it('destroys the target opponent\'s creatures and draws a card for each (Overwhelming Forces)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Grizzly Bears', 'own-bears'))
    game.seats[1].battlefieldCards.push(game.copy('Grizzly Bears', 'bears', 2), game.copy('Hill Giant', 'giant', 2))
    game.cast('Overwhelming Forces', 'forces', { targetSeatId: 2 })
    expect(game.seats[1].battlefieldCards).toHaveLength(0)
    expect(game.seats[0].battlefieldCards.map((card: any) => card.id)).toEqual(['own-bears'])
    expect(game.seats[0].handCards).toHaveLength(2)
  })

  it("destroys only that player's enchantments (Primeval Light)", () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Pacifism', 'own-pacifism'))
    game.seats[1].battlefieldCards.push(game.copy('Pacifism', 'pacifism', 2), game.copy('Hill Giant', 'giant', 2))
    game.cast('Primeval Light', 'light', { targetSeatId: 2 })
    expect(game.seats[1].battlefieldCards.map((card: any) => card.id)).toEqual(['giant'])
    expect(game.seats[0].battlefieldCards.map((card: any) => card.id)).toEqual(['own-pacifism'])
  })
})
