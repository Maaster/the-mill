import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities } from '../server/card-rules.mjs'
import { createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// PM2: "you may sacrifice it. If you do, ...", "sacrifice this enchantment. If
// you do, ...", and "sacrifice it unless you pay {1} for each ... / remove a
// +1/+1 counter from it / mill two cards".
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Dauthi Mindripper', 'Grave Peril', 'Junk Golem', 'Fettergeist', 'Deep Spawn',
    'Grizzly Bears', 'Llanowar Elves', "Ajani's Last Stand", 'Plains', 'Island'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true, handCards: [],
    battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: [1, 2, 3].map((index) => copy('Island', `deck-${id}-${index}`, id)),
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const resolve = () => {
    while (state.stack.length > 0 && !state.pendingKeywordChoice) {
      const resolved: any = resolveTopOfStack(seats, state)
      expect(resolved.ok, resolved.error).toBe(true)
    }
  }
  const fire = (event: Record<string, unknown>) => {
    const queued = queueTriggeredAbilities(seats, state, [event], getBattlefieldTriggeredAbilities(seats, [event], state))
    resolve()
    return queued
  }
  const answer = (seatId: number, type: string, response: Record<string, unknown>) => {
    expect(state.pendingKeywordChoice?.decision).toMatchObject({ type, chooserSeatId: seatId })
    const answered: any = resolvePendingKeywordChoice(seats, state, seatId, response)
    expect(answered.ok, answered.error).toBe(true)
    resolve()
  }
  const put = (name: string, id: string, seatId = 1) => {
    const card = copy(name, id, seatId)
    seats[seatId - 1].battlefieldCards.push(card)
    return card
  }
  const ids = (seatId: number, zone = 'battlefieldCards') => seats[seatId - 1][zone].map((card: any) => card.id)
  return { seats, state, copy, fire, answer, put, ids }
}

describe('self-sacrifice payments (PM2)', () => {
  it('sacrifices Dauthi Mindripper to make the defending player discard three, or keeps it', () => {
    const game = table()
    game.put('Dauthi Mindripper', 'dauthi')
    game.seats[1].handCards.push(...[1, 2, 3, 4].map((index) => game.copy('Island', `hand-${index}`, 2)))
    expect(game.fire({ type: 'attacker-unblocked', cardId: 'dauthi', seatId: 1, defenderSeatId: 2, targetSeatId: 2 })).toBe(1)
    game.answer(1, 'yesNo', { value: 'yes' })
    expect(game.ids(1)).toEqual([])
    expect(game.ids(1, 'graveyardCards')).toEqual(['dauthi'])
    for (let discarded = 0; discarded < 3; discarded += 1) {
      const option = game.state.pendingKeywordChoice.decision.options[0].value
      game.answer(2, 'chooseOption', { value: option })
    }
    expect(game.seats[1].handCards).toHaveLength(1)
    const kept = table()
    kept.put('Dauthi Mindripper', 'dauthi')
    kept.seats[1].handCards.push(kept.copy('Island', 'hand-1', 2))
    kept.fire({ type: 'attacker-unblocked', cardId: 'dauthi', seatId: 1, defenderSeatId: 2, targetSeatId: 2 })
    kept.answer(1, 'yesNo', { value: 'no' })
    expect(kept.ids(1)).toEqual(['dauthi'])
    expect(kept.seats[1].handCards).toHaveLength(1)
  })

  it('sacrifices Grave Peril and destroys the nonblack creature; nothing once Grave Peril is gone', () => {
    const game = table()
    game.put('Grave Peril', 'peril')
    game.put('Grizzly Bears', 'bears', 2)
    game.fire({ type: 'permanent-entered', cardId: 'bears', seatId: 2 })
    expect(game.ids(1)).toEqual([])
    expect(game.ids(2)).toEqual([])
    const gone = table()
    gone.put('Grave Peril', 'peril')
    gone.put('Grizzly Bears', 'bears', 2)
    const event = { type: 'permanent-entered', cardId: 'bears', seatId: 2 }
    queueTriggeredAbilities(gone.seats, gone.state, [event], getBattlefieldTriggeredAbilities(gone.seats, [event], gone.state))
    // Grave Peril leaves before its trigger resolves: it can't be sacrificed, so the Bears stay.
    gone.seats[0].graveyardCards.push(gone.seats[0].battlefieldCards.pop())
    const resolved: any = resolveTopOfStack(gone.seats, gone.state)
    expect(resolved.ok, resolved.error).toBe(true)
    expect(gone.ids(2)).toEqual(['bears'])
  })

  it('keeps Junk Golem by removing a +1/+1 counter, and Fettergeist by paying {1} per other creature', () => {
    const game = table()
    const golem = game.put('Junk Golem', 'golem')
    golem.plusOneCounters = 2
    game.fire({ type: 'upkeep-begins', cardId: 'golem', seatId: 1 })
    game.answer(1, 'yesNo', { value: 'yes' })
    expect(game.ids(1)).toEqual(['golem'])
    expect(golem.plusOneCounters).toBe(1)
    // Declining sacrifices it.
    game.fire({ type: 'upkeep-begins', cardId: 'golem', seatId: 1 })
    game.answer(1, 'yesNo', { value: 'no' })
    expect(game.ids(1)).toEqual([])
    expect(game.ids(1, 'graveyardCards')).toEqual(['golem'])
    const spirit = table()
    spirit.put('Fettergeist', 'fettergeist')
    spirit.put('Llanowar Elves', 'elves-1')
    spirit.put('Llanowar Elves', 'elves-2')
    spirit.seats[0].manaCounters.colorless = 2
    spirit.fire({ type: 'upkeep-begins', cardId: 'fettergeist', seatId: 1 })
    expect(spirit.state.pendingKeywordChoice.decision).toMatchObject({ type: 'payCost', mana: { generic: 2 }, canPay: true })
    spirit.answer(1, 'payCost', { value: 'pay' })
    expect(spirit.ids(1)).toContain('fettergeist')
    expect(spirit.seats[0].manaCounters.colorless).toBe(0)
  })

  it('mills two to keep Deep Spawn', () => {
    const game = table()
    game.put('Deep Spawn', 'spawn')
    game.fire({ type: 'upkeep-begins', cardId: 'spawn', seatId: 1 })
    game.answer(1, 'yesNo', { value: 'yes' })
    expect(game.ids(1)).toEqual(['spawn'])
    expect(game.seats[0].mainDeck).toHaveLength(1)
    expect(game.seats[0].graveyardCards).toHaveLength(2)
  })

  it("makes a 4/4 Avatar when Ajani's Last Stand is sacrificed, or discarded by an opponent's effect with a Plains", () => {
    const game = table()
    game.put("Ajani's Last Stand", 'stand')
    const bears = game.copy('Grizzly Bears', 'bears')
    game.seats[0].graveyardCards.push(bears)
    game.fire({ type: 'creature-died', cardId: 'bears', seatId: 1, leftBattlefield: true, cardSnapshot: structuredClone(bears) })
    game.answer(1, 'yesNo', { value: 'yes' })
    expect(game.ids(1, 'graveyardCards')).toContain('stand')
    expect(game.seats[0].battlefieldCards.map((card: any) => card.name)).toEqual(['Avatar'])
    const discarded = table()
    discarded.put('Plains', 'plains')
    discarded.seats[0].graveyardCards.push(discarded.copy("Ajani's Last Stand", 'stand'))
    expect(discarded.fire({ type: 'card-discarded', cardId: 'stand', seatId: 1, causedByOpponent: false })).toBe(0)
    expect(discarded.fire({ type: 'card-discarded', cardId: 'stand', seatId: 1, causedByOpponent: true })).toBe(1)
    expect(discarded.seats[0].battlefieldCards.map((card: any) => card.name)).toEqual(['Plains', 'Avatar'])
  })
})
