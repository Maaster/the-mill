import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { getCounterAmount } from '../server/rules-state/rules-counters.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// Reanimation forms (ZC1): from any graveyard "under your control", and "with a
// finality counter on it".
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Hymn of Rebirth', 'Ashen Powder', 'Rite of the Moth', 'Grizzly Bears'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId: number) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  seats[0].graveyardCards.push(copy('Grizzly Bears', 'my-bear', 1))
  seats[1].graveyardCards.push(copy('Grizzly Bears', 'their-bear', 2))
  const cast = (name: string, targetCardId: string) => {
    const spell = copy(name, `spell-${name}`, 1)
    seats[0].handCards.push(spell)
    return castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), { targetCardId })
  }
  return { seats, state, cast }
}

describe('graveyard reanimation forms', () => {
  it('puts a creature card from an opponent\'s graveyard onto the battlefield under your control (Hymn of Rebirth)', () => {
    const game = table()
    expect(game.cast('Hymn of Rebirth', 'their-bear').ok).toBe(true)
    expect(resolveTopOfStack(game.seats, game.state).ok).toBe(true)
    expect(game.seats[0].battlefieldCards.map((card: any) => card.id)).toEqual(['their-bear'])
    expect(game.seats[0].battlefieldCards[0].ownerSeatId).toBe(2)
    expect(game.seats[1].graveyardCards).toHaveLength(0)
  })

  it('targets only an opponent\'s graveyard when it says so (Ashen Powder)', () => {
    expect(table().cast('Ashen Powder', 'my-bear').ok).toBe(false)
    expect(table().cast('Ashen Powder', 'their-bear').ok).toBe(true)
  })

  it('returns your creature card with a finality counter (Rite of the Moth)', () => {
    const game = table()
    expect(game.cast('Rite of the Moth', 'their-bear').ok).toBe(false)
    expect(game.cast('Rite of the Moth', 'my-bear').ok).toBe(true)
    expect(resolveTopOfStack(game.seats, game.state).ok).toBe(true)
    const bear = game.seats[0].battlefieldCards.find((card: any) => card.id === 'my-bear')
    expect(getCounterAmount(bear, 'finality')).toBe(1)
  })
})
