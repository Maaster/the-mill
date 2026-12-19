import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// ET2: "Whenever one or more <permanents> you control enter": one trigger for
// the permanents that enter together.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Cloakwood Swarmkeeper', "Tocasia's Welcome", 'Raise the Alarm', 'Grizzly Bears',
    'Hill Giant', 'Island'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: [1, 2, 3, 4].map((index) => copy('Island', `deck-${id}-${index}`, id)),
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const resolveAll = () => {
    while (state.stack.length > 0 && !state.pendingKeywordChoice) {
      const resolved: any = resolveTopOfStack(seats, state)
      expect(resolved.ok, resolved.error).toBe(true)
      // The server queues the triggers of the events a resolution reports.
      queueTriggeredAbilities(seats, state, resolved.events ?? [], getBattlefieldTriggeredAbilities)
    }
  }
  return { seats, state, copy, resolveAll }
}

describe('one or more permanents entering together', () => {
  it('triggers once for two tokens created together (Cloakwood Swarmkeeper)', () => {
    const game = table()
    const keeper = game.copy('Cloakwood Swarmkeeper', 'keeper')
    game.seats[0].battlefieldCards.push(keeper)
    const alarm = game.copy('Raise the Alarm', 'alarm')
    game.seats[0].handCards.push(alarm)
    const cast: any = castSpell(game.seats, game.state, 1, alarm.id, getCardSpellDefinition(alarm), {}, getBattlefieldTriggeredAbilities)
    expect(cast.ok, cast.error).toBe(true)
    game.resolveAll()
    expect(game.seats[0].battlefieldCards.filter((card: any) => card.isToken)).toHaveLength(2)
    expect(keeper.plusOneCounters).toBe(1)
  })

  it('draws once each turn however many batches enter (Tocasia\'s Welcome)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy("Tocasia's Welcome", 'welcome'))
    const enter = (name: string, id: string) => {
      const card = game.copy(name, id)
      game.seats[0].battlefieldCards.push(card)
      const event = { type: 'permanent-entered', cardId: id, seatId: 1 }
      queueTriggeredAbilities(game.seats, game.state, [event], getBattlefieldTriggeredAbilities(game.seats, [event], game.state))
      game.resolveAll()
    }
    // Hill Giant (mana value 4) doesn't match; Grizzly Bears (2) does, once.
    enter('Hill Giant', 'giant')
    expect(game.seats[0].handCards).toHaveLength(0)
    enter('Grizzly Bears', 'bears-1')
    expect(game.seats[0].handCards).toHaveLength(1)
    enter('Grizzly Bears', 'bears-2')
    expect(game.seats[0].handCards).toHaveLength(1)
  })
})
