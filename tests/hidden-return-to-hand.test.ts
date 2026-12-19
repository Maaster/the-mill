import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// ZC7: "Return a creature you control to its owner's hand, then destroy all
// creatures" (Time Wipe) and Sweep: "Return any number of Mountains you control
// ... deals damage equal to twice the number of Mountains returned this way".
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Time Wipe', 'Barrel Down Sokenzan', 'Grizzly Bears', 'Colossal Dreadmaw', 'Mountain',
    'Island'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: [copy('Island', `deck-${id}`, id)],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const cast = (name: string, id: string, targets: any = {}) => {
    const spell = copy(name, id)
    seats[0].handCards.push(spell)
    const response: any = castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), targets, getBattlefieldTriggeredAbilities)
    expect(response.ok, response.error).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
  }
  const ids = (zone: any[]) => zone.map((card: any) => card.id).sort()
  return { seats, state, copy, cast, ids }
}

describe('returning permanents you choose to their owner\'s hand', () => {
  it('returns one creature of yours, then destroys all creatures (Time Wipe)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Grizzly Bears', 'bears'), game.copy('Colossal Dreadmaw', 'dreadmaw'))
    game.seats[1].battlefieldCards.push(game.copy('Grizzly Bears', 'their-bears', 2))
    game.cast('Time Wipe', 'wipe')
    const decision = game.state.pendingKeywordChoice?.decision
    expect(decision.options.map((option: any) => option.id).sort()).toEqual(['bears', 'dreadmaw'])
    expect(resolvePendingKeywordChoice(game.seats, game.state, 1, { cardIds: ['dreadmaw'] }).ok).toBe(true)
    expect(game.ids(game.seats[0].handCards)).toEqual(['dreadmaw'])
    expect(game.ids(game.seats[0].graveyardCards)).toEqual(['bears', 'wipe'])
    expect(game.ids(game.seats[1].graveyardCards)).toEqual(['their-bears'])
  })

  it('deals twice the number of Mountains returned to the target (Barrel Down Sokenzan)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Mountain', 'm1'), game.copy('Mountain', 'm2'), game.copy('Island', 'island'))
    game.seats[1].battlefieldCards.push(game.copy('Colossal Dreadmaw', 'dreadmaw', 2))
    game.cast('Barrel Down Sokenzan', 'sweep', { targetCardId: 'dreadmaw' })
    const decision = game.state.pendingKeywordChoice?.decision
    expect(decision.options.map((option: any) => option.id).sort()).toEqual(['m1', 'm2'])
    expect(resolvePendingKeywordChoice(game.seats, game.state, 1, { cardIds: ['m1', 'm2'] }).ok).toBe(true)
    expect(game.ids(game.seats[0].handCards)).toEqual(['m1', 'm2'])
    expect(game.seats[1].battlefieldCards.find((card: any) => card.id === 'dreadmaw').damageMarked).toBe(4)
  })
})
