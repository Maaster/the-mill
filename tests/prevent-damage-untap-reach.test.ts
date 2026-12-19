import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { advanceCombatStep, advanceTurnWithCombat, declareAttacker, declareBlocker } from '../server/combat-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// TA1: "prevent all damage that would be dealt to it this turn" on a pump
// (Redeem, Leap of Faith, Kitsune Healer), "each attacking creature doesn't
// untap during its controller's next untap step" (Tangle), and "can't be
// blocked except by creatures with flying or reach" (Orchard Spirit, Sidar
// Kondo of Jamuraa).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Redeem', 'Leap of Faith', 'Kitsune Healer', 'Tangle', 'Orchard Spirit',
    'Sidar Kondo of Jamuraa', 'Grizzly Bears', 'Hill Giant', 'Giant Spider', 'Wind Drake', 'Lightning Bolt',
    'Isamaru, Hound of Konda'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 3, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [], attackers: [], blockers: [] }
  const put = (seatId: number, name: string, id: string) => {
    const permanent = copy(name, id, seatId)
    seats[seatId - 1].battlefieldCards.push(permanent)
    return permanent
  }
  const resolve = () => {
    for (let guard = 0; state.stack.length > 0; guard += 1) {
      expect(guard).toBeLessThan(8)
      const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
    }
  }
  const cast = (name: string, id: string, targets: any = {}) => {
    const spell = copy(name, id)
    seats[0].handCards.push(spell)
    const response: any = castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), targets, getBattlefieldTriggeredAbilities)
    expect(response.ok, response.error).toBe(true)
    resolve()
  }
  const bolt = (targetCardId: string, id: string) => cast('Lightning Bolt', id, { targetCardId })
  const toBlockers = () => {
    const advanced: any = advanceCombatStep(seats, state, getBattlefieldTriggeredAbilities)
    expect(advanced.ok, advanced.error).toBe(true)
    for (const key of Object.keys(state)) delete state[key]
    Object.assign(state, advanced.turnState)
    refreshBattlefieldRuleEffects(seats, state)
  }
  const nextTurn = () => {
    const next: any = advanceTurnWithCombat(seats, state)
    for (const key of Object.keys(state)) delete state[key]
    Object.assign(state, next)
  }
  return { seats, state, put, cast, bolt, toBlockers, nextTurn }
}

describe('prevent all damage that would be dealt to it this turn', () => {
  it('protects up to two target creatures this turn (Redeem)', () => {
    const game = table()
    const bears = game.put(1, 'Grizzly Bears', 'bears')
    const giant = game.put(1, 'Hill Giant', 'giant')
    const other = game.put(1, 'Grizzly Bears', 'other')
    game.cast('Redeem', 'redeem', { targetCardIds: ['bears', 'giant'] })
    game.bolt('bears', 'bolt-1')
    game.bolt('giant', 'bolt-2')
    game.bolt('other', 'bolt-3')
    expect(bears.damageMarked ?? 0).toBe(0)
    expect(giant.damageMarked ?? 0).toBe(0)
    expect(game.seats[0].battlefieldCards.map((card: any) => card.id)).toEqual(['bears', 'giant'])
  })

  it('gives flying and prevents damage to the target (Leap of Faith)', () => {
    const game = table()
    const bears = game.put(1, 'Grizzly Bears', 'bears')
    game.cast('Leap of Faith', 'leap', { targetCardId: 'bears' })
    game.bolt('bears', 'bolt')
    expect(bears.damageMarked ?? 0).toBe(0)
    expect(game.seats[0].battlefieldCards.map((card: any) => card.id)).toContain('bears')
  })

  it('prevents all damage to a target legendary creature (Kitsune Healer)', () => {
    const game = table()
    game.put(1, 'Kitsune Healer', 'healer')
    const isamaru = game.put(1, 'Isamaru, Hound of Konda', 'isamaru')
    const activated: any = activateLandAbility(game.seats, game.state, 1, 'healer', 1, 'isamaru')
    expect(activated.ok, activated.error).toBe(true)
    while (game.state.stack.length) expect((resolveTopOfStack(game.seats, game.state, getBattlefieldTriggeredAbilities) as any).ok).toBe(true)
    game.bolt('isamaru', 'bolt')
    expect(isamaru.damageMarked ?? 0).toBe(0)
    // A nonlegendary creature isn't a legal target.
    game.put(1, 'Grizzly Bears', 'bears')
    game.seats[0].battlefieldCards.find((card: any) => card.id === 'healer').rotation = 0
    expect((activateLandAbility(game.seats, game.state, 1, 'healer', 1, 'bears') as any).ok).toBe(false)
  })
})

describe("doesn't untap during its controller's next untap step", () => {
  it('keeps each attacking creature tapped through its next untap step only (Tangle)', () => {
    const game = table()
    const bears = game.put(1, 'Grizzly Bears', 'bears')
    const giant = game.put(1, 'Hill Giant', 'giant')
    game.state.step = 'declareAttackers'
    expect((declareAttacker(game.seats, game.state, 1, 'bears', 2) as any).ok).toBe(true)
    giant.rotation = 90
    game.cast('Tangle', 'tangle')
    expect(bears.rotation).toBe(90)
    // Seat 2's turn, then seat 1's: the attacker stays tapped, the other untaps.
    game.nextTurn()
    game.nextTurn()
    expect(game.state.activeSeatId).toBe(1)
    expect(bears.rotation).toBe(90)
    expect(giant.rotation).toBe(0)
    // Only the next one.
    game.nextTurn()
    game.nextTurn()
    expect(bears.rotation).toBe(0)
  })
})

describe("can't be blocked except by creatures with flying or reach", () => {
  it('lets only flying or reach creatures block it (Orchard Spirit)', () => {
    const game = table()
    game.put(1, 'Orchard Spirit', 'spirit')
    game.put(2, 'Grizzly Bears', 'bears')
    game.put(2, 'Giant Spider', 'spider')
    game.put(2, 'Wind Drake', 'drake')
    game.state.step = 'declareAttackers'
    expect((declareAttacker(game.seats, game.state, 1, 'spirit', 2) as any).ok).toBe(true)
    game.toBlockers()
    expect((declareBlocker(game.seats, game.state, 2, 'bears', 'spirit') as any).ok).toBe(false)
    expect((declareBlocker(game.seats, game.state, 2, 'spider', 'spirit') as any).ok).toBe(true)
    expect((declareBlocker(game.seats, game.state, 2, 'drake', 'spirit') as any).ok).toBe(true)
  })

  it("keeps opponents' creatures without flying or reach from blocking power 2 or less (Sidar Kondo of Jamuraa)", () => {
    const game = table()
    game.put(1, 'Sidar Kondo of Jamuraa', 'sidar')
    game.put(1, 'Grizzly Bears', 'small')
    game.put(1, 'Hill Giant', 'large')
    game.put(2, 'Grizzly Bears', 'bears')
    game.put(2, 'Giant Spider', 'spider')
    game.state.step = 'declareAttackers'
    expect((declareAttacker(game.seats, game.state, 1, 'small', 2) as any).ok).toBe(true)
    expect((declareAttacker(game.seats, game.state, 1, 'large', 2) as any).ok).toBe(true)
    game.toBlockers()
    expect((declareBlocker(game.seats, game.state, 2, 'bears', 'small') as any).ok).toBe(false)
    expect((declareBlocker(game.seats, game.state, 2, 'spider', 'small') as any).ok).toBe(true)
    expect((declareBlocker(game.seats, game.state, 2, 'bears', 'large') as any).ok).toBe(true)
  })
})
