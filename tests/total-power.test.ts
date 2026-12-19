import { beforeAll, describe, expect, it } from 'vitest'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility, queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// "Creatures you control have total power 8 or greater" (QN6).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Atarka Beastbreaker', 'Owlbear Shepherd', 'Ghalta, Primal Hunger', 'Grizzly Bears', 'Hill Giant', 'Forest'])
})

function table(others: string[]) {
  const copy = (name: string, id: string) =>
    ({ ...structuredClone(cards.get(name)), id, ownerSeatId: 1, rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const breaker = copy('Atarka Beastbreaker', 'breaker')
  seats[0].battlefieldCards.push(breaker, ...others.map((name, index) => copy(name, `other-${index}`)))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }
  return { seats, state, breaker }
}

describe('total power', () => {
  it('can activate Formidable only at total power 8 or more (Atarka Beastbreaker)', () => {
    // Beastbreaker 2/2 and a Bears: total power 4.
    const low = table(['Grizzly Bears'])
    expect(activateLandAbility(low.seats, low.state, 1, 'breaker', 0).ok).toBe(false)
    // Beastbreaker, Hill Giant and Bears: 2 + 3 + 2 = 7, still short; a second Hill Giant makes 10.
    const short = table(['Hill Giant', 'Grizzly Bears'])
    expect(activateLandAbility(short.seats, short.state, 1, 'breaker', 0).ok).toBe(false)
    const enough = table(['Hill Giant', 'Hill Giant', 'Grizzly Bears'])
    const activated: any = activateLandAbility(enough.seats, enough.state, 1, 'breaker', 0)
    expect(activated.ok, activated.error).toBe(true)
    while (enough.state.stack.length) expect(resolveTopOfStack(enough.seats, enough.state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    const derived = deriveCardCharacteristics(enough.breaker, enough.state.continuousEffects ?? [], enough.seats, enough.state)
    expect([derived.power, derived.toughness]).toEqual([6, 6])
  })

  it('draws at the end step only with total power 8 or more (Owlbear Shepherd)', () => {
    for (const [others, drawn] of [[['Grizzly Bears'], 0], [['Hill Giant', 'Hill Giant', 'Hill Giant'], 1]] as const) {
      const copy = (name: string, id: string) =>
        ({ ...structuredClone(cards.get(name)), id, ownerSeatId: 1, rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
      const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
        handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [copy('Forest', `deck-${id}`)],
        manaCounters: {} }))
      // Owlbear Shepherd is 1/4: with three Hill Giants the total is 10.
      seats[0].battlefieldCards.push(copy('Owlbear Shepherd', 'owlbear'), ...others.map((name, index) => copy(name, `other-${index}`)))
      const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'end',
        activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }
      const events = [{ type: 'turn-end-step-begins', seatId: 1 }]
      queueTriggeredAbilities(seats, state, events, getBattlefieldTriggeredAbilities(seats, events, state))
      while (state.stack.length) expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
      expect(seats[0].handCards, others.join()).toHaveLength(drawn)
    }
  })

  it('costs {X} less, where X is the total power of creatures you control (Ghalta, Primal Hunger)', () => {
    for (const [giants, castable] of [[2, false], [4, true]] as const) {
      const copy = (name: string, id: string) =>
        ({ ...structuredClone(cards.get(name)), id, ownerSeatId: 1, rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
      // Only {G}{G}: castable once the creatures' total power covers the {10}.
      const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
        handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
        manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 2, colorless: 0 } }))
      for (let index = 0; index < giants; index += 1) seats[0].battlefieldCards.push(copy('Hill Giant', `giant-${index}`))
      const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
        activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }
      const ghalta = copy('Ghalta, Primal Hunger', 'ghalta')
      seats[0].handCards.push(ghalta)
      const result: any = castSpell(seats, state, 1, 'ghalta', getCardSpellDefinition(ghalta), {}, getBattlefieldTriggeredAbilities, {})
      expect(result.ok, `${giants} giants: ${result.error}`).toBe(castable)
    }
  })
})
