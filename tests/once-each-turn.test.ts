import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility, queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { destroyPermanentForRules } from '../server/rules-state.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// KA5: "This ability triggers only once each turn." and a mana ability's
// "Activate only once each turn." (per-turn activation limit).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Whispering Wizard', 'Tokka & Rahzar, Unsupervised', 'Salvaged Manaworker', 'Sol Ring',
    'Grizzly Bears', 'Forest'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId: number) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true, handCards: [],
    battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: [1, 2, 3].map((index) => copy('Forest', `deck-${id}-${index}`, id)),
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const resolve = () => {
    while (state.stack.length > 0) {
      const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
    }
  }
  const put = (seat: number, name: string, id: string) => {
    const card = copy(name, id, seat)
    seats[seat - 1].battlefieldCards.push(card)
    return card
  }
  const cast = (name: string, id: string) => {
    const spell = copy(name, id, 1)
    seats[0].handCards.push(spell)
    const response: any = castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), {}, getBattlefieldTriggeredAbilities)
    expect(response.ok, response.error).toBe(true)
    resolve()
  }
  // A mana ability, choosing green (chosenManaColor).
  const addGreen = (card: any) => activateLandAbility(seats, state, 1, card.id, 0, undefined, undefined, undefined, undefined,
    undefined, undefined, undefined, undefined, undefined, undefined, undefined, 'green')
  const tokens = () => seats[0].battlefieldCards.filter((card: any) => card.isToken)
  return { seats, state, put, cast, resolve, tokens, addGreen }
}

describe('once each turn', () => {
  it('Whispering Wizard makes one Spirit for two noncreature spells in a turn, and another next turn', () => {
    const game = table()
    game.put(1, 'Whispering Wizard', 'wizard')
    game.cast('Sol Ring', 'ring-1')
    game.cast('Sol Ring', 'ring-2')
    expect(game.tokens().map((card: any) => card.name)).toEqual(['Spirit'])
    game.state.turnNumber += 1
    game.cast('Sol Ring', 'ring-3')
    expect(game.tokens()).toHaveLength(2)
  })

  it('Tokka & Rahzar get one counter and one Treasure however many of your creatures leave in a turn', () => {
    const game = table()
    const tokka = game.put(1, 'Tokka & Rahzar, Unsupervised', 'tokka')
    for (const id of ['bears-1', 'bears-2']) {
      game.put(1, 'Grizzly Bears', id)
      const left: any = destroyPermanentForRules(game.seats, game.state, id)
      queueTriggeredAbilities(game.seats, game.state, [left.event], getBattlefieldTriggeredAbilities)
      game.resolve()
    }
    expect(tokka.plusOneCounters).toBe(1)
    expect(game.tokens().map((card: any) => card.name)).toEqual(['Treasure'])
  })

  it('Salvaged Manaworker\'s mana ability can be activated only once each turn', () => {
    const game = table()
    const manaworker = game.put(1, 'Salvaged Manaworker', 'manaworker')
    const first: any = game.addGreen(manaworker)
    expect(first.ok, first.error).toBe(true)
    game.resolve()
    expect(game.addGreen(manaworker)).toMatchObject({ ok: false, error: expect.stringContaining('only once each turn') })
    game.state.turnNumber += 1
    const next: any = game.addGreen(manaworker)
    expect(next.ok, next.error).toBe(true)
  })
})
