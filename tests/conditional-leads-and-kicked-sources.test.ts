import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// TG9: a lead that happens only if the first target matches ("Put a +1/+1
// counter on target creature you control if it's legendary. Then it fights
// ..."), checked as the spell resolves while the fight happens either way;
// "if it's legendary, it also gains ..."; and "if it was kicked" on a
// permanent's enter trigger (Desolation Angel).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Ancient Animus', 'Savage Swipe', 'Malamet Battle Glyph', "Gimli's Fury",
    'Desolation Angel', 'Isamaru, Hound of Konda', 'Grizzly Bears', 'Hill Giant', 'Island'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId: number) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true, handCards: [],
    battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [1, 2].map((index) => copy('Island', `deck-${id}-${index}`, id)),
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const permanent = (name: string, id: string, seatId: number) => {
    const card = copy(name, id, seatId)
    seats[seatId - 1].battlefieldCards.push(card)
    return card
  }
  const cast = (name: string, targets: Record<string, unknown> = {}, choices: Record<string, unknown> = {}) => {
    const card = copy(name, `spell-${name}`, 1)
    seats[0].handCards.push(card)
    const response: any = castSpell(seats, state, 1, card.id, getCardSpellDefinition(card), targets, getBattlefieldTriggeredAbilities, choices)
    expect(response.ok, response.error).toBe(true)
  }
  const resolveAll = () => {
    while (state.stack.length) {
      const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
    }
  }
  const stats = (card: any) => {
    const characteristics: any = deriveCardCharacteristics(card, state.continuousEffects, seats, state)
    return [characteristics.power, characteristics.toughness]
  }
  const graveyard = (seatId: number) => seats[seatId - 1].graveyardCards.map((card: any) => card.id)
  return { seats, state, permanent, cast, resolveAll, stats, graveyard }
}

const counters = (card: any) => card.counters?.['+1/+1'] ?? card.plusOneCounters ?? 0

describe('a lead on the first target only if it matches, then a fight (TG9)', () => {
  it('puts the counter on a legendary creature before the fight (Ancient Animus)', () => {
    const game = table()
    const isamaru = game.permanent('Isamaru, Hound of Konda', 'isamaru', 1)
    game.permanent('Grizzly Bears', 'their-bears', 2)
    game.cast('Ancient Animus', { targetCardId: 'isamaru', secondTargetCardId: 'their-bears' })
    game.resolveAll()
    expect(counters(isamaru)).toBe(1)
    expect(game.graveyard(2)).toContain('their-bears')
    expect(game.graveyard(1)).not.toContain('isamaru')
  })

  it('still fights without the counter for a nonlegendary creature (Ancient Animus)', () => {
    const game = table()
    const bears = game.permanent('Grizzly Bears', 'bears', 1)
    game.permanent('Grizzly Bears', 'their-bears', 2)
    game.cast('Ancient Animus', { targetCardId: 'bears', secondTargetCardId: 'their-bears' })
    game.resolveAll()
    expect(counters(bears)).toBe(0)
    expect(game.graveyard(1)).toContain('bears')
    expect(game.graveyard(2)).toContain('their-bears')
  })

  it('pumps only a creature with power 2 (Savage Swipe)', () => {
    const pumped = table()
    pumped.permanent('Grizzly Bears', 'bears', 1)
    pumped.permanent('Hill Giant', 'giant', 2)
    pumped.cast('Savage Swipe', { targetCardId: 'bears', secondTargetCardId: 'giant' })
    pumped.resolveAll()
    expect(pumped.graveyard(2)).toContain('giant')
    expect(pumped.graveyard(1)).not.toContain('bears')

    const plain = table()
    const giant = plain.permanent('Hill Giant', 'giant', 1)
    plain.permanent('Grizzly Bears', 'their-bears', 2)
    plain.cast('Savage Swipe', { targetCardId: 'giant', secondTargetCardId: 'their-bears' })
    plain.resolveAll()
    expect(plain.stats(giant)).toEqual([3, 3])
    expect(plain.graveyard(2)).toContain('their-bears')
  })

  it('puts the counter only on a creature that entered this turn (Malamet Battle Glyph)', () => {
    for (const enteredNow of [true, false]) {
      const game = table()
      const bears = game.permanent('Grizzly Bears', 'bears', 1)
      if (enteredNow) bears.enteredTurnNumber = game.state.turnNumber
      game.permanent('Grizzly Bears', 'their-bears', 2)
      game.cast('Malamet Battle Glyph', { targetCardId: 'bears', secondTargetCardId: 'their-bears' })
      game.resolveAll()
      expect(counters(bears)).toBe(enteredNow ? 1 : 0)
      expect(game.graveyard(1).includes('bears')).toBe(!enteredNow)
    }
  })

  it("gives trample only to a legendary creature (Gimli's Fury)", () => {
    const game = table()
    const isamaru = game.permanent('Isamaru, Hound of Konda', 'isamaru', 1)
    const bears = game.permanent('Grizzly Bears', 'bears', 1)
    game.cast("Gimli's Fury", { targetCardId: 'isamaru' })
    game.cast("Gimli's Fury", { targetCardId: 'bears' })
    game.resolveAll()
    const keywords = (card: any) => (deriveCardCharacteristics(card, game.state.continuousEffects, game.seats, game.state) as any).keywords
    expect(keywords(isamaru)).toContain('Trample')
    expect(keywords(bears)).not.toContain('Trample')
    expect(game.stats(bears)).toEqual([5, 4])
  })
})

describe('"if it was kicked" on an enter trigger (TG9)', () => {
  it('destroys only your lands unkicked, and all lands kicked (Desolation Angel)', () => {
    for (const kicked of [false, true]) {
      const game = table()
      game.permanent('Island', 'my-island', 1)
      game.permanent('Island', 'their-island', 2)
      game.cast('Desolation Angel', {}, kicked ? { costs: { optional: ['kicker'] } } : {})
      game.resolveAll()
      expect(game.graveyard(1)).toContain('my-island')
      expect(game.graveyard(2).includes('their-island')).toBe(kicked)
    }
  })
})
