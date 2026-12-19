import { beforeAll, describe, expect, it } from 'vitest'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// "Equal to the sacrificed creature's power": its power as it last existed on
// the battlefield, whichever way the sacrifice was paid (SP1).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Fling', 'Greater Good', 'Airdrop Condor', 'Ghitu Fire-Eater', 'Hill Giant',
    'Goblin Piker', 'Grizzly Bears'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) =>
    ({ ...structuredClone(cards.get(name)), id, ownerSeatId, rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: Array.from({ length: 10 }, (_, index) => copy('Grizzly Bears', `deck-${id}-${index}`, id)),
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const put = (name: string, id: string) => {
    const card = copy(name, id)
    seats[0].battlefieldCards.push(card)
    return card
  }
  // +2/+0 until end of turn, as a resolved pump would leave it.
  const pump = (cardId: string) => state.continuousEffects.push({ id: `pump-${cardId}`, targetCardId: cardId,
    layer: 'powerToughnessModify', operation: { type: 'modifyPowerToughness', power: 2, toughness: 0 },
    duration: 'untilEndOfTurn', timestamp: state.continuousEffects.length + 1 })
  const resolveAll = () => {
    while (state.stack.length) {
      const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
    }
  }
  const activate = (cardId: string, options: { targetSeatId?: number, additional?: string[],
    costPayments?: { cardIds: string[] }[] } = {}) => activateLandAbility(seats, state, 1, cardId, 0,
    undefined, undefined, options.targetSeatId, undefined, undefined, undefined, undefined, undefined, options.additional,
    undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
    undefined, undefined, undefined, undefined, options.costPayments)
  return { seats, state, copy, put, pump, resolveAll, activate }
}

describe("the sacrificed creature's power", () => {
  it('deals damage equal to the power of the creature sacrificed to cast it (Fling)', () => {
    const game = table()
    game.put('Hill Giant', 'giant')
    game.pump('giant')
    const fling = game.copy('Fling', 'fling')
    game.seats[0].handCards.push(fling)
    const cast: any = castSpell(game.seats, game.state, 1, 'fling', getCardSpellDefinition(fling), { targetSeatId: 2 },
      getBattlefieldTriggeredAbilities, { costs: { payments: [{ cardIds: ['giant'] }] } })
    expect(cast.ok, cast.error).toBe(true)
    game.resolveAll()
    expect(game.seats[1].lifeTotal).toBe(15)
  })

  it('draws cards equal to the power of the creature sacrificed as an additional cost (Greater Good)', () => {
    const game = table()
    game.put('Greater Good', 'good')
    game.put('Hill Giant', 'giant')
    game.pump('giant')
    const activated: any = game.activate('good', { additional: ['giant'] })
    expect(activated.ok, activated.error).toBe(true)
    const hand = game.seats[0].handCards.length
    // Five cards drawn; then the discard of three waits for a choice.
    expect(resolveTopOfStack(game.seats, game.state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(game.seats[0].handCards.length - hand).toBe(5)
  })

  it('deals damage equal to the power of the Goblin sacrificed as a cost part (Airdrop Condor)', () => {
    const game = table()
    game.put('Airdrop Condor', 'condor')
    game.put('Goblin Piker', 'piker')
    game.pump('piker')
    const activated: any = game.activate('condor', { targetSeatId: 2, costPayments: [{ cardIds: ['piker'] }] })
    expect(activated.ok, activated.error).toBe(true)
    game.resolveAll()
    expect(game.seats[1].lifeTotal).toBe(16)
  })

  it('deals damage equal to its own power when it sacrifices itself (Ghitu Fire-Eater)', () => {
    const game = table()
    game.put('Ghitu Fire-Eater', 'fire-eater')
    game.pump('fire-eater')
    const activated: any = game.activate('fire-eater', { targetSeatId: 2 })
    expect(activated.ok, activated.error).toBe(true)
    game.resolveAll()
    expect(game.seats[1].lifeTotal).toBe(16)
  })
})
