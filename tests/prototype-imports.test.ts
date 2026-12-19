import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { loadCommanderCardMap, loadCommanderCardProfiles } from './support/game-fixtures'

// ED5: Prototype (702.160, 718.3), imported. Blitz Automaton: {7} colorless
// 6/4 artifact creature with haste; "Prototype {2}{R} — 3/2". Prototyped, it
// is red, 3/2, with mana value 3 (718.3b).
let automaton: any

beforeAll(async () => {
  const [profile] = await loadCommanderCardProfiles(['Blitz Automaton'])
  automaton = { ...(await loadCommanderCardMap(['Blitz Automaton'])).get('Blitz Automaton'), keywordCosts: profile.keywordCosts }
})

function castAutomaton(prototype: boolean, mana: Record<string, number>) {
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0, ...mana } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const card = { ...structuredClone(automaton), id: 'automaton', ownerSeatId: 1 }
  seats[0].handCards.push(card)
  const cast: any = castSpell(seats, state, 1, card.id, getCardSpellDefinition(card), {}, getBattlefieldTriggeredAbilities, { prototype })
  return { seats, state, cast }
}

describe('Prototype on imported creatures (ED5)', () => {
  it('casts Blitz Automaton prototyped as a red 3/2 with mana value 3', () => {
    const { seats, state, cast } = castAutomaton(true, { red: 1, colorless: 2 })
    expect(cast.ok, cast.error).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    const [permanent] = seats[0].battlefieldCards
    expect(deriveCardCharacteristics(permanent, state.continuousEffects, seats, state)).toMatchObject({ power: 3, toughness: 2 })
    expect(permanent).toMatchObject({ colors: ['R'], cmc: 3 })
    expect(permanent.keywords).toContain('Haste')
  })

  it('casts it normally as a colorless 6/4 for {7}', () => {
    const { seats, state, cast } = castAutomaton(false, { colorless: 7 })
    expect(cast.ok, cast.error).toBe(true)
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    const [permanent] = seats[0].battlefieldCards
    expect(deriveCardCharacteristics(permanent, state.continuousEffects, seats, state)).toMatchObject({ power: 6, toughness: 4 })
    expect(permanent.colors).toEqual([])
  })
})
