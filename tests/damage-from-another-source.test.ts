import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { performStateBasedActions } from '../server/rules-state.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// TX4: "<another object> deals N damage" (alternate damage source): the creature,
// not the spell or enchantment, is the source, so its lifelink applies; a
// source that left the battlefield deals it as it last existed.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Warstorm Surge', 'Stalking Vengeance', 'Justice Strike', 'Backlash',
    'Vampire Nighthawk', 'Grizzly Bears'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId: number) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const resolve = () => {
    while (state.stack.length && !state.pendingKeywordChoice) {
      const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
    }
  }
  // The trigger asks for its target: the opponent.
  const trigger = (events: any[]) => {
    queueTriggeredAbilities(seats, state, events, getBattlefieldTriggeredAbilities(seats, events, state))
    expect(state.pendingKeywordChoice?.decision).toBeDefined()
    const answered: any = resolvePendingKeywordChoice(seats, state, 1, { seatId: 2 })
    expect(answered.ok, answered.error).toBe(true)
    resolve()
  }
  const cast = (name: string, targetCardId: string) => {
    const card = copy(name, 'spell', 1)
    seats[0].handCards.push(card)
    const result: any = castSpell(seats, state, 1, card.id, getCardSpellDefinition(card), { targetCardId }, getBattlefieldTriggeredAbilities)
    expect(result.ok, result.error).toBe(true)
    resolve()
  }
  return { seats, state, copy, trigger, cast, life: () => seats.map((seat) => seat.lifeTotal) }
}

describe('damage dealt by another object', () => {
  it('has the entering creature deal damage equal to its power, with its lifelink (Warstorm Surge)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Warstorm Surge', 'surge', 1), game.copy('Vampire Nighthawk', 'hawk', 1))
    game.trigger([{ type: 'permanent-entered', cardId: 'hawk', seatId: 1 }])
    expect(game.life()).toEqual([22, 18])
  })

  it('has a creature that died deal the damage as it last existed (Stalking Vengeance)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Stalking Vengeance', 'vengeance', 1), game.copy('Vampire Nighthawk', 'hawk', 1))
    game.seats[0].battlefieldCards[1].damageMarked = 3
    const { events } = performStateBasedActions(game.seats, game.state) as any
    expect(game.seats[0].graveyardCards.map((card: any) => card.id)).toEqual(['hawk'])
    game.trigger(events)
    expect(game.life()).toEqual([22, 18])
  })

  it('has the target creature deal damage to itself equal to its power (Justice Strike)', () => {
    const game = table()
    game.seats[1].battlefieldCards.push(game.copy('Grizzly Bears', 'bears', 2))
    game.cast('Justice Strike', 'bears')
    expect(game.seats[1].graveyardCards.map((card: any) => card.id)).toEqual(['bears'])
  })

  it('taps the creature and has it deal damage to its controller, who gains its lifelink (Backlash)', () => {
    const game = table()
    game.seats[1].battlefieldCards.push(game.copy('Vampire Nighthawk', 'hawk', 2))
    game.cast('Backlash', 'hawk')
    expect(game.seats[1].battlefieldCards[0].rotation).toBe(90)
    // 2 damage to its controller, and 2 life from its lifelink.
    expect(game.life()).toEqual([20, 20])
  })
})
