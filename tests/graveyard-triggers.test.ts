import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// GY4: triggered abilities that work only while their card is in a graveyard
// ("At the beginning of your upkeep, you may return this card from your
// graveyard to your hand"; 113.6k).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Squee, Goblin Nabob', 'Pyre Zombie', 'Aurora Eidolon', 'Akoum Firebird',
    'Lightning Helix', 'Lightning Bolt', 'Mountain'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'upkeep',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  // Queues what the events trigger; the number of abilities put on the stack.
  const fire = (events: any[]) => {
    const before = state.stack.length
    queueTriggeredAbilities(seats, state, events, getBattlefieldTriggeredAbilities(seats, events, state))
    return state.stack.length - before
  }
  const ids = (zone: any[]) => zone.map((card: any) => card.id).sort()
  return { seats, state, copy, fire, ids }
}

describe('triggered abilities that work from a graveyard', () => {
  it('returns Squee to your hand at the beginning of your upkeep, only from your graveyard (Squee, Goblin Nabob)', () => {
    const game = table()
    game.seats[0].graveyardCards.push(game.copy('Squee, Goblin Nabob', 'squee'))
    // The opponent's upkeep doesn't trigger it.
    expect(game.fire([{ type: 'turn-upkeep-begins', seatId: 2 }])).toBe(0)
    expect(game.fire([{ type: 'turn-upkeep-begins', seatId: 1 }])).toBe(1)
    expect(resolveTopOfStack(game.seats, game.state)).toMatchObject({ ok: true, pendingKeywordChoice: true })
    expect(resolvePendingKeywordChoice(game.seats, game.state, 1, { value: 'yes' }).ok).toBe(true)
    expect(game.ids(game.seats[0].handCards)).toEqual(['squee'])
    expect(game.seats[0].graveyardCards).toHaveLength(0)
    // On the battlefield, the ability does nothing.
    const other = table()
    other.seats[0].battlefieldCards.push(other.copy('Squee, Goblin Nabob', 'squee'))
    expect(other.fire([{ type: 'turn-upkeep-begins', seatId: 1 },
      { type: 'upkeep-begins', cardId: 'squee', seatId: 1 }])).toBe(0)
  })

  it('returns Pyre Zombie only if you pay {1}{B}{B} (Pyre Zombie)', () => {
    const answer = (paying: boolean) => {
      const game = table()
      game.seats[0].graveyardCards.push(game.copy('Pyre Zombie', 'zombie'))
      expect(game.fire([{ type: 'turn-upkeep-begins', seatId: 1 }])).toBe(1)
      expect(resolveTopOfStack(game.seats, game.state)).toMatchObject({ ok: true, pendingKeywordChoice: true })
      const { decision } = game.state.pendingKeywordChoice
      expect(decision.type).toBe('payCost')
      const result: any = resolvePendingKeywordChoice(game.seats, game.state, 1, { value: paying ? 'pay' : 'decline' })
      expect(result.ok, result.error).toBe(true)
      return { hand: game.ids(game.seats[0].handCards), black: game.seats[0].manaCounters.black }
    }
    expect(answer(true)).toEqual({ hand: ['zombie'], black: 7 })
    expect(answer(false)).toEqual({ hand: [], black: 9 })
  })

  it('returns Aurora Eidolon when you cast a multicolored spell, not a monocolored one (Aurora Eidolon)', () => {
    const cast = (name: string) => {
      const game = table()
      game.state.step = 'precombatMain'
      game.seats[0].graveyardCards.push(game.copy('Aurora Eidolon', 'eidolon'))
      const spell = game.copy(name, 'spell')
      game.seats[0].handCards.push(spell)
      const response: any = castSpell(game.seats, game.state, 1, spell.id, getCardSpellDefinition(spell), { targetSeatId: 2 },
        getBattlefieldTriggeredAbilities)
      expect(response.ok, response.error).toBe(true)
      return game
    }
    const mono = cast('Lightning Bolt')
    expect(mono.state.stack).toHaveLength(1)
    const multi = cast('Lightning Helix')
    expect(multi.state.stack).toHaveLength(2)
    expect(resolveTopOfStack(multi.seats, multi.state)).toMatchObject({ ok: true, pendingKeywordChoice: true })
    expect(resolvePendingKeywordChoice(multi.seats, multi.state, 1, { value: 'yes' }).ok).toBe(true)
    expect(multi.ids(multi.seats[0].handCards)).toEqual(['eidolon'])
  })

  it('returns Akoum Firebird to the battlefield when a land enters and you pay (Akoum Firebird)', () => {
    const game = table()
    game.state.step = 'precombatMain'
    game.seats[0].graveyardCards.push(game.copy('Akoum Firebird', 'firebird'))
    game.seats[0].battlefieldCards.push(game.copy('Mountain', 'mountain'))
    // An opponent's land doesn't trigger it.
    game.seats[1].battlefieldCards.push(game.copy('Mountain', 'their-mountain', 2))
    expect(game.fire([{ type: 'permanent-entered', cardId: 'their-mountain', seatId: 2 }])).toBe(0)
    expect(game.fire([{ type: 'permanent-entered', cardId: 'mountain', seatId: 1 }])).toBe(1)
    expect(resolveTopOfStack(game.seats, game.state)).toMatchObject({ ok: true, pendingKeywordChoice: true })
    expect(game.state.pendingKeywordChoice.decision.type).toBe('payCost')
    expect(resolvePendingKeywordChoice(game.seats, game.state, 1, { value: 'pay' }).ok).toBe(true)
    expect(game.ids(game.seats[0].battlefieldCards)).toEqual(['firebird', 'mountain'])
    expect(game.seats[0].manaCounters.red).toBe(7)
  })
})
