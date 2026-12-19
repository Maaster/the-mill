import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility } from '../server/rules-stack.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// LB2: "Reveal any number of <color> cards in your hand", then a step that
// counts the cards revealed this way.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Scent of Jasmine', 'Scent of Cinder', 'Scent of Ivy', 'Jasmine Seer',
    'Savannah Lions', 'Serra Angel', 'Lightning Bolt', 'Shock', 'Grizzly Bears', 'Forest'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const hand = (...names: string[]) => names.forEach((name, index) => seats[0].handCards.push(copy(name, `hand-${index}`)))
  // Resolve the top of the stack, revealing the hand cards in `reveal` when asked; returns the revealed ids.
  const resolve = (reveal: string[], offered?: string[]) => {
    const resolved: any = resolveTopOfStack(seats, state)
    expect(resolved.ok, resolved.error).toBe(true)
    const decision = state.pendingKeywordChoice?.decision
    expect(decision).toMatchObject({ type: 'chooseObjects', min: 0 })
    if (offered) expect(decision.options.map((option: any) => option.id).sort()).toEqual([...offered].sort())
    const answered: any = resolvePendingKeywordChoice(seats, state, 1, { cardIds: reveal })
    expect(answered.ok, answered.error).toBe(true)
    expect(state.pendingKeywordChoice).toBeFalsy()
    return (answered.events ?? []).filter((event: any) => event.type === 'card-revealed').map((event: any) => event.cardId)
  }
  const cast = (name: string, request: Record<string, unknown> = {}) => {
    const spell = copy(name, 'spell')
    seats[0].handCards.push(spell)
    const response: any = castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), request, getBattlefieldTriggeredAbilities)
    expect(response.ok, response.error).toBe(true)
  }
  return { seats, state, copy, hand, resolve, cast }
}

describe('revealing any number of cards from your hand (LB2)', () => {
  it('offers only white cards and gains 2 life for each card revealed (Scent of Jasmine)', () => {
    const game = table()
    game.hand('Savannah Lions', 'Serra Angel', 'Lightning Bolt')
    game.cast('Scent of Jasmine')
    expect(game.resolve(['hand-0', 'hand-1'], ['hand-0', 'hand-1'])).toEqual(['hand-0', 'hand-1'])
    expect(game.seats[0].lifeTotal).toBe(24)
    // The revealed cards stay in the hand.
    expect(game.seats[0].handCards.map((card: any) => card.id)).toEqual(['hand-0', 'hand-1', 'hand-2'])
  })

  it('may reveal none (Scent of Jasmine)', () => {
    const game = table()
    game.hand('Savannah Lions')
    game.cast('Scent of Jasmine')
    expect(game.resolve([])).toEqual([])
    expect(game.seats[0].lifeTotal).toBe(20)
  })

  it('deals X damage to any target, X the red cards revealed (Scent of Cinder)', () => {
    const game = table()
    game.hand('Lightning Bolt', 'Shock', 'Savannah Lions')
    game.cast('Scent of Cinder', { targetSeatId: 2 })
    game.resolve(['hand-0', 'hand-1'], ['hand-0', 'hand-1'])
    expect(game.seats[1].lifeTotal).toBe(18)
  })

  it('gives the target creature +X/+X, X the green cards revealed (Scent of Ivy)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Grizzly Bears', 'bears'))
    game.hand('Forest', 'Grizzly Bears', 'Lightning Bolt')
    game.cast('Scent of Ivy', { targetCardId: 'bears' })
    // A Forest is colorless: only the Grizzly Bears card is green.
    game.resolve(['hand-1'], ['hand-1'])
    const bears = game.seats[0].battlefieldCards.find((card: any) => card.id === 'bears')
    expect(deriveCardCharacteristics(bears, game.state.continuousEffects, game.seats, game.state)).toMatchObject({ power: 3, toughness: 3 })
  })

  it('works as an activated ability: {2}{W}, {T} (Jasmine Seer)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Jasmine Seer', 'seer'))
    game.hand('Serra Angel')
    const activated: any = activateLandAbility(game.seats, game.state, 1, 'seer', 0)
    expect(activated.ok, activated.error).toBe(true)
    expect(game.resolve(['hand-0'])).toEqual(['hand-0'])
    expect(game.seats[0].lifeTotal).toBe(22)
    expect(game.seats[0].battlefieldCards[0].rotation).toBe(90)
  })
})
