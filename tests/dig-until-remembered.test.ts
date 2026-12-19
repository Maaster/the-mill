import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolvePendingKeywordChoice, resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility, queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { performStateBasedActions } from '../server/rules-state.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// DU2: reveal-until effects whose later steps read the revealed or the found
// card ("damage equal to the number of cards revealed this way", "damage
// equal to that card's mana value"), and the rest "on the bottom of your
// library in any order".
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Madcap Experiment', 'Erratic Explosion', 'Fathom Trawl', 'Jalira, Master Polymorphist',
    'Forest', 'Island', 'Opt', 'Grizzly Bears', 'Hill Giant', 'Sol Ring', 'Isamaru, Hound of Konda'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  // Seat 1's library from the top card down (mainDeck keeps the top card last).
  const library = (names: string[]) => {
    seats[0].mainDeck = names.map((name, index) => copy(name, `lib-${index}-${name}`)).reverse()
    seats[0].deckCount = names.length
  }
  // Answers: a value, or a function of the open decision.
  const answers: any[] = []
  const decisions: any[] = []
  const resolveAll = () => {
    while (state.stack.length > 0 || state.pendingKeywordChoice) {
      if (state.pendingKeywordChoice) {
        const decision = state.pendingKeywordChoice.decision
        decisions.push(decision)
        const answer = answers.shift()
        expect(answer, JSON.stringify(decision)).toBeDefined()
        const answered: any = resolvePendingKeywordChoice(seats, state, 1, typeof answer === 'function' ? answer(decision) : answer)
        expect(answered.ok, answered.error).toBe(true)
        continue
      }
      const resolved: any = resolveTopOfStack(seats, state)
      expect(resolved.ok, resolved.error).toBe(true)
      const events = [...(resolved.events ?? []), ...(performStateBasedActions(seats, state)?.events ?? [])]
      queueTriggeredAbilities(seats, state, events, getBattlefieldTriggeredAbilities(seats, events, state))
    }
    expect(answers).toEqual([])
  }
  const cast = (name: string, targets: Record<string, unknown> = {}) => {
    const spell = copy(name, `spell-${name}`)
    seats[0].handCards.push(spell)
    const response: any = castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), targets, getBattlefieldTriggeredAbilities)
    expect(response.ok, response.error).toBe(true)
    resolveAll()
  }
  const names = (zone: any[]) => zone.map((card: any) => card.name)
  // The cards ordered, reversed: the last one offered goes on the very bottom.
  const reversedOrder = (decision: any) => ({ values: decision.options.map((option: any) => option.id).reverse() })
  return { seats, state, copy, library, answers, decisions, resolveAll, cast, names, reversedOrder }
}

describe('reveal until, read by later steps and ordered (DU2)', () => {
  it('puts the artifact onto the battlefield and deals damage equal to the cards revealed (Madcap Experiment)', () => {
    const game = table()
    game.library(['Opt', 'Grizzly Bears', 'Sol Ring', 'Forest'])
    game.cast('Madcap Experiment')
    expect(game.names(game.seats[0].battlefieldCards)).toEqual(['Sol Ring'])
    // Three cards were revealed, Sol Ring included.
    expect(game.seats[0].lifeTotal).toBe(17)
    expect(game.names(game.seats[0].mainDeck).at(-1)).toBe('Forest')
    expect(game.names(game.seats[0].mainDeck).slice(0, 2).sort()).toEqual(['Grizzly Bears', 'Opt'])
  })

  it('deals damage equal to the nonland card\'s mana value and orders every revealed card (Erratic Explosion)', () => {
    const game = table()
    game.library(['Forest', 'Island', 'Hill Giant', 'Opt'])
    game.answers.push(game.reversedOrder)
    game.cast('Erratic Explosion', { targetSeatId: 2 })
    expect(game.seats[1].lifeTotal).toBe(16)
    expect(game.decisions.map((decision: any) => decision.type)).toEqual(['orderObjects'])
    // The order chosen: Hill Giant first (the very bottom), then Island, then Forest; Opt stays on top.
    expect(game.names(game.seats[0].mainDeck)).toEqual(['Hill Giant', 'Island', 'Forest', 'Opt'])
  })

  it('puts three nonland cards into your hand and the rest on the bottom in your order (Fathom Trawl)', () => {
    const game = table()
    game.library(['Forest', 'Opt', 'Island', 'Grizzly Bears', 'Hill Giant', 'Forest'])
    game.answers.push(game.reversedOrder)
    game.cast('Fathom Trawl')
    expect(game.names(game.seats[0].handCards).sort()).toEqual(['Grizzly Bears', 'Hill Giant', 'Opt'])
    expect(game.names(game.seats[0].mainDeck)).toEqual(['Island', 'Forest', 'Forest'])
  })

  it('skips a legendary creature card for a nonlegendary one (Jalira, Master Polymorphist)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Jalira, Master Polymorphist', 'jalira'), game.copy('Grizzly Bears', 'bear'))
    game.library(['Isamaru, Hound of Konda', 'Forest', 'Hill Giant', 'Opt'])
    const activated: any = activateLandAbility(game.seats, game.state, 1, 'jalira', 0, undefined, undefined, undefined,
      undefined, undefined, undefined, undefined, undefined, ['bear'])
    expect(activated.ok, activated.error).toBe(true)
    game.resolveAll()
    expect(game.seats[0].graveyardCards.map((card: any) => card.id)).toEqual(['bear'])
    expect(game.names(game.seats[0].battlefieldCards).sort()).toEqual(['Hill Giant', 'Jalira, Master Polymorphist'])
    expect(game.names(game.seats[0].mainDeck).at(-1)).toBe('Opt')
  })
})
