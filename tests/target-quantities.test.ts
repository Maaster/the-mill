import { beforeAll, describe, expect, it } from 'vitest'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// "Equal to its power / toughness / mana value" for a target permanent, last
// known once it has left the battlefield (QN5).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Chastise', 'Condemn', 'Aether Mutation', 'Rush of Blood', 'Grizzly Bears',
    'Hill Giant', 'Forest'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId: number) =>
    ({ ...structuredClone(cards.get(name)), id, ownerSeatId, rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }
  const cast = (name: string, targetCardId: string) => {
    const card = copy(name, `spell-${name}`, 1)
    seats[0].handCards.push(card)
    const result: any = castSpell(seats, state, 1, card.id, getCardSpellDefinition(card), { targetCardId },
      getBattlefieldTriggeredAbilities, {})
    expect(result.ok, result.error).toBe(true)
    while (state.stack.length) {
      const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
    }
  }
  return { seats, state, copy, cast }
}

describe('amounts read from a target permanent', () => {
  it('gains life equal to the destroyed creature\'s last known power, counters included (Chastise)', () => {
    const game = table()
    const attacker = game.copy('Grizzly Bears', 'attacker', 2)
    attacker.plusOneCounters = 2
    game.seats[1].battlefieldCards.push(attacker)
    game.state.attackers = [{ cardId: 'attacker', defenderSeatId: 1 }]
    game.cast('Chastise', 'attacker')
    expect(game.seats[1].graveyardCards).toContain(attacker)
    expect(game.seats[0].lifeTotal).toBe(24)
  })

  it('gives the creature\'s controller life equal to its toughness after it leaves (Condemn)', () => {
    const game = table()
    const attacker = game.copy('Hill Giant', 'attacker', 2)
    game.seats[1].battlefieldCards.push(attacker)
    game.state.attackers = [{ cardId: 'attacker', defenderSeatId: 1 }]
    game.cast('Condemn', 'attacker')
    expect(game.seats[1].mainDeck[0]?.id ?? game.seats[1].mainDeck.at(-1)?.id).toBe('attacker')
    expect(game.seats[1].lifeTotal).toBe(23)
    expect(game.seats[0].lifeTotal).toBe(20)
  })

  it('creates tokens equal to the returned creature\'s mana value (Aether Mutation)', () => {
    const game = table()
    game.seats[1].battlefieldCards.push(game.copy('Hill Giant', 'giant', 2))
    game.cast('Aether Mutation', 'giant')
    expect(game.seats[1].handCards.map((card: any) => card.id)).toContain('giant')
    expect(game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Saproling')).toHaveLength(4)
  })

  it('locks X at its power as the spell resolves (Rush of Blood)', () => {
    const game = table()
    const bear = game.copy('Grizzly Bears', 'bear', 1)
    game.seats[0].battlefieldCards.push(bear)
    game.cast('Rush of Blood', 'bear')
    const derived = deriveCardCharacteristics(bear, game.state.continuousEffects ?? [], game.seats, game.state)
    expect([derived.power, derived.toughness]).toEqual([4, 2])
  })
})
