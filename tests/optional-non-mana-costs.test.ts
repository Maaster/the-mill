import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// NM1: "Whenever this creature attacks, you may sacrifice another creature /
// pay 2 life. If you do, ...": the payment is the only choice.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Brawl-Bash Ogre', 'Arrogant Poet', 'Grizzly Bears'])
})

function table(name: string) {
  const copy = (cardName: string, id: string) => ({ ...structuredClone(cards.get(cardName)), id, ownerSeatId: 1,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
  const source = copy(name, 'source')
  seats[0].battlefieldCards.push(source, copy('Grizzly Bears', 'bears'))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 3, step: 'declareAttackers',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const event = { type: 'creature-attacks', cardId: 'source', seatId: 1, defenderSeatId: 2 }
  queueTriggeredAbilities(seats, state, [event], getBattlefieldTriggeredAbilities(seats, [event], state))
  expect(state.stack).toHaveLength(1)
  expect(resolveTopOfStack(seats, state).ok).toBe(true)
  const answer = (choice: object) => {
    const answered: any = resolvePendingKeywordChoice(seats, state, 1, choice)
    expect(answered.ok, answered.error).toBe(true)
  }
  const view = () => {
    refreshBattlefieldRuleEffects(seats, state)
    return deriveCardCharacteristics(source, state.continuousEffects, seats, state) as any
  }
  return { seats, state, answer, view }
}

describe('a you-may non-mana cost', () => {
  it('sacrifices the chosen creature and gets +2/+2 (Brawl-Bash Ogre)', () => {
    const game = table('Brawl-Bash Ogre')
    // One decision: which creature to sacrifice, or none (no separate yes/no first).
    expect(game.state.pendingKeywordChoice.decision).toMatchObject({ type: 'chooseObjects', min: 0, max: 1 })
    game.answer({ cardIds: ['bears'] })
    expect(game.seats[0].graveyardCards.map((card: any) => card.id)).toEqual(['bears'])
    const derived = game.view()
    expect([derived.power, derived.toughness]).toEqual([5, 5])
  })

  it('does nothing when you sacrifice nothing (Brawl-Bash Ogre)', () => {
    const game = table('Brawl-Bash Ogre')
    game.answer({ cardIds: [] })
    expect(game.seats[0].battlefieldCards.map((card: any) => card.id)).toEqual(['source', 'bears'])
    const derived = game.view()
    expect([derived.power, derived.toughness]).toEqual([3, 3])
  })

  it('pays 2 life to gain flying (Arrogant Poet)', () => {
    const game = table('Arrogant Poet')
    expect(game.state.pendingKeywordChoice.decision).toMatchObject({ type: 'yesNo' })
    game.answer({ value: 'yes' })
    expect(game.seats[0].lifeTotal).toBe(18)
    expect(game.view().keywords).toContain('Flying')
  })
})
