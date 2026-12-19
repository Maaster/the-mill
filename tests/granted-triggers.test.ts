import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition, getCopiedTriggers } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// GT2: triggered abilities an effect grants a creature ("Until end of turn,
// those creatures gain 'Whenever this creature deals combat damage to a
// player, draw a card.'").
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Open into Wonder', 'Grizzly Bears', 'Forest'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: [1, 2, 3].map((index) => ({ ...copy('Forest', `library-${id}-${index}`), ownerSeatId: id })),
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const bears = copy('Grizzly Bears', 'bears')
  seats[0].battlefieldCards.push(bears)
  const spell = copy('Open into Wonder', 'wonder')
  seats[0].handCards.push(spell)
  const response: any = castSpell(seats, state, 1, 'wonder', getCardSpellDefinition(spell), { targetCardIds: ['bears'] }, [], { xValue: 1 })
  expect(response.ok, response.error).toBe(true)
  expect(resolveTopOfStack(seats, state).ok).toBe(true)
  const combatDamage = () => {
    const event = { type: 'damage-dealt', sourceCardId: 'bears', targetSeatId: 2, amount: 2, combatDamage: true }
    queueTriggeredAbilities(seats, state, [event], getBattlefieldTriggeredAbilities(seats, [event], state))
    while (state.stack.length > 0) expect(resolveTopOfStack(seats, state).ok).toBe(true)
  }
  return { seats, state, bears, combatDamage }
}

describe('granted triggered abilities', () => {
  it('draws a card when the creature deals combat damage this turn (Open into Wonder)', () => {
    const game = table()
    game.combatDamage()
    expect(game.seats[0].handCards).toHaveLength(1)
  })

  it('ends with the turn', () => {
    const game = table()
    game.state.turnNumber = 3
    game.combatDamage()
    expect(game.seats[0].handCards).toHaveLength(0)
  })

  it('belongs to the object it was granted to: not after it left and returned', () => {
    const game = table()
    expect(getCopiedTriggers(game.bears, game.seats, game.state)).toHaveLength(1)
    // Left the battlefield (the leave event may still see it), then returned.
    game.bears.battlefieldExits = 1
    expect(getCopiedTriggers(game.bears, game.seats, game.state)).toHaveLength(0)
    // Copies don't get it (not a copiable value).
    expect(getCopiedTriggers(game.bears)).toHaveLength(0)
  })
})
