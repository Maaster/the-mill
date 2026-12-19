import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// SU4: "Tap all creatures (lands) target player controls" on a spell, an
// activated ability and a charm mode; Sleep's "those creatures don't untap";
// and a spell with an explicit additional sacrifice or discard cost.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Sleep', 'Dawnglare Invoker', 'Tormenting Voice', 'Grizzly Bears', 'Hill Giant',
    'Forest', 'Island'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: [1, 2, 3].map((index) => copy('Island', `deck-${id}-${index}`, id)),
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 3, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const put = (name: string, id: string, seatId: number) => {
    const permanent = copy(name, id, seatId)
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
  const cast = (name: string, targets: any = {}, costs: any = undefined) => {
    const spell = copy(name, `${name}-spell`)
    seats[0].handCards.push(spell)
    return castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), targets, getBattlefieldTriggeredAbilities,
      costs ? { costs } : {}) as any
  }
  return { seats, state, copy, put, resolveAll, cast }
}

describe("tapping the target player's permanents", () => {
  it("taps the target player's creatures, which don't untap during their next untap step (Sleep)", () => {
    const game = table()
    const bears = game.put('Grizzly Bears', 'bears', 2)
    const giant = game.put('Hill Giant', 'giant', 2)
    const forest = game.put('Forest', 'forest', 2)
    const mine = game.put('Grizzly Bears', 'mine', 1)
    const cast = game.cast('Sleep', { targetSeatId: 2 })
    expect(cast.ok, cast.error).toBe(true)
    game.resolveAll()
    expect([bears.rotation, giant.rotation, forest.rotation, mine.rotation]).toEqual([90, 90, 0, 0])
    expect([bears.doesNotUntapNextTurn, giant.doesNotUntapNextTurn]).toEqual([true, true])
    expect(forest.doesNotUntapNextTurn).toBeUndefined()
    expect(mine.doesNotUntapNextTurn).toBeUndefined()
  })

  it('taps only the target player creatures with an activated ability (Dawnglare Invoker)', () => {
    const game = table()
    game.put('Dawnglare Invoker', 'invoker', 1)
    const bears = game.put('Grizzly Bears', 'bears', 2)
    const mine = game.put('Grizzly Bears', 'mine', 1)
    const activated: any = activateLandAbility(game.seats, game.state, 1, 'invoker', 0, undefined, undefined, 2)
    expect(activated.ok, activated.error).toBe(true)
    game.resolveAll()
    expect([bears.rotation, mine.rotation]).toEqual([90, 0])
  })
})

describe('a spell with an explicit additional cost', () => {
  it('discards a card as it is cast, then draws two (Tormenting Voice)', () => {
    const game = table()
    game.seats[0].handCards.push(game.copy('Forest', 'hand-forest'))
    expect(game.cast('Tormenting Voice').ok).toBe(false)
    game.seats[0].handCards = game.seats[0].handCards.filter((card: any) => card.id === 'hand-forest')
    const cast = game.cast('Tormenting Voice', {}, { payments: [{ cardIds: ['hand-forest'] }] })
    expect(cast.ok, cast.error).toBe(true)
    expect(game.seats[0].graveyardCards.map((card: any) => card.id)).toContain('hand-forest')
    game.resolveAll()
    expect(game.seats[0].handCards.filter((card: any) => card.id.startsWith('deck-1-'))).toHaveLength(2)
    expect(game.seats[0].handCards).toHaveLength(2)
  })
})
