import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// BT2: bites whose first step puts a +1/+1 counter on the creature, and bites
// for twice the creature's power.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Felling Blow', 'Knockout Maneuver', 'Punishing Punch', 'Grizzly Bears', 'Hill Giant',
    'Craw Wurm'])
})

// Seat 1 controls `mine`, seat 2 controls `theirs`; seat 1 casts `spell` targeting both and it resolves.
function bite(spell: string, mine: string, theirs: string) {
  const copy = (cardName: string, id: string, ownerSeatId: number) => ({ ...structuredClone(cards.get(cardName)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  seats[0].battlefieldCards.push(copy(mine, 'mine', 1))
  seats[1].battlefieldCards.push(copy(theirs, 'theirs', 2))
  const card = copy(spell, 'spell', 1)
  seats[0].handCards.push(card)
  const cast: any = castSpell(seats, state, 1, card.id, getCardSpellDefinition(card),
    { targetCardId: 'mine', secondTargetCardId: 'theirs' }, getBattlefieldTriggeredAbilities, {})
  expect(cast.ok, cast.error).toBe(true)
  while (state.stack.length) expect(resolveTopOfStack(seats, state).ok).toBe(true)
  const find = (id: string) => seats.flatMap((seat) => [...seat.battlefieldCards, ...seat.graveyardCards]).find((entry) => entry.id === id)
  return { mine: find('mine'), theirs: find('theirs'), theirsDied: seats[1].graveyardCards.some((entry: any) => entry.id === 'theirs') }
}

describe('bite variants', () => {
  it('puts the counter first, then deals damage equal to the new power (Felling Blow, Knockout Maneuver)', () => {
    // Grizzly Bears becomes 3/3 and deals 3 to Hill Giant (3/3).
    for (const spell of ['Felling Blow', 'Knockout Maneuver']) {
      const result = bite(spell, 'Grizzly Bears', 'Hill Giant')
      expect(result.mine.plusOneCounters).toBe(1)
      expect(result.theirsDied).toBe(true)
    }
  })

  it('deals damage equal to twice the creature\'s power (Punishing Punch)', () => {
    // Grizzly Bears (power 2) deals 4, lethal to Craw Wurm (6/4); its power alone would not be.
    expect(bite('Punishing Punch', 'Grizzly Bears', 'Craw Wurm').theirsDied).toBe(true)
  })
})
