import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// TC2: "Counter target spell if it's blue", "if it was kicked", and "Counter
// target blue spell. If it was a Jace planeswalker spell, scry 2": the
// targeted spell is read on the stack, or as it last existed there after the
// counter (608.2h).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Burnout', "Ertai's Trickery", "Jace's Defeat", 'Opt', 'Lightning Bolt',
    'Jace Beleren', 'Forest'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId: number) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: [1, 2, 3].map((index) => copy('Forest', `library-${id}-${index}`, id)),
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  // The opponent's spell on the stack.
  const opposing = (name: string, extra: object = {}) => {
    const card = { ...copy(name, `card-${name}`, 2), ...extra }
    state.stack.push({ id: 'opposing', kind: 'spell', controllerSeatId: 2, ownerSeatId: 2, sourceCardId: card.id,
      cardSnapshot: card, targets: [], instructions: [], ...extra })
  }
  const cast = (name: string) => {
    const spell = copy(name, `spell-${name}`, 1)
    seats[0].handCards.push(spell)
    const response: any = castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell),
      { stackObjectId: 'opposing' }, getBattlefieldTriggeredAbilities)
    expect(response.ok, response.error).toBe(true)
    const resolved: any = resolveTopOfStack(seats, state)
    expect(resolved.ok, resolved.error).toBe(true)
  }
  const countered = () => !state.stack.some((item: any) => item.id === 'opposing')
  return { seats, state, opposing, cast, countered }
}

describe('conditions on a targeted spell (TC2)', () => {
  it('counters a blue instant spell but not a red one (Burnout)', () => {
    const blue = table()
    blue.opposing('Opt')
    blue.cast('Burnout')
    expect(blue.countered()).toBe(true)
    expect(blue.seats[1].graveyardCards.map((card: any) => card.name)).toEqual(['Opt'])
    const red = table()
    red.opposing('Lightning Bolt')
    red.cast('Burnout')
    expect(red.countered()).toBe(false)
  })

  it('counters only a kicked spell (Ertai\'s Trickery)', () => {
    const kicked = table()
    kicked.opposing('Lightning Bolt', { paidOptionalCosts: ['kicker'] })
    kicked.cast("Ertai's Trickery")
    expect(kicked.countered()).toBe(true)
    // A kicker paid through a card's own cast options marks the card.
    const legacy = table()
    legacy.opposing('Lightning Bolt', { kickerPaid: true })
    legacy.cast("Ertai's Trickery")
    expect(legacy.countered()).toBe(true)
    const plain = table()
    plain.opposing('Lightning Bolt')
    plain.cast("Ertai's Trickery")
    expect(plain.countered()).toBe(false)
  })

  it('scries 2 after countering a Jace planeswalker spell, not another blue spell (Jace\'s Defeat)', () => {
    const jace = table()
    jace.opposing('Jace Beleren')
    jace.cast("Jace's Defeat")
    expect(jace.countered()).toBe(true)
    expect(jace.seats[0].pendingInspection).toBeTruthy()
    const other = table()
    other.opposing('Opt')
    other.cast("Jace's Defeat")
    expect(other.countered()).toBe(true)
    expect(other.seats[0].pendingInspection).toBeFalsy()
  })
})
