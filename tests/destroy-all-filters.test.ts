import { beforeAll, describe, expect, it } from 'vitest'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// "Destroy all <filter>" for any imported battlefield filter (DA1).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(["Akroma's Vengeance", 'Acid Rain', 'Planar Cleansing', 'Grizzly Bears', 'Forest',
    'Island', 'Pacifism', 'Sol Ring', 'Topple the Statue'])
})

function cast(name: string) {
  const copy = (cardName: string, id: string, ownerSeatId: number) =>
    ({ ...structuredClone(cards.get(cardName)), id, ownerSeatId, rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  seats[1].battlefieldCards.push(copy('Grizzly Bears', 'bear', 2), copy('Forest', 'forest', 2), copy('Island', 'island', 2),
    copy('Pacifism', 'pacifism', 2), copy('Sol Ring', 'ring', 2))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }
  const spell = copy(name, 'spell', 1)
  seats[0].handCards.push(spell)
  const result: any = castSpell(seats, state, 1, 'spell', getCardSpellDefinition(spell), {}, getBattlefieldTriggeredAbilities, {})
  expect(result.ok, result.error).toBe(true)
  while (state.stack.length) expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
  return seats[1].battlefieldCards.map((card: any) => card.id).sort()
}

describe('destroy all with a filter', () => {
  it('destroys artifacts, creatures and enchantments, not lands (Akroma\'s Vengeance)', () => {
    expect(cast("Akroma's Vengeance")).toEqual(['forest', 'island'])
  })

  it('destroys only Forests (Acid Rain)', () => {
    expect(cast('Acid Rain')).toEqual(['bear', 'island', 'pacifism', 'ring'])
  })

  it('destroys every nonland permanent (Planar Cleansing)', () => {
    expect(cast('Planar Cleansing')).toEqual(['forest', 'island'])
  })

  it('destroys a tapped target only if it is an artifact (Topple the Statue; DS1)', () => {
    for (const [name, destroyed] of [['Sol Ring', true], ['Grizzly Bears', false]] as const) {
      const copy = (cardName: string, id: string, ownerSeatId: number) =>
        ({ ...structuredClone(cards.get(cardName)), id, ownerSeatId, rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
      const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
        handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [copy('Forest', `deck-${id}`, id)],
        manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
      const target = copy(name, 'target', 2)
      seats[1].battlefieldCards.push(target)
      const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
        activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }
      const spell = copy('Topple the Statue', 'spell', 1)
      seats[0].handCards.push(spell)
      expect(castSpell(seats, state, 1, 'spell', getCardSpellDefinition(spell), { targetCardId: 'target' },
        getBattlefieldTriggeredAbilities, {}).ok).toBe(true)
      while (state.stack.length) expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
      expect(seats[1].battlefieldCards.includes(target), name).toBe(!destroyed)
      expect(target.rotation, name).toBe(destroyed ? target.rotation : 90)
    }
  })
})
