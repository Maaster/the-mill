import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition, getCardSpellSummary } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// GT3: "up to three target creature cards with total mana value 3 or less"
// (Patch Up, Scout for Survivors, March from the Tomb): the chosen targets'
// mana values add up to no more than the limit (601.2c).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Patch Up', 'Scout for Survivors', 'March from the Tomb', 'Grizzly Bears',
    'Llanowar Elves', 'Hill Giant', 'Ondu Cleric', 'Kazandu Blademaster'])
})

function board() {
  const copy = (cardName: string, id: string, ownerSeatId: number) => ({ ...structuredClone(cards.get(cardName)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  // Mana values 2, 1 and 4; the two Allies 2 each.
  seats[0].graveyardCards.push(copy('Grizzly Bears', 'bears', 1), copy('Llanowar Elves', 'elves', 1), copy('Hill Giant', 'giant', 1),
    copy('Ondu Cleric', 'cleric', 1), copy('Kazandu Blademaster', 'blademaster', 1))
  const cast = (spell: string, targetCardIds: string[]) => {
    const card = copy(spell, `${spell}-card`, 1)
    seats[0].handCards.push(card)
    return castSpell(seats, state, 1, card.id, getCardSpellDefinition(card), { targetCardIds }, getBattlefieldTriggeredAbilities, {}) as any
  }
  const resolve = () => { while (state.stack.length) expect(resolveTopOfStack(seats, state).ok).toBe(true) }
  const onBattlefield = (id: string) => seats[0].battlefieldCards.find((entry: any) => entry.id === id)
  return { seats, state, copy, cast, resolve, onBattlefield }
}

describe('targets with a total mana value limit (GT3)', () => {
  it('returns creature cards whose mana values add up to 3 or less (Patch Up)', () => {
    const game = board()
    // 2 + 4: over the limit.
    expect(game.cast('Patch Up', ['bears', 'giant']).ok).toBe(false)
    const cast = game.cast('Patch Up', ['bears', 'elves'])
    expect(cast.ok, cast.error).toBe(true)
    game.resolve()
    expect(game.onBattlefield('bears')).toBeDefined()
    expect(game.onBattlefield('elves')).toBeDefined()
    expect(game.onBattlefield('giant')).toBeUndefined()
  })

  it('puts a +1/+1 counter on each returned creature (Scout for Survivors)', () => {
    const game = board()
    const cast = game.cast('Scout for Survivors', ['bears', 'elves'])
    expect(cast.ok, cast.error).toBe(true)
    game.resolve()
    expect(game.onBattlefield('bears').plusOneCounters).toBe(1)
    expect(game.onBattlefield('elves').plusOneCounters).toBe(1)
  })

  it('returns any number of Ally creature cards with total mana value 8 or less (March from the Tomb)', () => {
    const game = board()
    expect(game.cast('March from the Tomb', ['cleric', 'bears']).ok).toBe(false)
    const cast = game.cast('March from the Tomb', ['cleric', 'blademaster'])
    expect(cast.ok, cast.error).toBe(true)
    game.resolve()
    expect(game.onBattlefield('cleric')).toBeDefined()
    expect(game.onBattlefield('blademaster')).toBeDefined()
  })

  it('tells the client the limit', () => {
    const game = board()
    const summary = getCardSpellSummary(game.copy('Patch Up', 'patch', 1), game.seats, game.state, 1)
    expect(summary).toMatchObject({ targetKind: 'graveyardCard', targetCount: { min: 0, max: 3 }, targetMaxTotalManaValue: 3 })
  })
})
