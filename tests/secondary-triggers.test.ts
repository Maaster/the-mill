import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// SC2: secondary triggers (the second trigger of "when this
// enters and whenever ..."), and targeted pump/restriction steps.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Up the Beanstalk', 'Craw Wurm', 'Grizzly Bears', 'Mugging', 'Island'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [copy('Island', `deck-${id}`, id)],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const cast = (name: string, targets: any = {}) => {
    const card = copy(name, `spell-${name}`)
    seats[0].handCards.push(card)
    const result: any = castSpell(seats, state, 1, card.id, getCardSpellDefinition(card), targets, getBattlefieldTriggeredAbilities, {})
    expect(result.ok, result.error).toBe(true)
  }
  return { seats, state, copy, cast }
}

describe('Secondary triggers and targeted pump steps', () => {
  it('draws when you cast a spell with mana value 5 or greater, not a smaller one (Up the Beanstalk)', () => {
    const { seats, state, copy, cast } = table()
    seats[0].battlefieldCards.push(copy('Up the Beanstalk', 'beanstalk'))
    cast('Grizzly Bears')
    expect(state.stack).toHaveLength(1)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    cast('Craw Wurm')
    expect(state.stack).toHaveLength(2)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].handCards.some((card: any) => card.id === 'deck-1')).toBe(true)
  })

  it('deals 2 damage and the creature can\'t block this turn (Mugging)', () => {
    const { seats, state, copy, cast } = table()
    seats[1].battlefieldCards.push(copy('Craw Wurm', 'wurm', 2))
    cast('Mugging', { targetCardId: 'wurm' })
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    const wurm = seats[1].battlefieldCards[0]
    expect(wurm.damageMarked).toBe(2)
    expect(deriveCardCharacteristics(wurm, state.continuousEffects, seats, state).keywords).toContain("Can't block")
  })
})
