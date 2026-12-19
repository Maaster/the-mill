import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// ZP1: "The owner of target permanent shuffles it into their library"
// (move to library and shuffle).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Deglamer', 'Unravel the Aether', 'Living Library', 'Grizzly Bears', 'Sol Ring',
    'Forest'])
})

// You (seat 1) and an opponent (seat 2), each with a Grizzly Bears and a Sol
// Ring and five Forests in the library.
function table() {
  const copy = (name: string, id: string, ownerSeatId: number) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [copy('Grizzly Bears', `bears-${id}`, id), copy('Sol Ring', `ring-${id}`, id)],
    graveyardCards: [], exileCards: [],
    mainDeck: [1, 2, 3, 4, 5].map((index) => copy('Forest', `deck-${id}-${index}`, id)),
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const events: any[] = []
  const resolve = () => {
    while (state.stack.length > 0 && !state.pendingKeywordChoice) {
      const resolved: any = resolveTopOfStack(seats, state)
      expect(resolved.ok, resolved.error).toBe(true)
      events.push(...(resolved.events ?? []))
    }
  }
  const ids = (seat: any, zone = 'battlefieldCards') => seat[zone].map((card: any) => card.id)
  const cast = (name: string, targetCardId: string) => {
    const spell = copy(name, `spell-${name}`, 1)
    seats[0].handCards.push(spell)
    return castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), { targetCardId },
      getBattlefieldTriggeredAbilities) as any
  }
  return { seats, state, copy, resolve, ids, cast, events }
}

describe('a permanent shuffled into its owner\'s library', () => {
  it("puts an opponent's artifact into that player's library and shuffles it (Deglamer)", () => {
    const game = table()
    expect(game.cast('Deglamer', 'bears-2').ok).toBe(false)
    const response = game.cast('Deglamer', 'ring-2')
    expect(response.ok, response.error).toBe(true)
    game.resolve()
    expect(game.ids(game.seats[1])).toEqual(['bears-2'])
    expect(game.ids(game.seats[1], 'mainDeck')).toContain('ring-2')
    expect(game.seats[1].mainDeck).toHaveLength(6)
    expect(game.ids(game.seats[0], 'mainDeck')).not.toContain('ring-2')
    // The owner shuffles their library; yours isn't shuffled.
    expect(game.events.filter((event) => event.type === 'library-shuffled').map((event) => event.seatId)).toEqual([2])
    expect(game.ids(game.seats[0], 'graveyardCards')).toEqual(['spell-Deglamer'])
  })

  it('goes to its owner\'s library, not its controller\'s (Unravel the Aether)', () => {
    const game = table()
    // The opponent controls your Sol Ring.
    const ring = game.seats[0].battlefieldCards.pop()
    game.seats[1].battlefieldCards.push(ring)
    const response = game.cast('Unravel the Aether', 'ring-1')
    expect(response.ok, response.error).toBe(true)
    game.resolve()
    expect(game.ids(game.seats[0], 'mainDeck')).toContain('ring-1')
    expect(game.ids(game.seats[1], 'mainDeck')).not.toContain('ring-1')
    expect(game.ids(game.seats[1])).toEqual(['bears-2', 'ring-2'])
  })

  it('a token shuffled this way ceases to exist (Unravel the Aether)', () => {
    const game = table()
    const token = { ...game.copy('Sol Ring', 'token-ring', 2), isToken: true }
    game.seats[1].battlefieldCards.push(token)
    const response = game.cast('Unravel the Aether', 'token-ring')
    expect(response.ok, response.error).toBe(true)
    game.resolve()
    expect(game.ids(game.seats[1])).toEqual(['bears-2', 'ring-2'])
    expect(game.ids(game.seats[1], 'mainDeck')).not.toContain('token-ring')
    expect(game.seats[1].mainDeck).toHaveLength(5)
  })

  it("shuffles an opponent's creature into their library (Living Library)", () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Living Library', 'library', 1))
    // Only a creature or planeswalker an opponent controls.
    expect(activateLandAbility(game.seats, game.state, 1, 'library', 0, 'bears-1')).toMatchObject({ ok: false })
    expect(activateLandAbility(game.seats, game.state, 1, 'library', 0, 'ring-2')).toMatchObject({ ok: false })
    const activated: any = activateLandAbility(game.seats, game.state, 1, 'library', 0, 'bears-2')
    expect(activated.ok, activated.error).toBe(true)
    // Sacrificing it is part of the cost.
    expect(game.ids(game.seats[0], 'graveyardCards')).toEqual(['library'])
    game.resolve()
    expect(game.ids(game.seats[1])).toEqual(['ring-2'])
    expect(game.ids(game.seats[1], 'mainDeck')).toContain('bears-2')
    expect(game.seats[1].mainDeck).toHaveLength(6)
  })
})
