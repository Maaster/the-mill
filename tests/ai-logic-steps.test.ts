import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// AI2: effect steps for draw, tap-all, and related abilities.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Mystic Archaeologist', 'Bond of Discipline', 'Grizzly Bears', 'Island'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: [copy('Island', `deck-a-${id}`, id), copy('Island', `deck-b-${id}`, id)],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  return { seats, state, copy }
}

describe('steps with an AI hint', () => {
  it('draws two cards (Mystic Archaeologist)', () => {
    const { seats, state, copy } = table()
    seats[0].battlefieldCards.push(copy('Mystic Archaeologist', 'archaeologist'))
    const activated: any = activateLandAbility(seats, state, 1, 'archaeologist', 0)
    expect(activated.ok, activated.error).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[0].handCards).toHaveLength(2)
  })

  it('taps the opponents\' creatures and gives yours lifelink (Bond of Discipline)', () => {
    const { seats, state, copy } = table()
    seats[0].battlefieldCards.push(copy('Grizzly Bears', 'mine'))
    seats[1].battlefieldCards.push(copy('Grizzly Bears', 'theirs', 2))
    const bond = copy('Bond of Discipline', 'bond')
    seats[0].handCards.push(bond)
    const cast: any = castSpell(seats, state, 1, bond.id, getCardSpellDefinition(bond), {}, getBattlefieldTriggeredAbilities, {})
    expect(cast.ok, cast.error).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[1].battlefieldCards[0].rotation).toBe(90)
    expect(seats[0].battlefieldCards[0].rotation).toBe(0)
    expect(deriveCardCharacteristics(seats[0].battlefieldCards[0], state.continuousEffects, seats, state).keywords).toContain('Lifelink')
  })
})
