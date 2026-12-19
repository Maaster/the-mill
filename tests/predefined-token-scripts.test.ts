import { beforeAll, describe, expect, it } from 'vitest'
import { getBattlefieldTriggeredAbilities, getCardActivatedAbilityDefinition } from '../server/card-rules.mjs'
import { activateKeywordAbility } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// Imported effects that create predefined tokens with stored definitions:
// Blood, Clue, Eldrazi Spawn and Scion, Map, Powerstone (TK1).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Blood Servitor', 'Forecasting Fortune Teller', 'Nest Invader', 'Spyglass Siren', 'Forest'])
})

function enter(name: string) {
  const copy = (cardName: string, id: string) =>
    ({ ...structuredClone(cards.get(cardName)), id, ownerSeatId: 1, rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  for (let index = 0; index < 4; index += 1) seats[0].mainDeck.push(copy('Forest', `deck-${index}`))
  seats[0].handCards.push(copy('Forest', 'in-hand'))
  seats[0].battlefieldCards.push(copy(name, 'source'))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }
  const events = [{ type: 'permanent-entered', cardId: 'source', seatId: 1 }]
  queueTriggeredAbilities(seats, state, events, getBattlefieldTriggeredAbilities(seats, events, state))
  const resolve = () => {
    while (state.stack.length) {
      const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
    }
  }
  resolve()
  const tokens = (tokenName: string) => seats[0].battlefieldCards.filter((card: any) => card.name === tokenName)
  return { seats, state, tokens, resolve }
}

describe('predefined tokens from imported effects', () => {
  it('creates a Blood token you can discard and sacrifice to draw (Blood Servitor)', () => {
    const game = enter('Blood Servitor')
    const [blood] = game.tokens('Blood')
    expect(blood).toBeDefined()
    const activated: any = activateKeywordAbility(game.seats, game.state, 1, blood.id, 'blood', undefined, [], [],
      undefined, [], 'in-hand')
    expect(activated.ok, activated.error).toBe(true)
    game.resolve()
    expect(game.tokens('Blood')).toHaveLength(0)
    expect(game.seats[0].graveyardCards.map((card: any) => card.id)).toContain('in-hand')
    expect(game.seats[0].handCards.map((card: any) => card.id)).toEqual(['deck-3'])
  })

  it('creates a Clue token you can sacrifice to draw (Forecasting Fortune Teller)', () => {
    const game = enter('Forecasting Fortune Teller')
    const [clue] = game.tokens('Clue')
    const activated: any = activateKeywordAbility(game.seats, game.state, 1, clue.id, 'clue')
    expect(activated.ok, activated.error).toBe(true)
    game.resolve()
    expect(game.tokens('Clue')).toHaveLength(0)
    expect(game.seats[0].handCards).toHaveLength(2)
  })

  it('creates an Eldrazi Spawn with its sacrifice-for-mana ability (Nest Invader)', () => {
    const game = enter('Nest Invader')
    const [spawn] = game.tokens('Eldrazi Spawn')
    expect([spawn.power, spawn.toughness].map(String)).toEqual(['0', '1'])
    const abilities = getCardActivatedAbilityDefinition(spawn, game.seats)?.activatedAbilities ?? []
    expect(abilities.some((ability: any) => ability.manaAbility === true && ability.sacrificeSource === true)).toBe(true)
  })

  it('creates a Map token with its explore ability (Spyglass Siren)', () => {
    const game = enter('Spyglass Siren')
    const [map] = game.tokens('Map')
    expect(map).toBeDefined()
    expect(getCardActivatedAbilityDefinition(map, game.seats)?.activatedAbilities?.length).toBeGreaterThan(0)
  })
})
