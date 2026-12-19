import { beforeAll, describe, expect, it } from 'vitest'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// "Deals N damage to each <filter>" for any imported creature or planeswalker filter (DM1).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Evaporate', 'Calamity of Cinders', 'Savannah Lions', 'Llanowar Elves', 'Grizzly Bears'])
})

function cast(name: string, prepare: (seats: any[], copy: (cardName: string, id: string) => any) => void) {
  const copy = (cardName: string, id: string) =>
    ({ ...structuredClone(cards.get(cardName)), id, ownerSeatId: 2, rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  prepare(seats, copy)
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }
  const spell = { ...copy(name, 'spell'), ownerSeatId: 1 }
  seats[0].handCards.push(spell)
  const result: any = castSpell(seats, state, 1, 'spell', getCardSpellDefinition(spell), {}, getBattlefieldTriggeredAbilities, {})
  expect(result.ok, result.error).toBe(true)
  while (state.stack.length) expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
  return seats[1].battlefieldCards.map((card: any) => card.id)
}

describe('damage to each creature matching a filter', () => {
  it('damages white and blue creatures only (Evaporate)', () => {
    expect(cast('Evaporate', (seats, copy) => seats[1].battlefieldCards.push(copy('Savannah Lions', 'lions'),
      copy('Llanowar Elves', 'elves')))).toEqual(['elves'])
  })

  it('damages untapped creatures only (Calamity of Cinders)', () => {
    expect(cast('Calamity of Cinders', (seats, copy) => {
      const tapped = copy('Grizzly Bears', 'tapped')
      tapped.rotation = 90
      seats[1].battlefieldCards.push(tapped, copy('Grizzly Bears', 'untapped'))
    })).toEqual(['tapped'])
  })
})
