import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// DV1: instants and sorceries with Devoid ("This card has no color.").
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Reality Hemorrhage', 'Flashfreeze', 'Lightning Bolt'])
})

const copy = (name: string, id: string, ownerSeatId: number) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
  rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })

function table() {
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  return { seats, state }
}

describe('instants and sorceries with Devoid', () => {
  it('resolves its effect (Reality Hemorrhage deals 2 damage)', () => {
    const { seats, state } = table()
    const card = copy('Reality Hemorrhage', 'spell', 1)
    seats[0].handCards.push(card)
    const cast: any = castSpell(seats, state, 1, card.id, getCardSpellDefinition(card), { targetSeatId: 2 }, getBattlefieldTriggeredAbilities, {})
    expect(cast.ok, cast.error).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(seats[1].lifeTotal).toBe(18)
  })

  it('is colorless on the stack: "counter target red or green spell" can\'t target it, but can a red spell', () => {
    const counterWith = (spell: string) => {
      const { seats, state } = table()
      const theirs = copy(spell, 'their-spell', 2)
      state.stack.push({ id: 'their-spell', kind: 'spell', controllerSeatId: 2, sourceCardId: theirs.id, cardSnapshot: theirs,
        targets: [], instructions: [] })
      const freeze = copy('Flashfreeze', 'freeze', 1)
      seats[0].handCards.push(freeze)
      return castSpell(seats, state, 1, freeze.id, getCardSpellDefinition(freeze), { stackObjectId: 'their-spell' },
        getBattlefieldTriggeredAbilities, {}).ok
    }
    expect(counterWith('Reality Hemorrhage')).toBe(false)
    expect(counterWith('Lightning Bolt')).toBe(true)
  })
})
