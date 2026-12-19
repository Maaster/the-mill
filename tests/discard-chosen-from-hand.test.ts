import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { activateLandAbility } from '../server/rules-stack.mjs'
import { resolvePendingKeywordChoice, resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// CO4: "Look at target player's hand and choose X cards from it. That player
// discards those cards." (Mind Warp), "... choose up to X cards from it, where
// X is the number of verse counters on Discordant Dirge" (sacrificed as the
// cost), "Look at target player's hand and choose a card from it" (Thrull
// Surgeon), "That player reveals their hand. You choose a nonland card from
// it. They discard that card." (Stinging Vitriol).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Mind Warp', 'Discordant Dirge', 'Thrull Surgeon', 'Stinging Vitriol', 'Grizzly Bears',
    'Hill Giant', 'Forest', 'Lightning Bolt'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId: number) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  for (const [name, id] of [['Grizzly Bears', 'bears'], ['Hill Giant', 'giant'], ['Forest', 'forest'], ['Lightning Bolt', 'bolt']]) {
    seats[1].handCards.push(copy(name, id, 2))
  }
  // Resolves the top of the stack, answering each decision with the cards listed.
  const resolve = (picks: string[][]) => {
    const result: any = resolveTopOfStack(seats, state)
    expect(result.ok, result.error).toBe(true)
    const asked: any[] = []
    while (state.pendingKeywordChoice) {
      const decision = state.pendingKeywordChoice.decision
      asked.push(decision)
      const answered: any = resolvePendingKeywordChoice(seats, state, decision.chooserSeatId, { cardIds: picks.shift() ?? [] })
      expect(answered.ok, answered.error).toBe(true)
    }
    return asked
  }
  const hand = () => seats[1].handCards.map((card: any) => card.id).sort()
  const graveyard = () => seats[1].graveyardCards.map((card: any) => card.id).sort()
  return { seats, state, copy, resolve, hand, graveyard }
}

describe('discarding cards you choose from a hand (CO4)', () => {
  it('chooses X cards from the target player\'s hand (Mind Warp)', () => {
    const game = table()
    const spell = game.copy('Mind Warp', 'warp', 1)
    game.seats[0].handCards.push(spell)
    const cast: any = castSpell(game.seats, game.state, 1, 'warp', getCardSpellDefinition(spell), { targetSeatId: 2 },
      getBattlefieldTriggeredAbilities, { xValue: 2 })
    expect(cast.ok, cast.error).toBe(true)
    const asked = game.resolve([['bears', 'bolt']])
    expect(asked).toEqual([expect.objectContaining({ type: 'chooseObjects', chooserSeatId: 1, min: 2, max: 2 })])
    expect(asked[0].options.map((option: any) => option.id).sort()).toEqual(['bears', 'bolt', 'forest', 'giant'])
    expect(game.hand()).toEqual(['forest', 'giant'])
    expect(game.graveyard()).toEqual(['bears', 'bolt'])
    // Looked at, not revealed.
    expect(game.state.publicHandRevealEvents ?? []).toEqual([])
  })

  it('chooses up to the verse counters the sacrificed enchantment had (Discordant Dirge)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push({ ...game.copy('Discordant Dirge', 'dirge', 1), counters: { verse: 3 } })
    const activated: any = activateLandAbility(game.seats, game.state, 1, 'dirge', 0, undefined, undefined, 2)
    expect(activated.ok, activated.error).toBe(true)
    expect(game.seats[0].graveyardCards.map((card: any) => card.id)).toEqual(['dirge'])
    const asked = game.resolve([['giant']])
    expect(asked).toEqual([expect.objectContaining({ type: 'chooseObjects', chooserSeatId: 1, min: 0, max: 3 })])
    expect(game.hand()).toEqual(['bears', 'bolt', 'forest'])
    expect(game.graveyard()).toEqual(['giant'])
  })

  it('chooses one card after sacrificing the creature (Thrull Surgeon)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Thrull Surgeon', 'surgeon', 1))
    const activated: any = activateLandAbility(game.seats, game.state, 1, 'surgeon', 0, undefined, undefined, 2)
    expect(activated.ok, activated.error).toBe(true)
    game.resolve([['forest']])
    expect(game.graveyard()).toEqual(['forest'])
  })

  it('reveals the hand and lets you choose a nonland card only (Stinging Vitriol)', () => {
    const game = table()
    const spell = game.copy('Stinging Vitriol', 'vitriol', 1)
    game.seats[0].handCards.push(spell)
    const cast: any = castSpell(game.seats, game.state, 1, 'vitriol', getCardSpellDefinition(spell), { targetSeatId: 2 },
      getBattlefieldTriggeredAbilities)
    expect(cast.ok, cast.error).toBe(true)
    const asked = game.resolve([['bolt']])
    expect(asked[0].options.map((option: any) => option.id).sort()).toEqual(['bears', 'bolt', 'giant'])
    expect(game.seats[1].lifeTotal).toBe(18)
    expect(game.state.publicHandRevealEvents).toEqual([expect.objectContaining({ seatId: 2 })])
    expect(game.graveyard()).toEqual(['bolt'])
  })
})
