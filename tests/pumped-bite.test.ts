import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// PB1: a pump on the first target before it deals damage or fights, and
// later steps after it. The damage needs both targets; the pump and the later
// steps don't (608.2b).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Clear Shot', 'Savage Smash', 'Prizefight', 'Hill Giant', 'Grizzly Bears'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  seats[0].battlefieldCards.push(copy('Hill Giant', 'giant'))
  seats[1].battlefieldCards.push(copy('Grizzly Bears', 'bears', 2))
  const cast = (name: string, targets: Record<string, unknown>) => {
    const spell = copy(name, `spell-${name}`)
    seats[0].handCards.push(spell)
    return castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), targets)
  }
  const giant = () => deriveCardCharacteristics(seats[0].battlefieldCards.find((card: any) => card.id === 'giant'),
    state.continuousEffects, seats, state)
  return { seats, state, cast, giant }
}

describe('pumped bites and fights', () => {
  it('pumps, then deals damage equal to the new power (Clear Shot)', () => {
    const game = table()
    expect(game.cast('Clear Shot', { targetCardId: 'giant', secondTargetCardId: 'bears' }).ok).toBe(true)
    expect(resolveTopOfStack(game.seats, game.state).ok).toBe(true)
    expect([game.giant().power, game.giant().toughness]).toEqual([4, 4])
    expect(game.seats[1].battlefieldCards).toHaveLength(0)
  })

  it('still pumps when only the second target is gone (Clear Shot)', () => {
    const game = table()
    expect(game.cast('Clear Shot', { targetCardId: 'giant', secondTargetCardId: 'bears' }).ok).toBe(true)
    game.seats[1].graveyardCards.push(game.seats[1].battlefieldCards.pop())
    expect(resolveTopOfStack(game.seats, game.state).ok).toBe(true)
    expect([game.giant().power, game.giant().toughness]).toEqual([4, 4])
  })

  it('pumps, then fights (Savage Smash)', () => {
    const game = table()
    expect(game.cast('Savage Smash', { targetCardId: 'giant', secondTargetCardId: 'bears' }).ok).toBe(true)
    expect(resolveTopOfStack(game.seats, game.state).ok).toBe(true)
    expect(game.seats[1].battlefieldCards).toHaveLength(0)
    expect(game.seats[0].battlefieldCards[0].damageMarked).toBe(2)
    expect([game.giant().power, game.giant().toughness]).toEqual([5, 5])
  })

  it('creates the token even when the fight can\'t happen (Prizefight)', () => {
    const game = table()
    expect(game.cast('Prizefight', { targetCardId: 'giant', secondTargetCardId: 'bears' }).ok).toBe(true)
    game.seats[1].graveyardCards.push(game.seats[1].battlefieldCards.pop())
    expect(resolveTopOfStack(game.seats, game.state).ok).toBe(true)
    expect(game.seats[0].battlefieldCards.map((card: any) => card.name)).toEqual(['Hill Giant', 'Treasure'])
    expect(game.seats[0].battlefieldCards[0].damageMarked ?? 0).toBe(0)
  })
})
