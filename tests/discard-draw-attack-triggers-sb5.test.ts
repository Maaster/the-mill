import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { castSpell, createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { performDrawEvent } from '../server/rules-state.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// SB5: "When you discard this card" (Titanbones, Bartered Cow), "whenever an
// opponent draws their second card each turn" (Faerie Mastermind), "whenever
// enchanted creature attacks" on an Aura (Coercive Impetus), and "you don't
// control" in filters (Plague Wind).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Titanbones, Towering Heart', 'Bartered Cow', 'Mind Rot', 'Faerie Mastermind',
    'Coercive Impetus', 'Plague Wind', 'Grizzly Bears', 'Forest'])
})

const MANA = { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 }

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: [1, 2, 3, 4].map((index) => copy('Forest', `deck-${id}-${index}`, id)), manaCounters: { ...MANA } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const resolve = () => {
    while (state.stack.length > 0 && !state.pendingKeywordChoice) {
      const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
    }
  }
  const cast = (spell: any, targets: any = {}) => {
    seats[0].handCards.push(spell)
    refreshBattlefieldRuleEffects(seats, state)
    const response: any = castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), targets,
      getBattlefieldTriggeredAbilities, {})
    expect(response.ok, response.error).toBe(true)
    resolve()
  }
  const queue = (events: any[]) => {
    queueTriggeredAbilities(seats, state, events, getBattlefieldTriggeredAbilities(seats, events, state))
    resolve()
  }
  const ids = (seat: any, zone = 'battlefieldCards') => seat[zone].map((card: any) => card.id)
  return { seats, state, copy, cast, queue, resolve, ids }
}

describe('when you discard this card', () => {
  it('gains 3 life for Titanbones and makes a Food for Bartered Cow when a spell makes you discard them', () => {
    const game = table()
    game.seats[0].handCards.push(game.copy('Titanbones, Towering Heart', 'titanbones'), game.copy('Bartered Cow', 'cow'))
    game.cast(game.copy('Mind Rot', 'mind-rot'), { targetSeatId: 1 })
    // The discards are chosen one at a time.
    for (const cardId of ['titanbones', 'cow']) {
      if (!game.state.pendingKeywordChoice) break
      expect(game.state.pendingKeywordChoice.decision).toMatchObject({ type: 'chooseOption' })
      const answered: any = resolvePendingKeywordChoice(game.seats, game.state, 1, { value: cardId }, getBattlefieldTriggeredAbilities)
      expect(answered.ok, answered.error).toBe(true)
      game.resolve()
    }
    expect(game.ids(game.seats[0], 'graveyardCards')).toEqual(expect.arrayContaining(['titanbones', 'cow', 'mind-rot']))
    expect(game.seats[0].lifeTotal).toBe(23)
    expect(game.seats[0].battlefieldCards.map((card: any) => card.name)).toEqual(['Food'])
  })
})

describe('whenever an opponent draws their second card each turn', () => {
  it('draws for Faerie Mastermind on the opponent\'s second draw only, not on yours', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Faerie Mastermind', 'mastermind'))
    const draw = (seatId: number) => game.queue(performDrawEvent(game.seats, game.state, seatId, 1).events ?? [])
    draw(2)
    expect(game.seats[0].handCards).toHaveLength(0)
    draw(1)
    draw(1)
    expect(game.seats[0].handCards).toHaveLength(2)
    draw(2)
    expect(game.seats[0].handCards).toHaveLength(3)
    draw(2)
    expect(game.seats[0].handCards).toHaveLength(3)
  })
})

describe('whenever enchanted creature attacks', () => {
  it('draws and loses 1 life for Coercive Impetus when the enchanted creature attacks, not another', () => {
    const game = table()
    game.seats[1].battlefieldCards.push(game.copy('Grizzly Bears', 'their-bears', 2), game.copy('Grizzly Bears', 'other-bears', 2))
    game.seats[0].battlefieldCards.push({ ...game.copy('Coercive Impetus', 'impetus'), attachedToCardId: 'their-bears' })
    game.state.activeSeatId = 2
    game.queue([{ type: 'creature-attacks', cardId: 'other-bears', seatId: 2, attackIndex: 0, attackCount: 1,
      defenderSeatId: 1, targetSeatId: 1 }])
    expect(game.seats[0].handCards).toHaveLength(0)
    game.queue([{ type: 'creature-attacks', cardId: 'their-bears', seatId: 2, attackIndex: 0, attackCount: 1,
      defenderSeatId: 1, targetSeatId: 1 }])
    expect(game.seats[0].handCards).toHaveLength(1)
    expect(game.seats[0].lifeTotal).toBe(19)
  })
})

describe('you don\'t control', () => {
  it('destroys only the creatures you don\'t control with Plague Wind', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Grizzly Bears', 'bears'))
    game.seats[1].battlefieldCards.push(game.copy('Grizzly Bears', 'their-bears', 2))
    game.cast(game.copy('Plague Wind', 'plague-wind'))
    expect(game.ids(game.seats[0])).toEqual(['bears'])
    expect(game.ids(game.seats[1])).toEqual([])
  })
})
