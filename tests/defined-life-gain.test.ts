import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// GL1: self life-gain effects ("you gain N life").
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Gnaw to the Bone', 'Faithful Mending', 'Grizzly Bears', 'Island'])
})

function cast(name: string, graveyard: string[] = []) {
  const copy = (cardName: string, id: string) => ({ ...structuredClone(cards.get(cardName)), id, ownerSeatId: 1,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: [copy('Island', `deck-${id}`)], manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  seats[0].graveyardCards.push(...graveyard.map((cardName, index) => copy(cardName, `grave-${index}`)))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const spell = copy(name, 'spell')
  seats[0].handCards.push(spell)
  const response: any = castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), {}, getBattlefieldTriggeredAbilities)
  expect(response.ok, response.error).toBe(true)
  expect(resolveTopOfStack(seats, state).ok).toBe(true)
  return seats
}

describe('"you gain N life"', () => {
  it('gains 2 life for each creature card in your graveyard (Gnaw to the Bone)', () => {
    const seats = cast('Gnaw to the Bone', ['Grizzly Bears', 'Grizzly Bears', 'Island'])
    expect(seats[0].lifeTotal).toBe(24)
    expect(seats[1].lifeTotal).toBe(20)
  })

  it('gains 2 life, then draws two and discards two (Faithful Mending)', () => {
    const seats = cast('Faithful Mending')
    expect(seats[0].lifeTotal).toBe(22)
  })
})
