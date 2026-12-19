import { beforeAll, describe, expect, it } from 'vitest'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolvePendingKeywordChoice, resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// Noncombat damage reaches "is dealt damage" / "deals damage" triggers (D3):
// damage dealt by a spell or ability is reported as a 'damage-dealt' event,
// like combat damage.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Belltower Sphinx', 'Coalhauler Swine', 'Flameblade Angel', 'Shock', 'Forest'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId: number) =>
    ({ ...structuredClone(cards.get(name)), id, ownerSeatId, rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2, 3].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  for (const seat of seats) {
    for (let index = 0; index < 8; index += 1) seat.mainDeck.push(copy('Forest', `deck-${seat.id}-${index}`, seat.id))
  }
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }
  // Casting and resolving queue the triggers they cause from these definitions, as the server does.
  const definitions = () => getBattlefieldTriggeredAbilities(seats, [], state)
  const resolve = () => {
    while (state.stack.length && !state.pendingKeywordChoice) {
      const resolved: any = resolveTopOfStack(seats, state, definitions())
      expect(resolved.ok, resolved.error).toBe(true)
    }
  }
  const shock = (seatId: number, targets: Record<string, unknown>) => {
    const card = copy('Shock', `shock-${seatId}`, seatId)
    seats[seatId - 1].handCards.push(card)
    state.prioritySeatId = seatId
    const result: any = castSpell(seats, state, seatId, card.id, getCardSpellDefinition(card), targets, definitions(), {})
    expect(result.ok, result.error).toBe(true)
  }
  const lives = () => seats.map((seat: any) => seat.lifeTotal)
  return { seats, state, copy, resolve, shock, lives }
}

describe('noncombat damage triggers', () => {
  it("the damaging spell's controller mills that many cards (Belltower Sphinx)", () => {
    const game = table()
    game.seats[1].battlefieldCards.push(game.copy('Belltower Sphinx', 'sphinx', 2))
    game.shock(1, { targetCardId: 'sphinx' })
    game.resolve()
    expect(game.seats[0].mainDeck).toHaveLength(6)
    expect(game.seats[0].graveyardCards.filter((card: any) => card.id.startsWith('deck-'))).toHaveLength(2)
    expect(game.seats[1].mainDeck).toHaveLength(8)
  })

  it('a creature dealt damage by a spell deals that much damage to each player (Coalhauler Swine)', () => {
    const game = table()
    game.seats[1].battlefieldCards.push(game.copy('Coalhauler Swine', 'swine', 2))
    game.shock(1, { targetCardId: 'swine' })
    game.resolve()
    expect(game.lives()).toEqual([18, 18, 18])
  })

  it("you may have it deal 1 damage to the controller of an opponent's spell that damaged you (Flameblade Angel)", () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Flameblade Angel', 'angel', 1))
    game.shock(3, { targetSeatId: 1 })
    game.resolve()
    expect(game.state.pendingKeywordChoice?.chooserSeatId).toBe(1)
    expect(resolvePendingKeywordChoice(game.seats, game.state, 1, { value: 'yes' }).ok).toBe(true)
    game.resolve()
    expect(game.lives()).toEqual([18, 20, 19])
  })
})
