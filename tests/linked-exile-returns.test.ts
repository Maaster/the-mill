import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState, queueTriggeredAbilities, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'
import { triggerTargetView } from './support/trigger-targets'

// ZC6: cards exiled by one ability, linked to their source (607), and
// returned by another when the source leaves the battlefield.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Realm Razer', 'Faceless Butcher', 'Murder', 'Forest', 'Island', 'Grizzly Bears'])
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

describe('linked exile returns', () => {
  it('exiles all lands and returns them tapped to their owners when it leaves (Realm Razer)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Forest', 'my-forest'))
    game.seats[1].battlefieldCards.push(game.copy('Island', 'their-island', 2))
    game.cast('Realm Razer', 'razer')
    game.resolve()
    game.resolve()
    expect(game.ids(game.seats[0].exileCards)).toEqual(['my-forest'])
    expect(game.ids(game.seats[1].exileCards)).toEqual(['their-island'])

    game.cast('Murder', 'murder', { targetCardId: 'razer' })
    game.resolve()
    game.resolve()
    const forest = game.seats[0].battlefieldCards.find((card: any) => card.id === 'my-forest')
    const island = game.seats[1].battlefieldCards.find((card: any) => card.id === 'their-island')
    expect(forest?.rotation).toBe(90)
    expect(island?.rotation).toBe(90)
    expect(game.seats[1].exileCards).toHaveLength(0)
  })

  it('returns only the creature it exiled (Faceless Butcher)', () => {
    const game = table()
    game.seats[1].battlefieldCards.push(game.copy('Grizzly Bears', 'bears', 2))
    game.seats[1].exileCards.push(game.copy('Grizzly Bears', 'other-exiled', 2))
    game.cast('Faceless Butcher', 'butcher')
    game.resolve()
    if (triggerTargetView(game.state)) expect(resolvePendingKeywordChoice(game.seats, game.state, 1, { value: 'bears' }).ok).toBe(true)
    game.resolve()
    expect(game.ids(game.seats[1].exileCards)).toEqual(['bears', 'other-exiled'])

    game.cast('Murder', 'murder', { targetCardId: 'butcher' })
    game.resolve()
    game.resolve()
    expect(game.ids(game.seats[1].battlefieldCards)).toEqual(['bears'])
    expect(game.ids(game.seats[1].exileCards)).toEqual(['other-exiled'])
  })
})
