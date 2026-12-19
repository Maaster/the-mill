import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { activateLandAbility } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// SN1: {S} in a cost, paid with one mana from a snow source (107.4h).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Boreal Centaur', 'Icehide Golem'])
})

// Seat 1 has one green mana, from a snow source when `snow`.
function table(snow: boolean) {
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: id === 1 ? 1 : 0, colorless: 0 },
    snowManaCounters: { white: 0, blue: 0, black: 0, red: 0, green: id === 1 && snow ? 1 : 0, colorless: 0 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const copy = (name: string, id: string) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId: 1,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  return { seats, state, copy }
}

describe('snow mana costs', () => {
  it('pays an activated ability\'s {S} only with snow mana (Boreal Centaur)', () => {
    for (const snow of [true, false]) {
      const { seats, state, copy } = table(snow)
      seats[0].battlefieldCards.push(copy('Boreal Centaur', 'centaur'))
      const activated: any = activateLandAbility(seats, state, 1, 'centaur', 0)
      expect(activated.ok, activated.error).toBe(snow)
      if (snow) expect(seats[0].manaCounters.green).toBe(0)
    }
  })

  it('casts a spell whose mana cost is {S} only with snow mana (Icehide Golem)', () => {
    for (const snow of [true, false]) {
      const { seats, state, copy } = table(snow)
      const golem = copy('Icehide Golem', 'golem')
      seats[0].handCards.push(golem)
      const cast: any = castSpell(seats, state, 1, golem.id, getCardSpellDefinition(golem), {}, getBattlefieldTriggeredAbilities, {})
      expect(cast.ok, cast.error).toBe(snow)
    }
  })
})
