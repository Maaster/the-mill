import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// QB3: "its power / toughness / mana value" of a target that isn't a
// permanent: a card targeted in a graveyard, read wherever it is when the step
// reads it; a spell, read on the stack or as it last existed there (608.2h).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Morbid Bloom', 'Phyrexian Delver', 'Essence Backlash', 'Prohibit', 'Craw Wurm',
    'Grizzly Bears', 'Hill Giant', 'Island'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: [1, 2, 3].map((index) => copy('Island', `deck-${id}-${index}`, id)),
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const cast = (name: string, id: string, targets: any = {}, options: any = undefined) => {
    const spell = copy(name, id)
    seats[0].handCards.push(spell)
    const response: any = castSpell(seats, state, 1, id, getCardSpellDefinition(spell), targets, getBattlefieldTriggeredAbilities,
      ...(options ? [options] : []))
    expect(response.ok, response.error).toBe(true)
  }
  const resolve = () => { expect(resolveTopOfStack(seats, state).ok).toBe(true) }
  return { seats, state, copy, cast, resolve }
}

describe('a graveyard card target', () => {
  it('creates tokens equal to the exiled card\'s toughness (Morbid Bloom)', () => {
    const game = table()
    game.seats[1].graveyardCards.push(game.copy('Craw Wurm', 'wurm', 2))
    game.cast('Morbid Bloom', 'bloom', { targetCardId: 'wurm' })
    game.resolve()
    expect(game.seats[1].exileCards.map((card: any) => card.id)).toEqual(['wurm'])
    expect(game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Saproling')).toHaveLength(4)
  })

  it('loses life equal to the returned card\'s mana value (Phyrexian Delver)', () => {
    const game = table()
    game.seats[0].graveyardCards.push(game.copy('Hill Giant', 'giant'))
    game.seats[0].battlefieldCards.push(game.copy('Phyrexian Delver', 'delver'))
    const event = { type: 'permanent-entered', cardId: 'delver', seatId: 1 }
    expect(queueTriggeredAbilities(game.seats, game.state, [event],
      getBattlefieldTriggeredAbilities(game.seats, [event], game.state))).toBe(1)
    if (game.state.pendingKeywordChoice) {
      const answered: any = resolvePendingKeywordChoice(game.seats, game.state, 1, { value: 'giant' })
      expect(answered.ok, answered.error).toBe(true)
    }
    game.resolve()
    expect(game.seats[0].battlefieldCards.map((card: any) => card.id)).toContain('giant')
    expect(game.seats[0].lifeTotal).toBe(16)
  })
})

describe('a spell target', () => {
  it('deals damage equal to the countered spell\'s power to its controller (Essence Backlash)', () => {
    const game = table()
    game.cast('Hill Giant', 'giant')
    game.cast('Essence Backlash', 'backlash', { stackObjectId: game.state.stack.at(-1).id })
    game.resolve()
    expect(game.state.stack).toHaveLength(0)
    expect(game.seats[0].graveyardCards.map((card: any) => card.id)).toContain('giant')
    expect(game.seats[0].lifeTotal).toBe(17)
  })

  it('counters by the spell\'s mana value: 2 or less, 4 or less if kicked (Prohibit)', () => {
    const unkicked = table()
    unkicked.cast('Hill Giant', 'giant')
    unkicked.cast('Prohibit', 'prohibit', { stackObjectId: unkicked.state.stack.at(-1).id })
    unkicked.resolve()
    expect(unkicked.state.stack.map((item: any) => item.sourceCardId)).toEqual(['giant'])

    const kicked = table()
    kicked.cast('Hill Giant', 'giant')
    kicked.cast('Prohibit', 'prohibit', { stackObjectId: kicked.state.stack.at(-1).id }, { costs: { optional: ['kicker'] } })
    kicked.resolve()
    expect(kicked.state.stack).toHaveLength(0)
    expect(kicked.seats[0].graveyardCards.map((card: any) => card.id)).toContain('giant')
  })
})
