import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// KC5: "You may cast this spell as though it had flash if you pay {2} more to
// cast it": at a time a sorcery couldn't be cast, the spell costs {2} more
// (601.2f); in a main phase of your own with an empty stack it costs its
// mana cost.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Rout', 'Harbinger of the Tides', 'Grizzly Bears'])
})

function table(pool: Record<string, number>, { activeSeatId = 1, step = 'precombatMain' } = {}) {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
  seats[0].manaCounters = { ...seats[0].manaCounters, ...pool }
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step,
    activeSeatId, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const cast = (name: string, id: string) => {
    const spell = copy(name, id)
    seats[0].handCards.push(spell)
    return castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), {}, getBattlefieldTriggeredAbilities) as any
  }
  return { seats, state, copy, cast }
}

describe('cast as though it had flash for {2} more', () => {
  it('costs {2} more on an opponent\'s turn, and destroys all creatures (Rout)', () => {
    const short = table({ white: 2, colorless: 4 }, { activeSeatId: 2 })
    expect(short.cast('Rout', 'rout').ok).toBe(false)
    expect(short.seats[0].manaCounters).toMatchObject({ white: 2, colorless: 4 })
    const game = table({ white: 2, colorless: 5 }, { activeSeatId: 2 })
    game.seats[1].battlefieldCards.push(game.copy('Grizzly Bears', 'bear', 2))
    const cast = game.cast('Rout', 'rout')
    expect(cast.ok, cast.error).toBe(true)
    expect(game.seats[0].manaCounters).toMatchObject({ white: 0, colorless: 0 })
    expect(resolveTopOfStack(game.seats, game.state).ok).toBe(true)
    expect(game.seats[1].graveyardCards.map((card: any) => card.id)).toEqual(['bear'])
  })

  it('costs only its mana cost in your main phase (Rout)', () => {
    const game = table({ white: 2, colorless: 3 })
    const cast = game.cast('Rout', 'rout')
    expect(cast.ok, cast.error).toBe(true)
    expect(game.seats[0].manaCounters).toMatchObject({ white: 0, colorless: 0 })
  })

  it('casts a creature in combat for {2} more (Harbinger of the Tides)', () => {
    const short = table({ blue: 2, colorless: 1 }, { step: 'declareBlockers' })
    expect(short.cast('Harbinger of the Tides', 'harbinger').ok).toBe(false)
    const game = table({ blue: 2, colorless: 2 }, { step: 'declareBlockers' })
    const cast = game.cast('Harbinger of the Tides', 'harbinger')
    expect(cast.ok, cast.error).toBe(true)
    expect(game.seats[0].manaCounters).toMatchObject({ blue: 0, colorless: 0 })
  })
})
