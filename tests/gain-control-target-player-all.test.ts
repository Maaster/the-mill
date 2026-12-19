import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility, queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// ET3: "gain control of all creatures (artifacts and creatures) target
// opponent controls", plus targeted reveal and -1/-1 counter steps.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Ashiok, Sculptor of Fears', 'Tezzeret, Master of Metal', 'Puncture Bolt',
    'Quagmire Lamprey', 'Torture', 'Grizzly Bears', 'Hill Giant', 'Ornithopter', 'Sol Ring', 'Forest', 'Glorious Anthem'])
})

function table() {
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 3, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [], attackers: [], blockers: [] }
  const put = (seatId: number, name: string, id: string, extra: Record<string, unknown> = {}) => {
    const permanent = { ...structuredClone(cards.get(name)), id, ownerSeatId: seatId, rotation: 0, damageMarked: 0, x: 0, y: 0,
      enteredTurnNumber: 0, ...extra }
    seats[seatId - 1].battlefieldCards.push(permanent)
    return permanent
  }
  const resolveAll = () => {
    for (let guard = 0; state.stack.length > 0; guard += 1) {
      expect(guard).toBeLessThan(10)
      const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
    }
  }
  const ids = (seatId: number) => seats[seatId - 1].battlefieldCards.map((card: any) => card.id).sort()
  return { seats, state, put, resolveAll, ids }
}

describe('gain control of all permanents of a kind target opponent controls', () => {
  it("takes every creature the target opponent controls and leaves its other permanents (Ashiok, Sculptor of Fears)", () => {
    const game = table()
    game.put(1, 'Ashiok, Sculptor of Fears', 'ashiok', { loyalty: 11, loyaltyCounters: 11 })
    game.put(2, 'Grizzly Bears', 'bears')
    game.put(2, 'Ornithopter', 'thopter')
    game.put(2, 'Sol Ring', 'ring')
    game.put(2, 'Forest', 'forest')
    const activated: any = activateLandAbility(game.seats, game.state, 1, 'ashiok', 2, undefined, undefined, 2)
    expect(activated.ok, activated.error).toBe(true)
    game.resolveAll()
    expect(game.ids(1)).toEqual(['bears', 'thopter'])
    expect(game.ids(2)).toEqual(['forest', 'ring'])
  })

  it('takes every artifact and creature the target opponent controls (Tezzeret, Master of Metal)', () => {
    const game = table()
    game.put(1, 'Tezzeret, Master of Metal', 'tezzeret', { loyalty: 8, loyaltyCounters: 8 })
    game.put(2, 'Grizzly Bears', 'bears')
    game.put(2, 'Sol Ring', 'ring')
    game.put(2, 'Forest', 'forest')
    game.put(2, 'Glorious Anthem', 'anthem')
    const activated: any = activateLandAbility(game.seats, game.state, 1, 'tezzeret', 2, undefined, undefined, 2)
    expect(activated.ok, activated.error).toBe(true)
    game.resolveAll()
    expect(game.ids(1)).toEqual(['bears', 'ring'])
    expect(game.ids(2)).toEqual(['anthem', 'forest'])
  })
})

describe('-1/-1 counters on a harmed creature', () => {
  it('deals 1 damage to the target and puts a -1/-1 counter on it (Puncture Bolt)', () => {
    const game = table()
    const giant = game.put(2, 'Hill Giant', 'giant')
    const spell = { ...structuredClone(cards.get('Puncture Bolt')), id: 'bolt', ownerSeatId: 1, rotation: 0 }
    game.seats[0].handCards.push(spell)
    const cast: any = castSpell(game.seats, game.state, 1, spell.id, getCardSpellDefinition(spell), { targetCardId: 'giant' },
      getBattlefieldTriggeredAbilities)
    expect(cast.ok, cast.error).toBe(true)
    game.resolveAll()
    expect(giant.damageMarked).toBe(1)
    expect(giant.minusOneCounters ?? giant.counters?.['-1/-1']).toBe(1)
  })

  it('puts a -1/-1 counter on the enchanted creature (Torture)', () => {
    const game = table()
    const giant = game.put(2, 'Hill Giant', 'giant')
    game.put(1, 'Torture', 'torture', { attachedToCardId: 'giant' })
    const activated: any = activateLandAbility(game.seats, game.state, 1, 'torture', 0)
    expect(activated.ok, activated.error).toBe(true)
    game.resolveAll()
    expect(giant.minusOneCounters ?? giant.counters?.['-1/-1']).toBe(1)
  })

  it('puts a -1/-1 counter on the creature blocking it (Quagmire Lamprey)', () => {
    const game = table()
    game.state.step = 'declareBlockers'
    game.put(1, 'Quagmire Lamprey', 'lamprey')
    const giant = game.put(2, 'Hill Giant', 'giant')
    const bears = game.put(2, 'Grizzly Bears', 'bears')
    const events = [
      { type: 'creature-blocks', cardId: 'giant', seatId: 2, combatCreatureCardIds: ['lamprey', 'giant'] },
      { type: 'creature-blocks-creature', cardId: 'giant', targetCardId: 'lamprey', seatId: 2 },
      { type: 'creature-becomes-blocked', cardId: 'lamprey', seatId: 1, defenderSeatId: 2, targetSeatId: 2,
        blockerCount: 1, blockerCardIds: ['giant'] }]
    queueTriggeredAbilities(game.seats, game.state, events, getBattlefieldTriggeredAbilities(game.seats, events, game.state))
    game.resolveAll()
    expect(giant.minusOneCounters ?? giant.counters?.['-1/-1']).toBe(1)
    expect(bears.minusOneCounters ?? bears.counters?.['-1/-1'] ?? 0).toBe(0)
  })
})
