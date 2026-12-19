import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities } from '../server/card-rules.mjs'
import { createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility, queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// PR2: after looking at or revealing the top card of your library, the steps
// that move it: "If it's a land card, you may reveal it and put it into your
// hand" (Dryad Greenseeker), "If you don't put the card into your hand, put it
// on the bottom of your library" (Vivien's Grizzly), "If it's a land card, you
// may put it onto the battlefield" (Into the Wilds).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Dryad Greenseeker', "Vivien's Grizzly", 'Into the Wilds', 'Hill Giant',
    'Lightning Bolt', 'Mountain', 'Forest'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  // The first name is the top card.
  const library = (...names: string[]) => {
    seats[0].mainDeck = names.map((name, index) => copy(name, `library-${index}`)).reverse()
  }
  const resolve = () => {
    const resolved: any = resolveTopOfStack(seats, state)
    expect(resolved.ok, resolved.error).toBe(true)
  }
  const answer = (choice: object) => {
    const answered: any = resolvePendingKeywordChoice(seats, state, 1, choice)
    expect(answered.ok, answered.error).toBe(true)
  }
  const zones = () => ({ hand: seats[0].handCards.map((card: any) => card.id),
    library: seats[0].mainDeck.map((card: any) => card.id).reverse(),
    battlefield: seats[0].battlefieldCards.map((card: any) => card.id) })
  return { seats, state, copy, library, resolve, answer, zones }
}

describe('moving the looked-at card out of your library (PR2)', () => {
  it('puts a revealed land card into your hand, and leaves anything else on top (Dryad Greenseeker)', () => {
    const play = (topCard: string, reveal: boolean) => {
      const game = table()
      game.seats[0].battlefieldCards.push(game.copy('Dryad Greenseeker', 'dryad'))
      game.library(topCard, 'Forest')
      const activated: any = activateLandAbility(game.seats, game.state, 1, 'dryad', 0)
      expect(activated.ok, activated.error).toBe(true)
      game.resolve()
      const decision = game.state.pendingKeywordChoice?.decision
      if (decision) {
        expect(decision).toMatchObject({ type: 'chooseObjects', min: 0, max: 1 })
        game.answer({ cardIds: reveal ? ['library-0'] : [] })
      }
      expect(game.state.pendingKeywordChoice).toBeFalsy()
      return game.zones()
    }
    expect(play('Mountain', true)).toMatchObject({ hand: ['library-0'], library: ['library-1'] })
    expect(play('Mountain', false)).toMatchObject({ hand: [], library: ['library-0', 'library-1'] })
    expect(play('Lightning Bolt', true)).toMatchObject({ hand: [], library: ['library-0', 'library-1'] })
  })

  it('puts a creature card into your hand or else the card on the bottom (Vivien\'s Grizzly)', () => {
    const play = (topCard: string) => {
      const game = table()
      game.seats[0].battlefieldCards.push(game.copy("Vivien's Grizzly", 'grizzly'))
      game.library(topCard, 'Forest', 'Mountain')
      const activated: any = activateLandAbility(game.seats, game.state, 1, 'grizzly', 0)
      expect(activated.ok, activated.error).toBe(true)
      game.resolve()
      if (game.state.pendingKeywordChoice) game.answer({ cardIds: ['library-0'] })
      expect(game.state.pendingKeywordChoice).toBeFalsy()
      return game.zones()
    }
    expect(play('Hill Giant')).toMatchObject({ hand: ['library-0'], library: ['library-1', 'library-2'] })
    expect(play('Lightning Bolt')).toMatchObject({ hand: [], library: ['library-1', 'library-2', 'library-0'] })
  })

  it('may put a land card from the top of your library onto the battlefield (Into the Wilds)', () => {
    const play = (topCard: string, accept: boolean) => {
      const game = table()
      game.state.step = 'upkeep'
      game.seats[0].battlefieldCards.push(game.copy('Into the Wilds', 'wilds'))
      game.library(topCard, 'Forest')
      const events = [{ type: 'turn-upkeep-begins', seatId: 1 }, { type: 'upkeep-begins', cardId: 'wilds', seatId: 1 }]
      queueTriggeredAbilities(game.seats, game.state, events, getBattlefieldTriggeredAbilities(game.seats, events, game.state))
      expect(game.state.stack).toHaveLength(1)
      game.resolve()
      if (game.state.pendingKeywordChoice) {
        expect(game.state.pendingKeywordChoice.decision.type).toBe('yesNo')
        game.answer({ value: accept ? 'yes' : 'no' })
      }
      expect(game.state.pendingKeywordChoice).toBeFalsy()
      return game.zones()
    }
    expect(play('Mountain', true)).toMatchObject({ battlefield: ['wilds', 'library-0'], library: ['library-1'] })
    expect(play('Mountain', false)).toMatchObject({ battlefield: ['wilds'], library: ['library-0', 'library-1'] })
    expect(play('Hill Giant', true)).toMatchObject({ battlefield: ['wilds'], library: ['library-0', 'library-1'] })
  })
})
