import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState, queueTriggeredAbilities, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// TZ3: a follow-up step putting a card from a hand onto the battlefield
// (Lessons from Life's land, tapped; Hunted Wumpus's "each other player may
// put a creature card"), and a graveyard card moved by a follow-up step
// (Angelic Destiny back to its owner's hand, Mortuary's creature card on top
// of your library).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Lessons from Life', 'Hunted Wumpus', 'Angelic Destiny', 'Mortuary', 'Murder',
    'Grizzly Bears', 'Hill Giant', 'Forest', 'Island', 'Plains'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 20, blue: 20, black: 20, red: 20, green: 20, colorless: 20 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const cast = (name: string, id: string, targets: any = {}) => {
    const spell = copy(name, id)
    seats[0].handCards.push(spell)
    const response: any = castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), targets, getBattlefieldTriggeredAbilities)
    expect(response.ok, response.error).toBe(true)
  }
  const resolve = () => {
    const resolved: any = resolveTopOfStack(seats, state)
    expect(resolved.ok, resolved.error).toBe(true)
    queueTriggeredAbilities(seats, state, resolved.events ?? [], getBattlefieldTriggeredAbilities)
  }
  const choose = (seatId: number, answer: Record<string, unknown>) => {
    const answered: any = resolvePendingKeywordChoice(seats, state, seatId, answer)
    expect(answered.ok, answered.error).toBe(true)
  }
  const ids = (zone: any[]) => zone.map((card: any) => card.id)
  return { seats, state, copy, cast, resolve, choose, ids }
}

describe('a card put from a hand onto the battlefield by a follow-up step', () => {
  it('puts a land card from your hand onto the battlefield tapped (Lessons from Life)', () => {
    const game = table()
    game.seats[0].mainDeck.push(game.copy('Island', 'island'), game.copy('Grizzly Bears', 'bears'), game.copy('Forest', 'forest'))
    game.cast('Lessons from Life', 'lessons')
    game.resolve()
    expect(game.ids(game.seats[0].handCards).sort()).toEqual(['bears', 'forest', 'island'])
    const options = JSON.stringify(game.state.pendingKeywordChoice?.decision)
    expect(options).toContain('forest')
    expect(options).not.toContain('bears')
    game.choose(1, { value: 'forest' })
    const forest = game.seats[0].battlefieldCards.find((card: any) => card.id === 'forest')
    expect(forest).toBeDefined()
    expect(forest.rotation).toBe(90)
  })

  it('lets each other player put a creature card from their hand onto the battlefield (Hunted Wumpus)', () => {
    const game = table()
    game.seats[1].handCards.push(game.copy('Hill Giant', 'giant', 2), game.copy('Plains', 'plains', 2))
    game.cast('Hunted Wumpus', 'wumpus')
    game.resolve()
    game.resolve()
    expect(game.state.pendingKeywordChoice?.seatId ?? game.state.pendingKeywordChoice?.decision?.chooserSeatId).toBe(2)
    const options = JSON.stringify(game.state.pendingKeywordChoice?.decision)
    expect(options).toContain('giant')
    expect(options).not.toContain('plains')
    game.choose(2, { value: 'giant' })
    expect(game.ids(game.seats[1].battlefieldCards)).toEqual(['giant'])
    expect(game.ids(game.seats[0].battlefieldCards)).toEqual(['wumpus'])
  })
})

describe('a graveyard card moved by a follow-up step', () => {
  it('returns the Aura to its owner\'s hand when the enchanted creature dies (Angelic Destiny)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Grizzly Bears', 'bears'),
      { ...game.copy('Angelic Destiny', 'destiny'), attachedToCardId: 'bears' })
    game.cast('Murder', 'murder', { targetCardId: 'bears' })
    game.resolve()
    expect(game.state.stack.at(-1)?.sourceCardId).toBe('destiny')
    game.resolve()
    expect(game.ids(game.seats[0].handCards)).toEqual(['destiny'])
    expect(game.ids(game.seats[0].graveyardCards).sort()).toEqual(['bears', 'murder'])
  })

  it('puts the creature card on top of your library (Mortuary)', () => {
    const game = table()
    game.seats[0].mainDeck.push(game.copy('Forest', 'forest'))
    game.seats[0].battlefieldCards.push(game.copy('Mortuary', 'mortuary'), game.copy('Grizzly Bears', 'bears'))
    game.cast('Murder', 'murder', { targetCardId: 'bears' })
    game.resolve()
    game.resolve()
    // The top of the library is the end of mainDeck.
    expect(game.ids(game.seats[0].mainDeck)).toEqual(['forest', 'bears'])
    expect(game.ids(game.seats[0].graveyardCards)).toEqual(['murder'])
  })
})
