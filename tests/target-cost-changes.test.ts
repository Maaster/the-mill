import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// CR1: "This spell costs {N} less (more) to cast if it targets a <permanent>":
// the chosen targets decide the cost (601.2f).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Ajani\'s Response', 'Dragon\'s Prey', 'Revoke Demise', 'Grizzly Bears',
    'Shivan Dragon', 'Forest'])
})

function table(mana: Record<string, number>) {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0, ...(id === 1 ? mana : {}) } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const cast = (name: string, targets: Record<string, unknown>) => {
    const spell = copy(name, `spell-${name}`)
    seats[0].handCards.push(spell)
    return castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), targets) as any
  }
  return { seats, state, copy, cast }
}

describe('cost changes that depend on the target', () => {
  it('costs {3} less when it targets a tapped creature (Ajani\'s Response, {4}{W})', () => {
    const untapped = table({ white: 1, colorless: 1 })
    untapped.seats[1].battlefieldCards.push(untapped.copy('Grizzly Bears', 'bears', 2))
    expect(untapped.cast('Ajani\'s Response', { targetCardId: 'bears' }).ok).toBe(false)
    const tapped = table({ white: 1, colorless: 1 })
    tapped.seats[1].battlefieldCards.push({ ...tapped.copy('Grizzly Bears', 'bears', 2), rotation: 90 })
    expect(tapped.cast('Ajani\'s Response', { targetCardId: 'bears' }).ok).toBe(true)
    expect(tapped.seats[0].manaCounters).toMatchObject({ white: 0, colorless: 0 })
  })

  it('costs {2} more when it targets a Dragon (Dragon\'s Prey, {2}{B})', () => {
    const dragon = table({ black: 1, colorless: 2 })
    dragon.seats[1].battlefieldCards.push(dragon.copy('Shivan Dragon', 'dragon', 2))
    expect(dragon.cast('Dragon\'s Prey', { targetCardId: 'dragon' }).ok).toBe(false)
    const bears = table({ black: 1, colorless: 2 })
    bears.seats[1].battlefieldCards.push(bears.copy('Grizzly Bears', 'bears', 2))
    expect(bears.cast('Dragon\'s Prey', { targetCardId: 'bears' }).ok).toBe(true)
  })

  it('checks a card target in a graveyard (Revoke Demise, {4}{B})', () => {
    const game = table({ black: 1, colorless: 2 })
    game.seats[0].graveyardCards.push(game.copy('Grizzly Bears', 'bears'))
    const response = game.cast('Revoke Demise', { targetCardId: 'bears' })
    expect(response.ok, response.error).toBe(true)
  })
})
