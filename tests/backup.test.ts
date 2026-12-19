import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition, getCopiedTriggers } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'
import { targetCardIds } from './support/trigger-targets'

// QB2: Backup N (702.165): "When this creature enters, put N +1/+1 counters
// on target creature. If that's another creature, it gains the following
// abilities until end of turn."
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Doomskar Warrior', 'Cragsmasher Yeti', 'Bola Slinger', "Hunter's Prowess",
    'Grizzly Bears', 'Forest'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: [1, 2, 3, 4].map((index) => copy('Forest', `library-${id}-${index}`, id)),
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const bears = copy('Grizzly Bears', 'bears')
  seats[0].battlefieldCards.push(bears)
  const resolveAll = () => {
    while (state.stack.length > 0) {
      expect(state.pendingKeywordChoice).toBeFalsy()
      expect(resolveTopOfStack(seats, state).ok).toBe(true)
    }
  }
  // The creature enters; its backup trigger targets `targetId`.
  const enter = (name: string, id: string, targetId: string) => {
    const card = copy(name, id)
    seats[0].battlefieldCards.push(card)
    const event = { type: 'permanent-entered', cardId: id, seatId: 1 }
    const queued = queueTriggeredAbilities(seats, state, [event], getBattlefieldTriggeredAbilities(seats, [event], state))
    expect(targetCardIds(state)).toContain(targetId)
    const answered: any = resolvePendingKeywordChoice(seats, state, 1, { value: targetId })
    expect(answered.ok, answered.error).toBe(true)
    resolveAll()
    return { card, queued }
  }
  const combatDamage = (amount: number) => {
    const event = { type: 'damage-dealt', sourceCardId: 'bears', targetSeatId: 2, amount, combatDamage: true }
    return queueTriggeredAbilities(seats, state, [event], getBattlefieldTriggeredAbilities(seats, [event], state))
  }
  const keywords = (card: any) => deriveCardCharacteristics(card, state.continuousEffects, seats, state).keywords
  return { seats, state, bears, copy, enter, resolveAll, combatDamage, keywords }
}

describe('backup', () => {
  it('gives another creature the counter and its abilities: "look at that many cards" (Doomskar Warrior)', () => {
    const game = table()
    const { queued } = game.enter('Doomskar Warrior', 'warrior', 'bears')
    expect(queued).toBe(1)
    expect(game.bears.plusOneCounters).toBe(1)
    expect(game.keywords(game.bears)).toContain('Trample')
    expect(game.combatDamage(3)).toBe(1)
    expect(resolveTopOfStack(game.seats, game.state).ok).toBe(true)
    // Three cards looked at; a land may be put into the hand.
    const decision = game.state.pendingKeywordChoice?.decision
    expect(decision).toMatchObject({ type: 'chooseObjects' })
    expect(decision.options).toHaveLength(3)
    const answered: any = resolvePendingKeywordChoice(game.seats, game.state, 1, { cardIds: [decision.options[0].id] })
    expect(answered.ok, answered.error).toBe(true)
    game.resolveAll()
    expect(game.seats[0].handCards).toHaveLength(1)
    expect(game.seats[0].mainDeck).toHaveLength(3)
  })

  it('puts only the counter on itself (Bola Slinger)', () => {
    const game = table()
    const { card } = game.enter('Bola Slinger', 'slinger', 'slinger')
    expect(card.plusOneCounters).toBe(1)
    expect(getCopiedTriggers(card, game.seats, game.state)).toHaveLength(0)
  })

  it('grants an attack trigger until end of turn (Bola Slinger)', () => {
    const game = table()
    game.enter('Bola Slinger', 'slinger', 'bears')
    expect(getCopiedTriggers(game.bears, game.seats, game.state)).toHaveLength(1)
    game.state.turnNumber = 3
    expect(getCopiedTriggers(game.bears, game.seats, game.state)).toHaveLength(0)
  })

  it('grants the keyword after the backup, not the cycling before it (Cragsmasher Yeti)', () => {
    const game = table()
    game.enter('Cragsmasher Yeti', 'yeti', 'bears')
    expect(game.bears.plusOneCounters).toBe(2)
    expect(game.keywords(game.bears)).toContain('Trample')
    expect(game.keywords(game.bears).map((keyword: string) => keyword.toLowerCase())).not.toContain('mountaincycling')
  })
})

describe('a granted "that much" damage trigger', () => {
  it('draws as many cards as the damage dealt (Hunter\'s Prowess)', () => {
    const game = table()
    const spell = game.copy("Hunter's Prowess", 'prowess')
    game.seats[0].handCards.push(spell)
    const response: any = castSpell(game.seats, game.state, 1, 'prowess', getCardSpellDefinition(spell), { targetCardId: 'bears' },
      getBattlefieldTriggeredAbilities)
    expect(response.ok, response.error).toBe(true)
    game.resolveAll()
    expect(game.combatDamage(2)).toBe(1)
    game.resolveAll()
    expect(game.seats[0].handCards).toHaveLength(2)
  })
})
