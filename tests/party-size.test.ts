import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// QB1: the number of creatures in your party (700.8): up to one each of
// Cleric, Rogue, Warrior and Wizard among the creatures you control, each
// creature counted once.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Malakir Blood-Priest', 'Deadly Alliance', 'Sea Gate Colossus', 'Shieldmage Elder',
    'Cascade Seer', 'Krovikan Scoundrel', 'Shatterskull Minotaur', 'Grizzly Bears', 'Island'])
})

function table(pool: Record<string, number> = {}) {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2, 3].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: [1, 2, 3].map((index) => copy('Island', `deck-${id}-${index}`, id)),
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
  seats[0].manaCounters = { ...seats[0].manaCounters, ...pool }
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const add = (...names: string[]) => names.forEach((name, index) => seats[0].battlefieldCards.push(copy(name, `member-${index}`)))
  const cast = (name: string, id: string, targets: any = {}) => {
    const spell = copy(name, id)
    seats[0].handCards.push(spell)
    return castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), targets, getBattlefieldTriggeredAbilities) as any
  }
  return { seats, state, copy, add, cast }
}

describe('party size', () => {
  it('drains by the party size, counting a Cleric Wizard once (Malakir Blood-Priest)', () => {
    const game = table()
    // Blood-Priest (Cleric), Shieldmage Elder (Cleric Wizard), Cascade Seer
    // (Wizard): two roles filled; Krovikan Scoundrel (Rogue) makes three.
    game.add('Shieldmage Elder', 'Cascade Seer', 'Krovikan Scoundrel', 'Grizzly Bears')
    game.seats[0].battlefieldCards.push(game.copy('Malakir Blood-Priest', 'priest'))
    const event = { type: 'permanent-entered', cardId: 'priest', seatId: 1 }
    expect(queueTriggeredAbilities(game.seats, game.state, [event],
      getBattlefieldTriggeredAbilities(game.seats, [event], game.state))).toBe(1)
    expect(resolveTopOfStack(game.seats, game.state).ok).toBe(true)
    expect(game.seats.map((seat) => seat.lifeTotal)).toEqual([23, 17, 17])
  })

  it('costs {1} less for each creature in your party (Deadly Alliance)', () => {
    const refused = table({ black: 1 })
    refused.add('Malakir Blood-Priest', 'Cascade Seer', 'Krovikan Scoundrel')
    refused.seats[1].battlefieldCards.push(refused.copy('Grizzly Bears', 'bears', 2))
    expect(refused.cast('Deadly Alliance', 'alliance', { targetCardId: 'bears' }).ok).toBe(false)

    const game = table({ black: 1 })
    game.add('Malakir Blood-Priest', 'Cascade Seer', 'Krovikan Scoundrel', 'Shatterskull Minotaur')
    game.seats[1].battlefieldCards.push(game.copy('Grizzly Bears', 'bears', 2))
    const response = game.cast('Deadly Alliance', 'alliance', { targetCardId: 'bears' })
    expect(response.ok, response.error).toBe(true)
    expect(resolveTopOfStack(game.seats, game.state).ok).toBe(true)
    expect(game.seats[1].battlefieldCards).toHaveLength(0)
  })

  it('reduces a creature spell\'s cost too; two Wizards fill one role (Sea Gate Colossus)', () => {
    const refused = table({ colorless: 5 })
    refused.add('Cascade Seer', 'Cascade Seer', 'Grizzly Bears')
    expect(refused.cast('Sea Gate Colossus', 'colossus').ok).toBe(false)

    const game = table({ colorless: 5 })
    game.add('Cascade Seer', 'Krovikan Scoundrel')
    const response = game.cast('Sea Gate Colossus', 'colossus')
    expect(response.ok, response.error).toBe(true)
    expect(Object.values(game.seats[0].manaCounters).every((amount) => amount === 0)).toBe(true)
  })
})
