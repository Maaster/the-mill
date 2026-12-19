import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// RM3: cards an effect moved, read by a later step ("lose life equal to its
// mana value", "for each card exiled this way", "if you didn't put a card
// into your hand this way").
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Dark Confidant', 'Honor the Fallen', 'Adventure Awaits', 'Hill Giant',
    'Grizzly Bears', 'Forest', 'Release to Memory'])
})

function table(library: string[] = []) {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: id === 1 ? library.map((name, index) => copy(name, `library-${index}`)) : [copy('Forest', 'their-forest', 2)],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const resolve = () => {
    while (state.stack.length > 0 && !state.pendingKeywordChoice) {
      const resolved: any = resolveTopOfStack(seats, state)
      expect(resolved.ok, resolved.error).toBe(true)
    }
  }
  const cast = (name: string) => {
    const spell = copy(name, `spell-${name}`)
    seats[0].handCards.push(spell)
    const response: any = castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), {})
    expect(response.ok, response.error).toBe(true)
    resolve()
  }
  return { seats, state, copy, resolve, cast }
}

describe('remembered cards read by later steps', () => {
  it('loses life equal to the revealed card\'s mana value (Dark Confidant)', () => {
    const game = table(['Forest', 'Hill Giant'])
    game.seats[0].battlefieldCards.push(game.copy('Dark Confidant', 'confidant'))
    const event = { type: 'upkeep-begins', cardId: 'confidant', seatId: 1 }
    Object.assign(game.state, { step: 'upkeep' })
    queueTriggeredAbilities(game.seats, game.state, [event], getBattlefieldTriggeredAbilities(game.seats, [event], game.state))
    game.resolve()
    expect(game.seats[0].handCards.map((card: any) => card.name)).toEqual(['Hill Giant'])
    expect(game.seats[0].lifeTotal).toBe(16)
  })

  it('gains 1 life for each creature card exiled from all graveyards (Honor the Fallen)', () => {
    const game = table()
    game.seats[0].graveyardCards.push(game.copy('Grizzly Bears', 'bears'), game.copy('Forest', 'forest'))
    game.seats[1].graveyardCards.push(game.copy('Hill Giant', 'giant', 2))
    game.cast('Honor the Fallen')
    expect(game.seats[0].lifeTotal).toBe(22)
    expect(game.seats[0].graveyardCards.map((card: any) => card.id)).toEqual(['forest', 'spell-Honor the Fallen'])
  })

  it('creates a Spirit for each creature card exiled this way (Release to Memory)', () => {
    const game = table()
    game.seats[1].graveyardCards.push(game.copy('Hill Giant', 'giant', 2), game.copy('Grizzly Bears', 'bears', 2), game.copy('Forest', 'forest', 2))
    const spell = game.copy('Release to Memory', 'release')
    game.seats[0].handCards.push(spell)
    expect((castSpell(game.seats, game.state, 1, 'release', getCardSpellDefinition(spell), { targetSeatId: 2 }) as any).ok).toBe(true)
    game.resolve()
    expect(game.seats[1].graveyardCards).toHaveLength(0)
    expect(game.seats[0].battlefieldCards.filter((card: any) => card.isToken).map((card: any) => card.name)).toEqual(['Spirit', 'Spirit'])
  })

  it('draws a card only if no creature card was put into your hand (Adventure Awaits)', () => {
    const game = table(['Forest', 'Forest', 'Forest', 'Forest', 'Forest', 'Forest'])
    game.cast('Adventure Awaits')
    // No creature among the top five: no choice is offered, and a card is drawn.
    if (game.state.pendingKeywordChoice) {
      expect(resolvePendingKeywordChoice(game.seats, game.state, 1, { cardIds: [] }).ok).toBe(true)
      game.resolve()
    }
    expect(game.seats[0].handCards).toHaveLength(1)
  })
})
