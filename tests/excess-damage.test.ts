import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { executeRuleInstruction } from '../server/rules-instructions.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// TC9: excess damage (120.4a): the damage dealt to the target permanent beyond
// lethal damage (beyond 1 from a deathtouch source; all of it once it has
// lethal damage), or beyond a planeswalker's loyalty. The dealDamage step
// binds it (`bindExcess`) for the later steps.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Lacerate Flesh', 'Orbital Plunge', 'Bottle-Cap Blast', 'Grizzly Bears', 'Craw Wurm', 'Colossal Dreadmaw',
    'Typhoid Rats', 'Island'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: [1, 2, 3].map((index) => copy('Island', `deck-${id}-${index}`, id)),
    manaCounters: { white: 0, blue: 0, black: 0, red: 9, green: 0, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const put = (seatIndex: number, name: string, id: string) => {
    const card = copy(name, id, seatIndex + 1)
    seats[seatIndex].battlefieldCards.push(card)
    return card
  }
  const cast = (name: string, targets: any) => {
    const spell = copy(name, `spell-${Math.random()}`)
    seats[0].handCards.push(spell)
    state.prioritySeatId = 1
    const result: any = castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), targets, getBattlefieldTriggeredAbilities, {})
    expect(result.ok, result.error).toBe(true)
    while (state.stack.length) {
      const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
    }
  }
  const tokens = (name: string) => seats[0].battlefieldCards.filter((card: any) => card.name === name).length
  return { seats, state, put, cast, tokens }
}

describe('excess damage', () => {
  it('creates a Blood token for each damage beyond lethal (Lacerate Flesh)', () => {
    const game = table()
    game.put(1, 'Grizzly Bears', 'bears')
    game.cast('Lacerate Flesh', { targetCardId: 'bears' })
    expect(game.tokens('Blood')).toBe(2)
  })

  it('counts damage already marked, and makes none when 4 is not lethal', () => {
    const marked = table()
    marked.put(1, 'Grizzly Bears', 'bears').damageMarked = 1
    marked.cast('Lacerate Flesh', { targetCardId: 'bears' })
    expect(marked.tokens('Blood')).toBe(3)
    const big = table()
    big.put(1, 'Colossal Dreadmaw', 'dreadmaw')
    big.cast('Lacerate Flesh', { targetCardId: 'dreadmaw' })
    expect(big.tokens('Blood')).toBe(0)
    expect(big.seats[1].battlefieldCards.find((card: any) => card.id === 'dreadmaw').damageMarked).toBe(4)
  })

  it('creates a Lander only if there was excess damage (Orbital Plunge)', () => {
    const exact = table()
    exact.put(1, 'Colossal Dreadmaw', 'dreadmaw')
    exact.cast('Orbital Plunge', { targetCardId: 'dreadmaw' })
    expect(exact.tokens('Lander')).toBe(0)
    const excess = table()
    excess.put(1, 'Grizzly Bears', 'bears')
    excess.cast('Orbital Plunge', { targetCardId: 'bears' })
    expect(excess.tokens('Lander')).toBe(1)
  })

  it('deals no excess damage to a player (Bottle-Cap Blast)', () => {
    const game = table()
    game.cast('Bottle-Cap Blast', { targetSeatId: 2 })
    expect(game.seats[1].lifeTotal).toBe(15)
    expect(game.tokens('Treasure')).toBe(0)
  })

  // Craw Wurm is 6/4: 3 damage isn't lethal, but from a deathtouch source 1 is.
  it('treats 1 damage from a deathtouch source as lethal', () => {
    const game = table()
    game.put(0, 'Typhoid Rats', 'rats')
    game.put(1, 'Craw Wurm', 'wurm')
    const events: any[] = []
    const result: any = executeRuleInstruction(game.seats, game.state, { id: 'rats-damage', kind: 'ability', sourceCardId: 'rats',
      controllerSeatId: 1 }, { type: 'effectProgram', program: [
      { op: 'dealDamage', amount: 3, targetCardId: 'wurm', bindExcess: 'excess' },
      { op: 'gainLife', players: 'you', amount: { boundNumber: 'excess' } }] }, events)
    expect(result?.error, result?.error).toBeUndefined()
    expect(game.seats[0].lifeTotal).toBe(22)
  })
})
