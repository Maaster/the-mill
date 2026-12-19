import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// PT1: "switch target creature's power and toughness until end of turn".
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Transmutation', 'Twisted Image', 'Craw Wurm', 'Wall of Wood', 'Island'])
})

// Seat 1 casts `spell` on its own `creature`.
function switchCreature(spell: string, creature: string) {
  const copy = (name: string, id: string) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId: 1,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [copy('Island', `deck-${id}`)],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  seats[0].battlefieldCards.push(copy(creature, 'creature'))
  const card = copy(spell, 'spell')
  seats[0].handCards.push(card)
  const cast: any = castSpell(seats, state, 1, card.id, getCardSpellDefinition(card), { targetCardId: 'creature' },
    getBattlefieldTriggeredAbilities, {})
  expect(cast.ok, cast.error).toBe(true)
  while (state.stack.length) expect(resolveTopOfStack(seats, state).ok).toBe(true)
  const onBattlefield = seats[0].battlefieldCards.find((entry: any) => entry.id === 'creature')
  const characteristics = onBattlefield ? deriveCardCharacteristics(onBattlefield, state.continuousEffects, seats, state) : null
  return { seats, characteristics, died: seats[0].graveyardCards.some((entry: any) => entry.id === 'creature') }
}

describe('switching power and toughness', () => {
  it('switches a 6/4 to 4/6 until end of turn (Transmutation)', () => {
    const { characteristics } = switchCreature('Transmutation', 'Craw Wurm')
    expect(characteristics).toMatchObject({ power: 4, toughness: 6 })
  })

  it('a 0/3 becomes 3/0 and dies, and the spell draws a card (Twisted Image)', () => {
    const { seats, died } = switchCreature('Twisted Image', 'Wall of Wood')
    expect(died).toBe(true)
    expect(seats[0].handCards.some((entry: any) => entry.id === 'deck-1')).toBe(true)
  })
})
