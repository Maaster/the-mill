import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardRuleDefinition } from '../server/card-rules.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { destroyCreatureForRules } from '../server/rules-state/rules-destruction.mjs'
import { findBattlefieldCard } from '../server/rules-characteristics.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// EB4: "that ability triggers an additional time" statics (603.2d): by what
// caused the trigger (a permanent entering, a creature dying or attacking), or
// by whose ability it is.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Yarok, the Desecrated', 'Teysa Karlov', 'Twinflame Travelers', 'Soul Warden',
    'Zulaport Cutthroat', 'Healer of the Glade', 'Grizzly Bears', 'Isshin, Two Heavens as One', 'Infectious Horror'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const queue = (events: any[]) => queueTriggeredAbilities(seats, state, events, getBattlefieldTriggeredAbilities(seats, events, state))
  const enter = (name: string, id: string, seatId = 1) => {
    seats[seatId - 1].battlefieldCards.push(copy(name, id, seatId))
    return queue([{ type: 'permanent-entered', cardId: id, seatId }])
  }
  const resolveAll = () => {
    while (state.stack.length > 0) {
      const resolved: any = resolveTopOfStack(seats, state)
      expect(resolved.ok, resolved.error).toBe(true)
    }
  }
  return { seats, state, copy, queue, enter, resolveAll }
}

describe('triggered abilities that trigger an additional time', () => {
  it('reads the static from the imported definition (Yarok, the Desecrated)', () => {
    expect(getCardRuleDefinition(cards.get('Yarok, the Desecrated'))?.additionalTriggers)
      .toEqual([{ cause: { event: 'enters', where: {} } }])
  })

  it('doubles an ability a permanent entering triggers (Yarok, the Desecrated)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Yarok, the Desecrated', 'yarok'), game.copy('Soul Warden', 'warden'))
    expect(game.enter('Grizzly Bears', 'bears')).toBe(2)
    game.resolveAll()
    expect(game.seats[0].lifeTotal).toBe(22)
  })

  it("also when an opponent's permanent enters, but not for an opponent's ability (Yarok, the Desecrated)", () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Yarok, the Desecrated', 'yarok'), game.copy('Soul Warden', 'warden'))
    game.seats[1].battlefieldCards.push(game.copy('Soul Warden', 'their-warden', 2))
    // Your Soul Warden twice, theirs once.
    expect(game.enter('Grizzly Bears', 'their-bears', 2)).toBe(3)
    game.resolveAll()
    expect(game.seats[0].lifeTotal).toBe(22)
    expect(game.seats[1].lifeTotal).toBe(21)
  })

  it('triggers one additional time for each such static, not twice as often (two Yaroks)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Yarok, the Desecrated', 'yarok'), game.copy('Yarok, the Desecrated', 'yarok-2'),
      game.copy('Soul Warden', 'warden'))
    expect(game.enter('Grizzly Bears', 'bears')).toBe(3)
  })

  it('triggers once without the static', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Soul Warden', 'warden'))
    expect(game.enter('Grizzly Bears', 'bears')).toBe(1)
  })

  it('doubles an ability a creature dying triggers, not one an entering creature triggers (Teysa Karlov)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Teysa Karlov', 'teysa'), game.copy('Zulaport Cutthroat', 'cutthroat'),
      game.copy('Soul Warden', 'warden'))
    game.seats[0].battlefieldCards.push(game.copy('Grizzly Bears', 'dead'))
    const events: any[] = []
    destroyCreatureForRules(game.seats, game.state, findBattlefieldCard(game.seats, 'dead'), {}, events)
    expect(game.seats[0].graveyardCards.map((card: any) => card.id)).toEqual(['dead'])
    expect(game.queue(events)).toBe(2)
    game.resolveAll()
    expect(game.seats[1].lifeTotal).toBe(18)
    expect(game.enter('Grizzly Bears', 'bears')).toBe(1)
  })

  it('doubles an ability a creature attacking triggers (Isshin, Two Heavens as One)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Isshin, Two Heavens as One', 'isshin'), game.copy('Infectious Horror', 'horror'))
    expect(game.queue([{ type: 'creature-attacks', cardId: 'horror', seatId: 1, attackIndex: 0, attackCount: 1, defenderSeatId: 2,
      targetSeatId: 2 }])).toBe(2)
    game.resolveAll()
    expect(game.seats[1].lifeTotal).toBe(16)
  })

  it('doubles the abilities of another Elemental you control (Twinflame Travelers)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Twinflame Travelers', 'travelers'))
    expect(game.enter('Healer of the Glade', 'healer')).toBe(2)
    game.resolveAll()
    expect(game.seats[0].lifeTotal).toBe(26)
  })
})
