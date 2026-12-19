import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState, queueTriggeredAbilities } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// ZC10: "return a Zombie card at random from your graveyard to your hand"
// (Ghoulraiser) and "exile it, then return two creature cards at random from
// your graveyard to the battlefield" (Moldgraf Monstrosity).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Ghoulraiser', 'Moldgraf Monstrosity', 'Murder', 'Gravedigger', 'Grizzly Bears',
    'Lightning Bolt', 'Island'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: [copy('Island', `deck-${id}`, id)],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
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
  const ids = (zone: any[]) => zone.map((card: any) => card.id).sort()
  return { seats, state, copy, cast, resolve, ids }
}

describe('cards returned at random from your graveyard', () => {
  it('returns the only Zombie card, not another card (Ghoulraiser)', () => {
    const game = table()
    game.seats[0].graveyardCards.push(game.copy('Gravedigger', 'zombie'), game.copy('Grizzly Bears', 'bears'),
      game.copy('Lightning Bolt', 'bolt'))
    game.cast('Ghoulraiser', 'ghoulraiser')
    game.resolve()
    game.resolve()
    expect(game.ids(game.seats[0].handCards)).toEqual(['zombie'])
  })

  it('exiles itself and returns two of the creature cards (Moldgraf Monstrosity)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Moldgraf Monstrosity', 'moldgraf'))
    game.seats[0].graveyardCards.push(game.copy('Grizzly Bears', 'bears-1'), game.copy('Grizzly Bears', 'bears-2'),
      game.copy('Gravedigger', 'digger'), game.copy('Lightning Bolt', 'bolt'))
    game.cast('Murder', 'murder', { targetCardId: 'moldgraf' })
    game.resolve()
    game.resolve()
    expect(game.ids(game.seats[0].exileCards)).toEqual(['moldgraf'])
    const returned = game.seats[0].battlefieldCards.map((card: any) => card.id)
    expect(returned).toHaveLength(2)
    expect(returned.every((id: string) => ['bears-1', 'bears-2', 'digger'].includes(id))).toBe(true)
    expect(game.seats[0].graveyardCards.map((card: any) => card.id)).toContain('bolt')
  })
})
