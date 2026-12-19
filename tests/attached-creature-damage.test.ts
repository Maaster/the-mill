import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities } from '../server/card-rules.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { dealDamageForRules } from '../server/rules-state/rules-damage.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// TF1: "Whenever enchanted creature deals damage / is dealt damage" (the damage
// trigger's sourceIsAttached / recipientIsAttached): the creature the Aura is
// attached to, once for each batch of damage, with all of that damage.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Vampiric Link', 'Ragged Veins', "Druid's Call", 'Sleep Magic', 'Backfire',
    'Visions of Brutality', 'Hill Giant', 'Savannah Lions', 'Grizzly Bears'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId: number, extra: any = {}) => ({ ...structuredClone(cards.get(name)), id,
    ownerSeatId, rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0, ...extra })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const resolve = () => {
    while (state.stack.length) {
      const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
    }
  }
  // One batch of damage (as in a combat damage step): each [source, recipient, amount].
  const damage = (hits: Array<[string, { cardId?: string, seatId?: number }, number]>, triggers?: number) => {
    const events: any[] = []
    for (const [sourceCardId, recipient, amount] of hits) {
      const controllerSeatId = seats.find((seat) => seat.battlefieldCards.some((card: any) => card.id === sourceCardId)).id
      const error = dealDamageForRules(seats, state, { sourceCardId, controllerSeatId },
        { sourceCardId, targetCardId: recipient.cardId, targetSeatId: recipient.seatId }, events, () => amount)
      expect(error).toBeUndefined()
    }
    queueTriggeredAbilities(seats, state, events, getBattlefieldTriggeredAbilities(seats, events, state))
    if (triggers !== undefined) expect(state.stack).toHaveLength(triggers)
    resolve()
  }
  return { seats, state, copy, damage }
}

describe('whenever enchanted creature deals damage', () => {
  it('gains all the damage the enchanted creature dealt in one batch, once (Vampiric Link)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Hill Giant', 'giant', 1),
      game.copy('Vampiric Link', 'link', 1, { attachedToCardId: 'giant' }))
    game.seats[1].battlefieldCards.push(game.copy('Grizzly Bears', 'bears', 2))
    game.damage([['giant', { cardId: 'bears' }, 1], ['giant', { seatId: 2 }, 2]], 1)
    expect(game.seats[0].lifeTotal).toBe(23)
    // Damage from a creature it doesn't enchant.
    game.damage([['bears', { cardId: 'giant' }, 2]])
    expect(game.seats[0].lifeTotal).toBe(23)
  })

  it("makes the enchanted creature's controller lose that much life (Visions of Brutality)", () => {
    const game = table()
    game.seats[1].battlefieldCards.push(game.copy('Hill Giant', 'giant', 2))
    game.seats[0].battlefieldCards.push(game.copy('Visions of Brutality', 'visions', 1, { attachedToCardId: 'giant' }))
    game.damage([['giant', { seatId: 1 }, 3]])
    expect(game.seats[0].lifeTotal).toBe(17)
    expect(game.seats[1].lifeTotal).toBe(17)
  })

  it("deals the damage dealt to you to that creature's controller (Backfire)", () => {
    const game = table()
    game.seats[1].battlefieldCards.push(game.copy('Hill Giant', 'giant', 2), game.copy('Savannah Lions', 'lions', 2))
    game.seats[0].battlefieldCards.push(game.copy('Backfire', 'backfire', 1, { attachedToCardId: 'giant' }))
    game.damage([['giant', { seatId: 1 }, 3]])
    expect(game.seats[0].lifeTotal).toBe(17)
    expect(game.seats[1].lifeTotal).toBe(17)
    // Damage to a creature isn't damage to you; another creature's damage doesn't count.
    game.seats[0].battlefieldCards.push(game.copy('Grizzly Bears', 'bears', 1))
    game.damage([['giant', { cardId: 'bears' }, 1], ['lions', { seatId: 1 }, 2]])
    expect(game.seats[0].lifeTotal).toBe(15)
    expect(game.seats[1].lifeTotal).toBe(17)
  })
})

describe('whenever enchanted creature is dealt damage', () => {
  it('loses all the damage dealt to it in one batch, once (Ragged Veins)', () => {
    const game = table()
    game.seats[1].battlefieldCards.push(game.copy('Hill Giant', 'giant', 2))
    game.seats[0].battlefieldCards.push(game.copy('Ragged Veins', 'veins', 1, { attachedToCardId: 'giant' }),
      game.copy('Grizzly Bears', 'bears', 1), game.copy('Savannah Lions', 'lions', 1))
    game.damage([['bears', { cardId: 'giant' }, 1], ['lions', { cardId: 'giant' }, 1]], 1)
    expect(game.seats[1].lifeTotal).toBe(18)
    // Damage to another creature.
    game.damage([['giant', { cardId: 'bears' }, 1]], 0)
    expect(game.seats[1].lifeTotal).toBe(18)
  })

  it("creates that many Squirrels for the creature's controller (Druid's Call)", () => {
    const game = table()
    game.seats[1].battlefieldCards.push(game.copy('Hill Giant', 'giant', 2))
    game.seats[0].battlefieldCards.push(game.copy("Druid's Call", 'call', 1, { attachedToCardId: 'giant' }),
      game.copy('Grizzly Bears', 'bears', 1))
    game.damage([['bears', { cardId: 'giant' }, 2]])
    const squirrels = game.seats[1].battlefieldCards.filter((card: any) => card.name === 'Squirrel')
    expect(squirrels).toHaveLength(2)
    expect(game.seats[0].battlefieldCards.some((card: any) => card.name === 'Squirrel')).toBe(false)
  })

  it('sacrifices the Aura (Sleep Magic)', () => {
    const game = table()
    game.seats[1].battlefieldCards.push(game.copy('Hill Giant', 'giant', 2))
    game.seats[0].battlefieldCards.push(game.copy('Sleep Magic', 'sleep', 1, { attachedToCardId: 'giant' }),
      game.copy('Grizzly Bears', 'bears', 1))
    game.damage([['bears', { cardId: 'giant' }, 1]])
    expect(game.seats[0].battlefieldCards.some((card: any) => card.id === 'sleep')).toBe(false)
    expect(game.seats[0].graveyardCards.map((card: any) => card.id)).toContain('sleep')
  })
})
