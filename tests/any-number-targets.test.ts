import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// "Any number of target ..." (AN1).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Footbottom Feast', 'Brago, King Eternal', 'Grizzly Bears', 'Hill Giant', 'Sol Ring', 'Forest'])
})

function table() {
  const copy = (name: string, id: string) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId: 1, rotation: 0,
    damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: [1, 2, 3].map((index) => ({ ...copy('Forest', `library-${id}-${index}`), ownerSeatId: id })),
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const resolve = () => {
    while (state.stack.length > 0 && !state.pendingKeywordChoice) {
      const resolved: any = resolveTopOfStack(seats, state)
      expect(resolved.ok, resolved.error).toBe(true)
    }
  }
  return { seats, state, copy, resolve }
}

describe('any number of targets', () => {
  it('puts each chosen creature card on top of your library (Footbottom Feast)', () => {
    const game = table()
    game.seats[0].graveyardCards.push(game.copy('Grizzly Bears', 'bears'), game.copy('Hill Giant', 'giant'),
      game.copy('Sol Ring', 'ring'))
    const feast = game.copy('Footbottom Feast', 'feast')
    game.seats[0].handCards.push(feast)
    // An artifact card isn't a legal target.
    expect((castSpell(game.seats, game.state, 1, 'feast', getCardSpellDefinition(feast), { targetCardIds: ['ring'] }) as any).ok).toBe(false)
    const response: any = castSpell(game.seats, game.state, 1, 'feast', getCardSpellDefinition(feast),
      { targetCardIds: ['bears', 'giant'] })
    expect(response.ok, response.error).toBe(true)
    game.resolve()
    expect(game.seats[0].graveyardCards.map((card: any) => card.id)).toEqual(['ring', 'feast'])
    // Both went on top; then the top card was drawn.
    expect(game.seats[0].handCards).toHaveLength(1)
    expect(game.seats[0].mainDeck).toHaveLength(4)
  })

  it('blinks each chosen nonland permanent you control (Brago, King Eternal)', () => {
    const game = table()
    const brago = game.copy('Brago, King Eternal', 'brago')
    game.seats[0].battlefieldCards.push(brago, game.copy('Grizzly Bears', 'bears'), game.copy('Hill Giant', 'giant'))
    game.seats[0].battlefieldCards[1].rotation = 90
    const event = { type: 'damage-dealt', sourceCardId: 'brago', targetSeatId: 2, amount: 2, combatDamage: true }
    queueTriggeredAbilities(game.seats, game.state, [event], getBattlefieldTriggeredAbilities(game.seats, [event], game.state))
    expect(resolvePendingKeywordChoice(game.seats, game.state, 1, { cardIds: ['bears', 'giant'] }).ok).toBe(true)
    game.resolve()
    const ids = game.seats[0].battlefieldCards.map((card: any) => card.id)
    expect(ids).toEqual(expect.arrayContaining(['brago', 'bears', 'giant']))
    // The returned Bears is a new object: untapped.
    expect(game.seats[0].battlefieldCards.find((card: any) => card.id === 'bears').rotation).toBe(0)
  })
})
