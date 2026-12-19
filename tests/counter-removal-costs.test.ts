import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { createRulesRuntimeState, deriveCardCharacteristics } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// KC4: activation costs that remove counters: "Remove a +1/+1 counter from a
// creature you control" (any creature you control, the source included) and
// "Remove a counter (two counters) from this creature" (counters of any
// kinds on the source, chosen as the cost is paid; 602.2b, 601.2h).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Ghave, Guru of Spores', 'Bolrac-Clan Crusher', 'Moonlit Lamenter', 'Loch Mare',
    'Grizzly Bears', 'Gnarlbark Elm'])
})

function table(mana: Record<string, number>) {
  const copy = (name: string, id: string, ownerSeatId: number) =>
    ({ ...structuredClone(cards.get(name)), id, ownerSeatId, rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0, ...(id === 1 ? mana : {}) } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const put = (seatIndex: number, name: string, id: string, extra: Record<string, unknown> = {}) => {
    const card = { ...copy(name, id, seatIndex + 1), ...extra }
    seats[seatIndex].battlefieldCards.push(card)
    return card
  }
  const activate = (cardId: string, abilityIndex: number, options: { target?: string, targetSeatId?: number,
    costCards?: string[], sourceCounters?: Record<string, number> } = {}) => {
    const args: any[] = new Array(25).fill(undefined)
    args[0] = options.target
    args[2] = options.targetSeatId
    args[8] = options.costCards
    args[24] = options.sourceCounters
    return activateLandAbility(seats, state, 1, cardId, abilityIndex, ...args)
  }
  const resolve = () => {
    const resolved = resolveTopOfStack(seats, state)
    expect(resolved.ok, resolved.error).toBe(true)
  }
  const toughness = (card: any) => deriveCardCharacteristics(card, state.continuousEffects, seats, state).toughness
  return { seats, state, put, activate, resolve, toughness }
}

describe('Remove a +1/+1 counter from a creature you control', () => {
  it('takes the counter from another creature you control (Ghave, Guru of Spores)', () => {
    const game = table({ colorless: 2 })
    const ghave = game.put(0, 'Ghave, Guru of Spores', 'ghave', { plusOneCounters: 1 })
    const bear = game.put(0, 'Grizzly Bears', 'bear', { plusOneCounters: 1 })
    const theirs = game.put(1, 'Grizzly Bears', 'their-bear', { plusOneCounters: 1 })
    // A creature an opponent controls, or one without the counter, can't pay.
    expect(game.activate('ghave', 0, { costCards: ['their-bear'] }).ok).toBe(false)
    const activated = game.activate('ghave', 0, { costCards: ['bear'] })
    expect(activated.ok, activated.error).toBe(true)
    expect(bear.plusOneCounters ?? 0).toBe(0)
    expect(ghave.plusOneCounters).toBe(1)
    expect(theirs.plusOneCounters).toBe(1)
    game.resolve()
    expect(game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Saproling')).toHaveLength(1)
    // The source itself may pay it.
    const again = game.activate('ghave', 0, { costCards: ['ghave'] })
    expect(again.ok, again.error).toBe(true)
    expect(ghave.plusOneCounters ?? 0).toBe(0)
  })

  it('taps the source and removes a counter (Bolrac-Clan Crusher)', () => {
    const game = table({})
    const crusher = game.put(0, 'Bolrac-Clan Crusher', 'crusher')
    game.put(0, 'Grizzly Bears', 'bear', { plusOneCounters: 2 })
    const target = game.put(1, 'Grizzly Bears', 'target')
    // No counter on the source: it can't pay with itself.
    expect(game.activate('crusher', 0, { target: 'target', costCards: ['crusher'] }).ok).toBe(false)
    const activated = game.activate('crusher', 0, { target: 'target', costCards: ['bear'] })
    expect(activated.ok, activated.error).toBe(true)
    expect(crusher.rotation).toBe(90)
    game.resolve()
    expect(game.seats[1].graveyardCards.map((card: any) => card.id)).toEqual(['target'])
  })
})

describe('Remove a counter from this creature', () => {
  it('removes its only kind of counter without a choice (Moonlit Lamenter)', () => {
    const game = table({ colorless: 2, white: 2 })
    const lamenter = game.put(0, 'Moonlit Lamenter', 'lamenter', { minusOneCounters: 1 })
    game.seats[0].mainDeck.push({ ...structuredClone(cards.get('Grizzly Bears')), id: 'drawn' })
    expect(game.toughness(lamenter)).toBe(4)
    const activated = game.activate('lamenter', 0)
    expect(activated.ok, activated.error).toBe(true)
    expect(lamenter.minusOneCounters ?? 0).toBe(0)
    expect(game.toughness(lamenter)).toBe(5)
    game.resolve()
    expect(game.seats[0].handCards.map((card: any) => card.id)).toEqual(['drawn'])
    // No counter left to remove.
    expect(game.activate('lamenter', 0).ok).toBe(false)
  })

  it('asks which kinds of counters to remove when it has several (Loch Mare)', () => {
    const game = table({ colorless: 3, blue: 1 })
    const mare = game.put(0, 'Loch Mare', 'mare', { minusOneCounters: 1, chargeCounters: 1 })
    const target = game.put(1, 'Grizzly Bears', 'target')
    expect(game.activate('mare', 1, { target: 'target' }).ok).toBe(false)
    expect(game.activate('mare', 1, { target: 'target', sourceCounters: { '-1/-1': 2 } }).ok).toBe(false)
    const activated = game.activate('mare', 1, { target: 'target', sourceCounters: { '-1/-1': 1, charge: 1 } })
    expect(activated.ok, activated.error).toBe(true)
    expect(mare.minusOneCounters ?? 0).toBe(0)
    expect(mare.chargeCounters ?? 0).toBe(0)
    game.resolve()
    expect(target.rotation).toBe(90)
  })

  it('needs two counters for "Remove two counters" (Gnarlbark Elm)', () => {
    const game = table({ colorless: 4, black: 2 })
    const elm = game.put(0, 'Gnarlbark Elm', 'elm', { minusOneCounters: 1 })
    const target = game.put(1, 'Grizzly Bears', 'target')
    expect(game.activate('elm', 0, { target: 'target' }).ok).toBe(false)
    elm.minusOneCounters = 2
    const activated = game.activate('elm', 0, { target: 'target' })
    expect(activated.ok, activated.error).toBe(true)
    expect(elm.minusOneCounters ?? 0).toBe(0)
    game.resolve()
    expect(game.seats[1].graveyardCards.map((card: any) => card.id)).toEqual(['target'])
  })
})
