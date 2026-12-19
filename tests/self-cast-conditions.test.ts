import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// SC1: a spell's own casting conditions: "Cast this spell only if ...",
// "You can't cast this spell unless ..." and "You may cast this spell as
// though it had flash if ...", checked for the caster as it is cast.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Illusory Angel', 'Hungering Yeti', 'Swift Reckoning', 'Rakdos, Lord of Riots',
    'Proft, Sinister Mastermind', 'Opt', 'Grizzly Bears', 'Island', 'Lightning Bolt'])
})

function table(pool: Record<string, number>, { activeSeatId = 1, step = 'precombatMain' } = {}) {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: [1, 2, 3, 4].map((index) => copy('Island', `deck-${id}-${index}`, id)),
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
  seats[0].manaCounters = { ...seats[0].manaCounters, ...pool }
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step,
    activeSeatId, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const cast = (name: string, id: string, targets: any = {}) => {
    const spell = copy(name, id)
    seats[0].handCards.push(spell)
    return castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), targets, getBattlefieldTriggeredAbilities) as any
  }
  return { seats, state, copy, cast }
}

describe('self casting conditions', () => {
  it('casts Illusory Angel only after another spell this turn', () => {
    const game = table({ blue: 4 })
    const refused = game.cast('Illusory Angel', 'angel-1')
    expect(refused.ok).toBe(false)
    expect(refused.error).toMatch(/casting condition/i)
    expect(game.seats[0].handCards.some((card: any) => card.id === 'angel-1')).toBe(true)

    expect(game.cast('Opt', 'opt').ok).toBe(true)
    expect(game.state.spellCastCountsBySeatThisTurn?.[1]).toBe(1)
    // Opt resolved: the stack is empty again for a creature spell.
    game.state.stack = []
    const response = game.cast('Illusory Angel', 'angel-2')
    expect(response.ok, response.error).toBe(true)
    expect(game.state.stack.at(-1)?.sourceCardId ?? game.state.stack.at(-1)?.cardId).toBe('angel-2')
  })

  it("can't cast Rakdos unless an opponent lost life this turn", () => {
    const game = table({ black: 2, red: 2 })
    expect(game.cast('Rakdos, Lord of Riots', 'rakdos-1').ok).toBe(false)
    // Only the caster's own life loss doesn't count.
    game.state.lifeLostBySeatThisTurn = { 1: 3 }
    expect(game.cast('Rakdos, Lord of Riots', 'rakdos-2').ok).toBe(false)
    game.state.lifeLostBySeatThisTurn = { 1: 3, 2: 1 }
    const response = game.cast('Rakdos, Lord of Riots', 'rakdos-3')
    expect(response.ok, response.error).toBe(true)
  })

  it('casts Proft only with seven or more cards in your graveyard', () => {
    const game = table({ black: 1, colorless: 2 })
    for (let index = 0; index < 6; index += 1) game.seats[0].graveyardCards.push(game.copy('Island', `grave-${index}`))
    expect(game.cast('Proft, Sinister Mastermind', 'proft-1').ok).toBe(false)
    game.seats[0].graveyardCards.push(game.copy('Island', 'grave-6'))
    const response = game.cast('Proft, Sinister Mastermind', 'proft-2')
    expect(response.ok, response.error).toBe(true)
  })

  it("casts Hungering Yeti on an opponent's turn only while you control a green or blue permanent", () => {
    const without = table({ red: 1, colorless: 4 }, { activeSeatId: 2 })
    const refused = without.cast('Hungering Yeti', 'yeti')
    expect(refused.ok).toBe(false)
    expect(refused.error).toMatch(/sorcery/i)
    // An opponent's green permanent doesn't count.
    without.seats[1].battlefieldCards.push(without.copy('Grizzly Bears', 'their-bears', 2))
    expect(without.cast('Hungering Yeti', 'yeti-2').ok).toBe(false)

    const game = table({ red: 1, colorless: 4 }, { activeSeatId: 2 })
    game.seats[0].battlefieldCards.push(game.copy('Grizzly Bears', 'bears'))
    const response = game.cast('Hungering Yeti', 'yeti')
    expect(response.ok, response.error).toBe(true)
  })

  it('casts Swift Reckoning at instant speed with spell mastery', () => {
    const setup = (instants: number) => {
      const game = table({ white: 1, colorless: 1 }, { activeSeatId: 2, step: 'declareBlockers' })
      game.seats[1].battlefieldCards.push({ ...game.copy('Grizzly Bears', 'tapped-bears', 2), rotation: 90 })
      for (let index = 0; index < instants; index += 1) game.seats[0].graveyardCards.push(game.copy('Lightning Bolt', `bolt-${index}`))
      return game
    }
    const refused = setup(1).cast('Swift Reckoning', 'reckoning', { targetCardId: 'tapped-bears' })
    expect(refused.ok).toBe(false)
    const game = setup(2)
    const response = game.cast('Swift Reckoning', 'reckoning', { targetCardId: 'tapped-bears' })
    expect(response.ok, response.error).toBe(true)
  })
})
