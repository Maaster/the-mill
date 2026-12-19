import { beforeAll, describe, expect, it } from 'vitest'
import { getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// YG1: "target ... card from your graveyard" takes only a card in your own
// graveyard (Misery Charm, Vivid
// Revival, Hana Kami).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Misery Charm', 'Vivid Revival', 'Fiend Hunter', 'Lightning Helix'])
})

function table(spellName: string, graveyardCard: string) {
  const copy = (name: string, id: string, ownerSeatId: number) =>
    ({ ...structuredClone(cards.get(name)), id, ownerSeatId, rotation: 0, damageMarked: 0, x: 0, y: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const spell = copy(spellName, 'spell', 1)
  seats[0].handCards.push(spell)
  seats[0].graveyardCards.push(copy(graveyardCard, 'mine', 1))
  seats[1].graveyardCards.push(copy(graveyardCard, 'theirs', 2))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 1, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }
  return { seats, state, spell }
}

describe('"from your graveyard" targets', () => {
  it("returns a Cleric card from your graveyard, never an opponent's (Misery Charm)", () => {
    const { seats, state, spell } = table('Misery Charm', 'Fiend Hunter')
    const cast = (targetCardId: string) => castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), {}, [],
      { modeIndexes: [1], modeTargets: { 1: { targetCardId } } })
    expect(cast('theirs').ok).toBe(false)
    const response = cast('mine')
    expect(response.ok, response.error).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].handCards.map((card: any) => card.id)).toEqual(['mine'])
    expect(seats[1].graveyardCards.map((card: any) => card.id)).toEqual(['theirs'])
  })

  it("returns multicolored cards from your graveyard only (Vivid Revival)", () => {
    const { seats, state, spell } = table('Vivid Revival', 'Lightning Helix')
    const cast = (targetCardIds: string[]) => castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell),
      { targetCardIds }, [], {})
    expect(cast(['theirs']).ok).toBe(false)
    const response = cast(['mine'])
    expect(response.ok, response.error).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].handCards.map((card: any) => card.id)).toEqual(['mine'])
    expect(seats[1].graveyardCards.map((card: any) => card.id)).toEqual(['theirs'])
  })
})
