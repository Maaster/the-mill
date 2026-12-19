import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities } from '../server/card-rules.mjs'
import { createRulesRuntimeState, queueTriggeredAbilities } from '../server/rules-engine.mjs'
import { resolvePendingKeywordChoice, resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// ZC13: "sacrifice it unless you return an enchantment to its owner's hand"
// (Drake Familiar), "... unless you return a basic land card from your
// graveyard to your hand" (Harvest Wurm), "you may return an enchantment you
// control to its owner's hand. If you do, you gain 3 life" (Geothermal Kami),
// "return another creature you control to its owner's hand. If you do, put a
// +1/+1 counter on it. Otherwise, you may return it" (Mistbreath Elder).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Drake Familiar', 'Harvest Wurm', 'Geothermal Kami', 'Mistbreath Elder', 'Pacifism',
    'Forest', 'Grizzly Bears', 'Lightning Bolt'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const trigger = (event: any) => {
    queueTriggeredAbilities(seats, state, [event], getBattlefieldTriggeredAbilities(seats, [event], state))
    expect(state.stack.length).toBeGreaterThan(0)
  }
  const enters = (cardId: string) => trigger({ type: 'permanent-entered', cardId, seatId: 1 })
  const resolve = () => {
    const resolved: any = resolveTopOfStack(seats, state)
    expect(resolved.ok, resolved.error).toBe(true)
  }
  const answer = (value: any) => {
    const response: any = resolvePendingKeywordChoice(seats, state, 1, value)
    expect(response.ok, response.error).toBe(true)
  }
  const ids = (zone: any[]) => zone.map((card: any) => card.id).sort()
  return { seats, state, copy, enters, trigger, resolve, answer, ids }
}

describe('returning a permanent or card, then "if you do" or "unless"', () => {
  it('sacrifices Drake Familiar unless you return an enchantment', () => {
    const returned = table()
    returned.seats[0].battlefieldCards.push(returned.copy('Drake Familiar', 'drake'))
    returned.seats[1].battlefieldCards.push(returned.copy('Pacifism', 'their-pacifism', 2))
    returned.enters('drake')
    returned.resolve()
    returned.answer({ cardIds: ['their-pacifism'] })
    expect(returned.ids(returned.seats[1].handCards)).toEqual(['their-pacifism'])
    expect(returned.ids(returned.seats[0].battlefieldCards)).toEqual(['drake'])

    const kept = table()
    kept.seats[0].battlefieldCards.push(kept.copy('Drake Familiar', 'drake'), kept.copy('Pacifism', 'my-pacifism'))
    kept.enters('drake')
    kept.resolve()
    kept.answer({ cardIds: [] })
    expect(kept.ids(kept.seats[0].graveyardCards)).toEqual(['drake'])
    expect(kept.ids(kept.seats[0].battlefieldCards)).toEqual(['my-pacifism'])
  })

  it('sacrifices Harvest Wurm unless you return a basic land card from your graveyard', () => {
    const returned = table()
    returned.seats[0].battlefieldCards.push(returned.copy('Harvest Wurm', 'wurm'))
    returned.seats[0].graveyardCards.push(returned.copy('Forest', 'forest'), returned.copy('Lightning Bolt', 'bolt'))
    returned.enters('wurm')
    returned.resolve()
    returned.answer({ cardIds: ['forest'] })
    expect(returned.ids(returned.seats[0].handCards)).toEqual(['forest'])
    expect(returned.ids(returned.seats[0].battlefieldCards)).toEqual(['wurm'])

    const none = table()
    none.seats[0].battlefieldCards.push(none.copy('Harvest Wurm', 'wurm'))
    none.seats[0].graveyardCards.push(none.copy('Lightning Bolt', 'bolt'))
    none.enters('wurm')
    none.resolve()
    if (none.state.pendingKeywordChoice) none.answer({ cardIds: [] })
    expect(none.ids(none.seats[0].graveyardCards)).toEqual(['bolt', 'wurm'])
  })

  it('gains 3 life only when Geothermal Kami returned an enchantment', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Geothermal Kami', 'kami'), game.copy('Pacifism', 'my-pacifism'))
    game.enters('kami')
    game.resolve()
    game.answer({ value: 'yes' })
    // A forced choice with one option may be made for the player.
    if (game.state.pendingKeywordChoice) game.answer({ cardIds: ['my-pacifism'] })
    expect(game.ids(game.seats[0].handCards)).toEqual(['my-pacifism'])
    expect(game.seats[0].lifeTotal).toBe(23)
  })

  it('bounces another creature for a counter, or may return Mistbreath Elder itself', () => {
    const upkeep = { type: 'upkeep-begins', cardId: 'elder', seatId: 1 }
    const bounced = table()
    bounced.state.step = 'upkeep'
    bounced.seats[0].battlefieldCards.push(bounced.copy('Mistbreath Elder', 'elder'), bounced.copy('Grizzly Bears', 'bears'))
    bounced.trigger(upkeep)
    bounced.resolve()
    if (bounced.state.pendingKeywordChoice) bounced.answer({ cardIds: ['bears'] })
    expect(bounced.ids(bounced.seats[0].handCards)).toEqual(['bears'])
    expect(bounced.seats[0].battlefieldCards.find((card: any) => card.id === 'elder').plusOneCounters).toBe(1)

    const alone = table()
    alone.state.step = 'upkeep'
    alone.seats[0].battlefieldCards.push(alone.copy('Mistbreath Elder', 'elder'))
    alone.trigger(upkeep)
    alone.resolve()
    if (alone.state.pendingKeywordChoice?.decision?.type !== 'yesNo' && alone.state.pendingKeywordChoice) {
      alone.answer({ cardIds: [] })
    }
    alone.answer({ value: 'yes' })
    expect(alone.ids(alone.seats[0].handCards)).toEqual(['elder'])
  })
})
