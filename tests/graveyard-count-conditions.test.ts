import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// GY3: "if / as long as there are N or more <kind> cards in your graveyard"
// counts the cards in your graveyard when it is checked.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Basking Capybara', 'Gixian Skullflayer', 'Unholy Hunger', 'Grizzly Bears', 'Forest',
    'Lightning Bolt', 'Divination'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const trigger = (event: any) => {
    const abilities = getBattlefieldTriggeredAbilities(seats, [event], state)
    queueTriggeredAbilities(seats, state, [event], abilities)
    while (state.stack.length > 0) expect(resolveTopOfStack(seats, state).ok).toBe(true)
  }
  const graveyard = (seat: number, ...names: string[]) => {
    seats[seat - 1].graveyardCards.push(...names.map((name, index) => copy(name, `gy-${seat}-${index}-${name}`, seat)))
  }
  return { seats, state, copy, trigger, graveyard }
}

describe('conditions that count graveyard cards', () => {
  it('gets +3/+0 only with four or more permanent cards in your own graveyard (Basking Capybara)', () => {
    const game = table()
    const capybara = game.copy('Basking Capybara', 'capybara')
    game.seats[0].battlefieldCards.push(capybara)
    const power = () => (refreshBattlefieldRuleEffects(game.seats, game.state), deriveCardCharacteristics(capybara, game.state.continuousEffects, game.seats, game.state).power)
    const base = power()
    // Three permanent cards and two instants or sorceries in yours, more in the opponent's: no bonus.
    game.graveyard(1, 'Grizzly Bears', 'Forest', 'Forest', 'Lightning Bolt', 'Divination')
    game.graveyard(2, 'Grizzly Bears', 'Forest', 'Forest', 'Forest')
    expect(power()).toBe(base)
    game.seats[0].graveyardCards.push(game.copy('Grizzly Bears', 'fourth'))
    expect(power()).toBe(base + 3)
  })

  it('puts a counter at upkeep only with three or more creature cards in your graveyard (Gixian Skullflayer)', () => {
    const game = table()
    const skullflayer = game.copy('Gixian Skullflayer', 'skullflayer')
    game.seats[0].battlefieldCards.push(skullflayer)
    game.graveyard(1, 'Grizzly Bears', 'Grizzly Bears', 'Forest')
    game.trigger({ type: 'upkeep-begins', cardId: 'skullflayer', seatId: 1 })
    expect(skullflayer.plusOneCounters ?? 0).toBe(0)
    game.seats[0].graveyardCards.push(game.copy('Grizzly Bears', 'third'))
    game.trigger({ type: 'upkeep-begins', cardId: 'skullflayer', seatId: 1 })
    expect(skullflayer.plusOneCounters ?? 0).toBe(1)
  })

  it('gains 2 life only with two or more instant and/or sorcery cards in your graveyard (Unholy Hunger)', () => {
    const cast = (graveyard: string[]) => {
      const game = table()
      game.graveyard(1, ...graveyard)
      game.seats[1].battlefieldCards.push(game.copy('Grizzly Bears', 'bears', 2))
      const spell = game.copy('Unholy Hunger', 'hunger')
      game.seats[0].handCards.push(spell)
      const response: any = castSpell(game.seats, game.state, 1, spell.id, getCardSpellDefinition(spell), { targetCardId: 'bears' })
      expect(response.ok, response.error).toBe(true)
      expect(resolveTopOfStack(game.seats, game.state).ok).toBe(true)
      expect(game.seats[1].battlefieldCards).toHaveLength(0)
      return game.seats[0].lifeTotal
    }
    expect(cast(['Lightning Bolt', 'Grizzly Bears'])).toBe(20)
    expect(cast(['Lightning Bolt', 'Divination'])).toBe(22)
  })
})
