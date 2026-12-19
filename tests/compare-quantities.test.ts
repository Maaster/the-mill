import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getCardSpellDefinition, getBattlefieldTriggeredAbilities } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// B5A: comparison-based conditional amounts, checked by number on real cards.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Feed the Clan', "Jace's Triumph", 'Grizzly Bears', 'Craw Wurm', 'Jace, the Mind Sculptor', 'Island'])
})

function table() {
  const copy = (name: string, id: string) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId: 1,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: [1, 2, 3, 4, 5, 6, 7, 8].map((index) => copy('Island', `deck-${id}-${index}`)),
    manaCounters: { white: 0, blue: 5, black: 5, red: 5, green: 5, colorless: 5 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const put = (name: string) => seats[0].battlefieldCards.push(copy(name, `bf-${name}`))
  const cast = (name: string) => {
    const spell = copy(name, `spell-${name}`)
    seats[0].handCards.push(spell)
    const response = castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), {}, getBattlefieldTriggeredAbilities) as any
    expect(response.ok, response.error).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
  }
  return { seats, put, cast }
}

describe('comparison-based conditional quantities', () => {
  it('Feed the Clan gains 5 life, or 10 with a creature of power 4 or greater (Ferocious)', () => {
    const plain = table()
    plain.put('Grizzly Bears')
    plain.cast('Feed the Clan')
    expect(plain.seats[0].lifeTotal).toBe(25)
    const ferocious = table()
    ferocious.put('Craw Wurm')
    ferocious.cast('Feed the Clan')
    expect(ferocious.seats[0].lifeTotal).toBe(30)
  })

  it("Jace's Triumph draws two cards, or three with a Jace planeswalker", () => {
    const plain = table()
    plain.cast("Jace's Triumph")
    expect(plain.seats[0].handCards.length).toBe(2)
    const withJace = table()
    withJace.put('Jace, the Mind Sculptor')
    withJace.cast("Jace's Triumph")
    expect(withJace.seats[0].handCards.length).toBe(3)
  })
})
