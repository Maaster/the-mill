import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility, queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { performStateBasedActions } from '../server/rules-state.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// DP1: a triggered or activated ability whose first step has no target, then one step with its own target
// (Aria of Flame, Caldera Pyremaw, Mogg Bombers, Cinder Seer, Dina, Essence Brewer), and a tapped first target
// that deals damage equal to its power to another target creature (Deadshot).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Aria of Flame', 'Caldera Pyremaw', 'Mogg Bombers', 'Cinder Seer',
    'Dina, Essence Brewer', 'Deadshot', 'Shock', 'Lightning Bolt', 'Grizzly Bears', 'Craw Wurm', 'Hill Giant', 'Forest'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: [1, 2, 3].map((n) => ({ ...structuredClone(cards.get('Forest')), id: `library-${id}-${n}`, ownerSeatId: id })),
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const put = (seat: number, name: string, id: string) => {
    const permanent = copy(name, id, seat)
    seats[seat - 1].battlefieldCards.push(permanent)
    return permanent
  }
  const where = (id: string) => seats.flatMap((seat) => [...seat.battlefieldCards.map((card: any) => ['battlefield', card]),
    ...seat.graveyardCards.map((card: any) => ['graveyard', card]), ...seat.handCards.map((card: any) => ['hand', card])])
    .find(([, card]: any) => card.id === id)?.[0]
  const find = (id: string) => seats.flatMap((seat) => seat.battlefieldCards).find((card: any) => card.id === id)
  const power = (id: string) => deriveCardCharacteristics(find(id), state.continuousEffects, seats, state).power
  // Answers the pending decision: a target (by value) or a generic choice.
  const answer = (pick: (decision: any) => Record<string, unknown>) => {
    const choice = state.pendingKeywordChoice
    expect(choice, 'a pending decision').toBeTruthy()
    const decision = choice.decision ?? choice
    const answered = resolvePendingKeywordChoice(seats, state, decision.chooserSeatId ?? choice.chooserSeatId, pick(decision),
      getBattlefieldTriggeredAbilities)
    expect(answered.ok, answered.error).toBe(true)
    return decision
  }
  const resolveAll = () => {
    while (state.stack.length > 0) {
      const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
      expect(state.pendingKeywordChoice ?? null).toBeNull()
      performStateBasedActions(seats, state)
    }
  }
  const cast = (seat: number, name: string, targets: Record<string, unknown>) => {
    const spell = copy(name, `spell-${name}-${Math.random()}`, seat)
    seats[seat - 1].handCards.push(spell)
    state.prioritySeatId = seat
    return castSpell(seats, state, seat, spell.id, getCardSpellDefinition(spell), targets, getBattlefieldTriggeredAbilities, {})
  }
  const targetSeat = (seatId: number) => (decision: any) => {
    expect(decision.options.map((option: any) => option.value)).toContain(String(seatId))
    return { value: String(seatId) }
  }
  return { seats, state, copy, put, where, find, power, answer, resolveAll, cast, targetSeat }
}

describe('a later step with its own target', () => {
  it('puts a verse counter on Aria of Flame, then deals damage equal to its verse counters to the target player', () => {
    const game = table()
    game.put(1, 'Aria of Flame', 'aria')
    game.put(2, 'Grizzly Bears', 'bears')
    for (const expected of [19, 17]) {
      expect(game.cast(1, 'Shock', { targetCardId: 'bears' }).ok).toBe(true)
      // Only players (no planeswalkers here) can be chosen: "target player or planeswalker".
      const decision = game.answer(game.targetSeat(2))
      expect(decision.options.every((option: any) => ['1', '2'].includes(option.value))).toBe(true)
      game.resolveAll()
      expect(game.seats[1].lifeTotal).toBe(expected)
      game.put(2, 'Grizzly Bears', 'bears')
    }
    expect(game.find('aria').counters?.verse ?? game.find('aria').verseCounters).toBe(2)
  })

  it('grows Caldera Pyremaw, then it deals damage equal to its new power to the target opponent', () => {
    const game = table()
    game.put(1, 'Caldera Pyremaw', 'pyremaw')
    game.put(2, 'Grizzly Bears', 'bears')
    expect(game.cast(1, 'Lightning Bolt', { targetCardId: 'bears' }).ok).toBe(true)
    // "Target opponent": you are not offered.
    const decision = game.answer(game.targetSeat(2))
    expect(decision.options.map((option: any) => option.value)).toEqual(['2'])
    game.resolveAll()
    expect(game.power('pyremaw')).toBe(4)
    expect(game.seats[1].lifeTotal).toBe(16)
    // An opponent's spell doesn't trigger it.
    game.put(1, 'Grizzly Bears', 'my-bears')
    game.state.activeSeatId = 2
    expect(game.cast(2, 'Shock', { targetCardId: 'my-bears' }).ok).toBe(true)
    expect(game.state.pendingKeywordChoice ?? null).toBeNull()
    expect(game.state.stack).toHaveLength(1)
  })

  it('sacrifices Mogg Bombers when another creature enters, and it deals 3 damage to the target player', () => {
    const game = table()
    game.put(1, 'Mogg Bombers', 'bombers')
    const entered = game.put(2, 'Grizzly Bears', 'bears')
    expect(queueTriggeredAbilities(game.seats, game.state, [{ type: 'permanent-entered', cardId: entered.id, seatId: 2,
      typeLine: entered.type_line }], getBattlefieldTriggeredAbilities)).toBe(1)
    game.answer(game.targetSeat(2))
    game.resolveAll()
    expect(game.where('bombers')).toBe('graveyard')
    expect(game.seats[1].lifeTotal).toBe(17)
  })

  it('reveals any number of red cards, then Cinder Seer deals that much damage to any target', () => {
    const game = table()
    game.put(1, 'Cinder Seer', 'seer')
    game.put(2, 'Craw Wurm', 'wurm')
    game.seats[0].handCards.push(game.copy('Shock', 'red-1'), game.copy('Lightning Bolt', 'red-2'), game.copy('Grizzly Bears', 'green-1'))
    const activated: any = activateLandAbility(game.seats, game.state, 1, 'seer', 0, 'wurm')
    expect(activated.ok, activated.error).toBe(true)
    expect(resolveTopOfStack(game.seats, game.state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    const decision = game.answer((choice: any) => {
      const offered = (choice.options ?? choice.candidates).map((option: any) => option.cardId ?? option.id ?? option.value)
      expect(offered.sort()).toEqual(['red-1', 'red-2'])
      return { cardIds: ['red-1', 'red-2'] }
    })
    expect(decision.min).toBe(0)
    game.resolveAll()
    expect(game.find('wurm').damageMarked).toBe(2)
    expect(game.seats[0].handCards).toHaveLength(3)
  })

  it('gains life and puts counters equal to the sacrificed creature\'s power on the target (Dina, Essence Brewer)', () => {
    const game = table()
    game.put(1, 'Dina, Essence Brewer', 'dina')
    game.put(1, 'Hill Giant', 'giant')
    game.put(1, 'Grizzly Bears', 'bears')
    // Dina can't be sacrificed to its own ability ("another creature").
    expect(activateLandAbility(game.seats, game.state, 1, 'dina', 0, 'bears', undefined, undefined, undefined, undefined,
      undefined, undefined, undefined, ['dina']).ok).toBe(false)
    const activated: any = activateLandAbility(game.seats, game.state, 1, 'dina', 0, 'bears', undefined, undefined, undefined,
      undefined, undefined, undefined, undefined, ['giant'])
    expect(activated.ok, activated.error).toBe(true)
    expect(game.where('giant')).toBe('graveyard')
    while (game.state.stack.length || game.state.pendingKeywordChoice) {
      if (game.state.pendingKeywordChoice) {
        game.answer((decision: any) => decision.type === 'yesNo' ? { value: 'yes' } : { value: decision.options[0].value })
        continue
      }
      expect(resolveTopOfStack(game.seats, game.state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    }
    expect(game.seats[0].lifeTotal).toBe(23)
    expect(game.power('bears')).toBe(5)
  })

  it('taps the first target, which deals damage equal to its power to another target creature (Deadshot)', () => {
    const game = table()
    game.put(2, 'Hill Giant', 'giant')
    game.put(2, 'Grizzly Bears', 'bears')
    expect(game.cast(1, 'Deadshot', { targetCardId: 'giant', secondTargetCardId: 'giant' }).ok).toBe(false)
    const cast: any = game.cast(1, 'Deadshot', { targetCardId: 'giant', secondTargetCardId: 'bears' })
    expect(cast.ok, cast.error).toBe(true)
    game.resolveAll()
    expect(game.find('giant').rotation).not.toBe(0)
    expect(game.where('bears')).toBe('graveyard')
  })

  it('still taps the first target when the second is gone, and does nothing when the first is gone (608.2b)', () => {
    const game = table()
    game.put(2, 'Hill Giant', 'giant')
    game.put(2, 'Grizzly Bears', 'bears')
    expect(game.cast(1, 'Deadshot', { targetCardId: 'giant', secondTargetCardId: 'bears' }).ok).toBe(true)
    game.seats[1].graveyardCards.push(game.seats[1].battlefieldCards.pop())
    game.resolveAll()
    expect(game.find('giant').rotation).not.toBe(0)

    const second = table()
    second.put(2, 'Hill Giant', 'giant')
    second.put(2, 'Grizzly Bears', 'bears')
    expect(second.cast(1, 'Deadshot', { targetCardId: 'giant', secondTargetCardId: 'bears' }).ok).toBe(true)
    second.seats[1].graveyardCards.push(second.seats[1].battlefieldCards.shift())
    second.resolveAll()
    expect(second.where('bears')).toBe('battlefield')
    expect(second.find('bears').damageMarked).toBe(0)
  })
})
