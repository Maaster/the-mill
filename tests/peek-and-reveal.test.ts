import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility, queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// PR1: looking at and revealing the top card of a library, and the steps
// that read the revealed card: Kinship ("you
// may look at the top card of your library. If it shares a creature type with
// this creature, you may reveal it. If you do, ..."), Parley ("each player
// reveals the top card of their library. For each nonland card revealed this
// way, ..."), and "reveal the top card of your library. If it's a land card, ...".
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Wandering Graybeard', 'Rousing of Souls', 'Brutal Deceiver', 'Aven Windreader',
    'Hill Giant', 'Lightning Bolt', 'Mountain', 'Forest'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  // The library's top card is the last one.
  const library = (seatIndex: number, ...names: string[]) => {
    seats[seatIndex].mainDeck = names.map((name, index) => copy(name, `library-${seatIndex}-${index}`, seatIndex + 1)).reverse()
  }
  const fire = (events: any[]) => {
    const before = state.stack.length
    queueTriggeredAbilities(seats, state, events, getBattlefieldTriggeredAbilities(seats, events, state))
    return state.stack.length - before
  }
  const resolve = () => {
    const resolved: any = resolveTopOfStack(seats, state)
    expect(resolved.ok, resolved.error).toBe(true)
    return resolved
  }
  const answer = (choice: object) => {
    const answered: any = resolvePendingKeywordChoice(seats, state, 1, choice)
    expect(answered.ok, answered.error).toBe(true)
    return answered
  }
  return { seats, state, copy, library, fire, resolve, answer }
}

describe('looking at and revealing the top card of a library (PR1)', () => {
  it('Kinship: reveals a card that shares a creature type to gain 4 life (Wandering Graybeard)', () => {
    const play = (topCard: string, reveal: boolean) => {
      const game = table()
      game.state.step = 'upkeep'
      game.seats[0].battlefieldCards.push(game.copy('Wandering Graybeard', 'graybeard'))
      game.library(0, topCard, 'Forest')
      expect(game.fire([{ type: 'turn-upkeep-begins', seatId: 1 }, { type: 'upkeep-begins', cardId: 'graybeard', seatId: 1 }])).toBe(1)
      expect(game.resolve()).toMatchObject({ pendingKeywordChoice: true })
      // "You may look at the top card of your library."
      expect(game.state.pendingKeywordChoice.decision.type).toBe('yesNo')
      game.answer({ value: 'yes' })
      const decision = game.state.pendingKeywordChoice?.decision
      if (decision) {
        // Only a card that shares a creature type with it can be revealed.
        expect(decision).toMatchObject({ type: 'chooseObjects', min: 0, max: 1 })
        expect(decision.options.map((option: any) => option.id)).toEqual(['library-0-0'])
        game.answer({ cardIds: reveal ? ['library-0-0'] : [] })
      }
      expect(game.state.pendingKeywordChoice).toBeFalsy()
      // The card stays on top of the library.
      expect(game.seats[0].mainDeck.at(-1).id).toBe('library-0-0')
      return game.seats[0].lifeTotal
    }
    // Hill Giant shares the Giant type with Wandering Graybeard (Giant Wizard).
    expect(play('Hill Giant', true)).toBe(24)
    expect(play('Hill Giant', false)).toBe(20)
    // A Mountain can't be revealed: there is nothing to choose.
    expect(play('Mountain', true)).toBe(20)
  })

  it('Parley: each player reveals; one Spirit per nonland card, then each player draws (Rousing of Souls)', () => {
    const play = (mine: string, theirs: string) => {
      const game = table()
      game.library(0, mine, 'Forest')
      game.library(1, theirs, 'Forest')
      const spell = game.copy('Rousing of Souls', 'rousing')
      game.seats[0].handCards.push(spell)
      const cast: any = castSpell(game.seats, game.state, 1, spell.id, getCardSpellDefinition(spell), {},
        getBattlefieldTriggeredAbilities)
      expect(cast.ok, cast.error).toBe(true)
      const resolved = game.resolve()
      expect(game.state.pendingKeywordChoice).toBeFalsy()
      const revealed = (resolved.events ?? []).filter((event: any) => event.type === 'card-revealed').map((event: any) => event.cardId)
      return {
        revealed,
        spirits: game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Spirit').length,
        hands: game.seats.map((seat: any) => seat.handCards.map((card: any) => card.name)),
      }
    }
    expect(play('Lightning Bolt', 'Hill Giant')).toEqual({ revealed: ['library-0-0', 'library-1-0'], spirits: 2,
      hands: [['Lightning Bolt'], ['Hill Giant']] })
    expect(play('Mountain', 'Hill Giant')).toMatchObject({ spirits: 1, hands: [['Mountain'], ['Hill Giant']] })
  })

  it('reveals the top card and gets +1/+0 and first strike only if it\'s a land card, once each turn (Brutal Deceiver)', () => {
    const play = (topCard: string) => {
      const game = table()
      const deceiver = game.copy('Brutal Deceiver', 'deceiver')
      game.seats[0].battlefieldCards.push(deceiver)
      game.library(0, topCard)
      const activated: any = activateLandAbility(game.seats, game.state, 1, 'deceiver', 1)
      expect(activated.ok, activated.error).toBe(true)
      game.resolve()
      const again: any = activateLandAbility(game.seats, game.state, 1, 'deceiver', 1)
      const derived: any = deriveCardCharacteristics(deceiver, game.state.continuousEffects, game.seats, game.state)
      return { again: again.ok, power: derived.power, toughness: derived.toughness,
        firstStrike: derived.keywords.some((keyword: string) => /^first strike$/i.test(keyword)) }
    }
    // Brutal Deceiver is a 2/2; "Activate only once each turn".
    expect(play('Mountain')).toEqual({ again: false, power: 3, toughness: 2, firstStrike: true })
    expect(play('Lightning Bolt')).toEqual({ again: false, power: 2, toughness: 2, firstStrike: false })
  })

  it('target player reveals the top card of their library (Aven Windreader)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Aven Windreader', 'windreader'))
    game.library(1, 'Hill Giant')
    const activated: any = activateLandAbility(game.seats, game.state, 1, 'windreader', 0, undefined, undefined, 2)
    expect(activated.ok, activated.error).toBe(true)
    const resolved = game.resolve()
    expect((resolved.events ?? []).filter((event: any) => event.type === 'card-revealed'))
      .toEqual([expect.objectContaining({ seatId: 2, cardId: 'library-1-0', name: 'Hill Giant' })])
  })
})
