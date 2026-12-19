import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// MY6: counter-placement replacements (122.6, 614.1, 616.1): "that many plus
// one", "twice that many" and "that many -1/-1 counters minus one", for the
// permanents each one names, as counters are put on by effects and as a
// permanent enters with counters.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Hardened Scales', 'Corpsejack Menace', 'Vizier of Remedies', 'Doubling Season',
    'Mowu, Loyal Companion', 'Primal Vigor', 'Grizzly Bears', 'Hill Giant', 'Battlegrowth', 'Grim Affliction',
    'Walking Ballista'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1, extra: Record<string, unknown> = {}) => ({
    ...structuredClone(cards.get(name)), id, ownerSeatId, rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0, ...extra })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const add = (seatId: number, name: string, id: string, extra: Record<string, unknown> = {}) => {
    const card = copy(name, id, seatId, extra)
    seats[seatId - 1].battlefieldCards.push(card)
    return card
  }
  const castAndResolve = (name: string, targets: any = {}, mana: Record<string, number> = {}) => {
    refreshBattlefieldRuleEffects(seats, state)
    const spell = copy(name, `spell-${name}`)
    seats[0].handCards.push(spell)
    Object.assign(seats[0].manaCounters, mana)
    const cast = castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), targets, getBattlefieldTriggeredAbilities) as any
    expect(cast.ok, cast.error).toBe(true)
    return resolveTopOfStack(seats, state) as any
  }
  return { seats, state, add, castAndResolve }
}

describe('counter-placement replacements', () => {
  it('puts one more +1/+1 counter on your creatures only (Hardened Scales)', () => {
    const game = table()
    game.add(1, 'Hardened Scales', 'scales')
    const bears = game.add(1, 'Grizzly Bears', 'bears')
    const theirs = game.add(2, 'Hill Giant', 'giant')
    expect(game.castAndResolve('Battlegrowth', { targetCardId: 'bears' }, { green: 1 }).ok).toBe(true)
    expect(bears.plusOneCounters).toBe(2)
    expect(game.castAndResolve('Battlegrowth', { targetCardId: 'giant' }, { green: 1 }).ok).toBe(true)
    expect(theirs.plusOneCounters).toBe(1)
  })

  it('doubles +1/+1 counters on your creatures, and on any creature (Corpsejack Menace, Primal Vigor)', () => {
    const game = table()
    game.add(1, 'Corpsejack Menace', 'menace')
    const bears = game.add(1, 'Grizzly Bears', 'bears')
    const theirs = game.add(2, 'Hill Giant', 'giant')
    game.castAndResolve('Battlegrowth', { targetCardId: 'bears' }, { green: 1 })
    expect(bears.plusOneCounters).toBe(2)
    game.castAndResolve('Battlegrowth', { targetCardId: 'giant' }, { green: 1 })
    expect(theirs.plusOneCounters).toBe(1)

    const vigor = table()
    vigor.add(2, 'Primal Vigor', 'vigor')
    const giant = vigor.add(2, 'Hill Giant', 'giant')
    vigor.castAndResolve('Battlegrowth', { targetCardId: 'giant' }, { green: 1 })
    expect(giant.plusOneCounters).toBe(2)
  })

  it('asks for the order of a doubler and "plus one" (Corpsejack Menace and Hardened Scales)', () => {
    const order = (first: 'Hardened Scales' | 'Corpsejack Menace') => {
      const game = table()
      game.add(1, 'Hardened Scales', 'scales')
      game.add(1, 'Corpsejack Menace', 'menace')
      const bears = game.add(1, 'Grizzly Bears', 'bears')
      game.castAndResolve('Battlegrowth', { targetCardId: 'bears' }, { green: 1 })
      const decision = game.state.pendingKeywordChoice?.decision
      expect(decision).toMatchObject({ type: 'orderObjects', chooserSeatId: 1 })
      const ids = decision.options.map((option: any) => option.id)
      const sources = new Map(game.state.replacementEffects.map((effect: any) => [effect.id, effect.sourceCardId]))
      const firstId = ids.find((id: string) => sources.get(id) === (first === 'Hardened Scales' ? 'scales' : 'menace'))
      const result = resolvePendingKeywordChoice(game.seats, game.state, 1, { values: [firstId, ...ids.filter((id: string) => id !== firstId)] },
        getBattlefieldTriggeredAbilities) as any
      expect(result.ok, result.error).toBe(true)
      return bears.plusOneCounters
    }
    // (1 + 1) * 2, or 1 * 2 + 1.
    expect(order('Hardened Scales')).toBe(4)
    expect(order('Corpsejack Menace')).toBe(3)
  })

  it('puts one fewer -1/-1 counter on your creatures (Vizier of Remedies)', () => {
    const game = table()
    game.add(1, 'Vizier of Remedies', 'vizier')
    const giant = game.add(1, 'Hill Giant', 'giant')
    const result = game.castAndResolve('Grim Affliction', { targetCardId: 'giant' }, { black: 1, colorless: 2 })
    expect(result.ok, result.error).toBe(true)
    // The one counter becomes none; proliferate then has nothing to add to it.
    expect(giant.minusOneCounters ?? 0).toBe(0)
  })

  it('doubles the counters a permanent you control enters with (Doubling Season)', () => {
    const game = table()
    game.add(1, 'Doubling Season', 'season')
    refreshBattlefieldRuleEffects(game.seats, game.state)
    const spell = { ...structuredClone(cards.get('Walking Ballista')), id: 'ballista', ownerSeatId: 1 }
    game.seats[0].handCards.push(spell)
    game.seats[0].manaCounters.colorless = 4
    const cast = castSpell(game.seats, game.state, 1, 'ballista', getCardSpellDefinition(spell), {}, getBattlefieldTriggeredAbilities,
      { xValue: 2 }) as any
    expect(cast.ok, cast.error).toBe(true)
    expect(resolveTopOfStack(game.seats, game.state).ok).toBe(true)
    const ballista = game.seats[0].battlefieldCards.find((card: any) => card.id === 'ballista')
    expect(ballista?.plusOneCounters).toBe(4)
  })

  it('adds one more counter only to itself (Mowu, Loyal Companion)', () => {
    const game = table()
    const mowu = game.add(1, 'Mowu, Loyal Companion', 'mowu')
    const bears = game.add(1, 'Grizzly Bears', 'bears')
    game.castAndResolve('Battlegrowth', { targetCardId: 'mowu' }, { green: 1 })
    game.castAndResolve('Battlegrowth', { targetCardId: 'bears' }, { green: 1 })
    expect(mowu.plusOneCounters).toBe(2)
    expect(bears.plusOneCounters).toBe(1)
  })
})
