import { beforeAll, describe, expect, it } from 'vitest'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { isProtectedFromCard } from '../server/rules-characteristics.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// Imported "protection from black and from red" (PR1): each color is its own
// protection keyword.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Akroma, Angel of Wrath', 'Shock', 'Murder', 'Giant Growth'])
})

describe('protection from two colors', () => {
  it('reads each quality of "protection from black and from red"', () => {
    const protectedFrom = (colors: string[]) => isProtectedFromCard({ keywords: ['Protection from black and from red'] },
      { id: 'source', colors, type_line: 'Instant' }, { colors, typeLine: 'Instant' })
    expect(protectedFrom(['R'])).toBe(true)
    expect(protectedFrom(['B'])).toBe(true)
    expect(protectedFrom(['G'])).toBe(false)
  })

  it("can't be targeted by red or black spells, but can by green ones (Akroma, Angel of Wrath)", () => {
    const copy = (name: string, id: string, ownerSeatId: number) =>
      ({ ...structuredClone(cards.get(name)), id, ownerSeatId, rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
    const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
      handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
      manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
    seats[1].battlefieldCards.push(copy('Akroma, Angel of Wrath', 'akroma', 2))
    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
      activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }
    const cast = (name: string) => {
      const card = copy(name, `spell-${name}`, 1)
      seats[0].handCards.push(card)
      return castSpell(seats, state, 1, card.id, getCardSpellDefinition(card), { targetCardId: 'akroma' },
        getBattlefieldTriggeredAbilities, {}) as any
    }
    expect(cast('Shock').ok).toBe(false)
    expect(cast('Murder').ok).toBe(false)
    const growth = cast('Giant Growth')
    expect(growth.ok, growth.error).toBe(true)
  })
})
