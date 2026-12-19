import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { activateKeywordAbility, castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'
import { targetCardIds } from './support/trigger-targets'

// CW7: "When this creature is turned face up, ..." (708.8): it triggers as the
// morph (megamorph) creature is turned face up, and uses the stack.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Skirk Marauder', 'Liege of the Axe', 'Grizzly Bears', 'Forest'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId: number) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: [1, 2].map((index) => copy('Forest', `deck-${id}-${index}`, id)),
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 3, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const resolveAll = () => {
    for (let guard = 0; state.stack.length > 0 && !state.pendingKeywordChoice; guard += 1) {
      expect(guard).toBeLessThan(10)
      const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
    }
  }
  const castFaceDown = (name: string, id: string) => {
    const card = copy(name, id, 1)
    seats[0].handCards.push(card)
    seats[0].manaCounters.colorless = 3
    const cast: any = castSpell(seats, state, 1, id, getCardSpellDefinition(card) as any, {}, getBattlefieldTriggeredAbilities,
      { morph: true })
    expect(cast.ok, cast.error).toBe(true)
    resolveAll()
    return seats[0].battlefieldCards.find((permanent: any) => permanent.id === id)
  }
  const turnFaceUp = (id: string) => {
    const turned: any = activateKeywordAbility(seats, state, 1, id, 'morph', undefined, getBattlefieldTriggeredAbilities)
    expect(turned.ok, turned.error).toBe(true)
  }
  return { seats, state, copy, castFaceDown, turnFaceUp, resolveAll }
}

describe('when this creature is turned face up', () => {
  it('deals 2 damage to any target (Skirk Marauder)', () => {
    const game = table()
    game.castFaceDown('Skirk Marauder', 'marauder')
    const bears = game.copy('Grizzly Bears', 'bears', 2)
    game.seats[1].battlefieldCards.push(bears)
    game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 1, green: 0, colorless: 2 }
    game.turnFaceUp('marauder')
    // Turning it face up doesn't use the stack; its trigger does, and asks for its target.
    expect(targetCardIds(game.state)).toContain('bears')
    const answered: any = resolvePendingKeywordChoice(game.seats, game.state, 1, { value: 'bears' })
    expect(answered.ok, answered.error).toBe(true)
    game.resolveAll()
    expect(game.seats[1].graveyardCards.map((card: any) => card.id)).toEqual(['bears'])
  })

  it('untaps it, and doesn\'t trigger while it stays face down (Liege of the Axe)', () => {
    const game = table()
    const liege = game.castFaceDown('Liege of the Axe', 'liege')
    liege.rotation = 90
    game.resolveAll()
    expect(game.state.stack).toHaveLength(0)
    game.seats[0].manaCounters = { white: 1, blue: 0, black: 0, red: 0, green: 0, colorless: 1 }
    game.turnFaceUp('liege')
    expect(game.state.stack).toHaveLength(1)
    expect(liege.rotation).toBe(90)
    game.resolveAll()
    expect(liege.rotation).toBe(0)
  })
})
