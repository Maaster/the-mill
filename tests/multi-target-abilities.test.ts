import { beforeAll, describe, expect, it } from 'vitest'
import { getBattlefieldTriggeredAbilities } from '../server/card-rules.mjs'
import { getCounterAmount } from '../server/rules-state/rules-counters.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolvePendingKeywordChoice, resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility, queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'
import { triggerTargetView } from './support/trigger-targets'

// Triggered and activated abilities with a target count ("up to two target
// creatures"): the effect happens once per chosen target.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Gavony Silversmith', 'Sea Drake', 'Ambush Wolf', 'Argothian Elder',
    'Font of Return', 'Grizzly Bears', 'Forest', 'Rooftop Percher'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId: number, extra: Record<string, unknown> = {}) =>
    ({ ...structuredClone(cards.get(name)), id, ownerSeatId, rotation: 0, damageMarked: 0, x: 0, y: 0,
      enteredTurnNumber: 0, ...extra })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 1, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }
  const enter = (id: string) => {
    const event = { type: 'permanent-entered', cardId: id, seatId: 1 }
    queueTriggeredAbilities(seats, state, [event], getBattlefieldTriggeredAbilities(seats, [event], state))
  }
  const activate = (id: string, targetCardIds?: string[], targetCardId?: string) => activateLandAbility(seats, state, 1, id, 0,
    targetCardId, ...Array(13).fill(undefined), targetCardIds)
  return { seats, state, copy, enter, activate }
}

function bears(game: ReturnType<typeof table>) {
  game.seats[0].battlefieldCards.push(game.copy('Grizzly Bears', 'mine', 1))
  game.seats[1].battlefieldCards.push(game.copy('Grizzly Bears', 'theirs', 2), game.copy('Grizzly Bears', 'third', 2))
}

describe('triggered abilities with a target count', () => {
  it('puts a counter on each chosen target (Gavony Silversmith)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Gavony Silversmith', 'smith', 1))
    bears(game)
    game.enter('smith')
    expect(triggerTargetView(game.state)).toMatchObject({ kind: 'triggerTargets', maxTargets: 2, minimumTargets: 0 })
    expect(resolvePendingKeywordChoice(game.seats, game.state, 1, { cardIds: ['mine', 'theirs', 'third'] }).ok).toBe(false)
    expect(resolvePendingKeywordChoice(game.seats, game.state, 1, { cardIds: ['mine', 'theirs'] }).ok).toBe(true)
    expect(game.state.stack.at(-1).targets.map((target: any) => target.cardId)).toEqual(['mine', 'theirs'])
    expect(resolveTopOfStack(game.seats, game.state).ok).toBe(true)
    const counters = (id: string) => getCounterAmount(game.seats.flatMap((seat) => seat.battlefieldCards)
      .find((card) => card.id === id), '+1/+1')
    expect(['mine', 'theirs', 'third'].map(counters)).toEqual([1, 1, 0])
  })

  it('may choose no targets (Gavony Silversmith)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Gavony Silversmith', 'smith', 1))
    bears(game)
    game.enter('smith')
    expect(resolvePendingKeywordChoice(game.seats, game.state, 1, { cardIds: [] }).ok).toBe(true)
    expect(resolveTopOfStack(game.seats, game.state).ok).toBe(true)
    expect(getCounterAmount(game.seats[0].battlefieldCards.find((card: any) => card.id === 'mine'), '+1/+1')).toBe(0)
  })

  it('still affects the target that stays legal (Gavony Silversmith)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Gavony Silversmith', 'smith', 1))
    bears(game)
    game.enter('smith')
    resolvePendingKeywordChoice(game.seats, game.state, 1, { cardIds: ['mine', 'theirs'] })
    game.seats[1].battlefieldCards = game.seats[1].battlefieldCards.filter((card: any) => card.id !== 'theirs')
    expect(resolveTopOfStack(game.seats, game.state).ok).toBe(true)
    expect(getCounterAmount(game.seats[0].battlefieldCards.find((card: any) => card.id === 'mine'), '+1/+1')).toBe(1)
  })

  it('needs enough legal targets for an exact count (Sea Drake)', () => {
    const short = table()
    short.seats[0].battlefieldCards.push(short.copy('Sea Drake', 'drake', 1), short.copy('Forest', 'land-1', 1))
    short.seats[1].battlefieldCards.push(short.copy('Forest', 'other-land', 2))
    short.enter('drake')
    expect(short.state.pendingKeywordChoice).toBeNull()
    expect(resolveTopOfStack(short.seats, short.state).ok).toBe(true)
    expect(short.seats[0].battlefieldCards.map((card: any) => card.id)).toContain('land-1')

    const enough = table()
    enough.seats[0].battlefieldCards.push(enough.copy('Sea Drake', 'drake', 1), enough.copy('Forest', 'land-1', 1),
      enough.copy('Forest', 'land-2', 1), enough.copy('Forest', 'land-3', 1))
    enough.enter('drake')
    expect(resolvePendingKeywordChoice(enough.seats, enough.state, 1, { cardIds: ['land-1'] }).ok).toBe(false)
    expect(resolvePendingKeywordChoice(enough.seats, enough.state, 1, { cardIds: ['land-1', 'land-2'] }).ok).toBe(true)
    expect(resolveTopOfStack(enough.seats, enough.state).ok).toBe(true)
    expect(enough.seats[0].handCards.map((card: any) => card.id).sort()).toEqual(['land-1', 'land-2'])
  })

  it('gains life once, however many targets it chose (Rooftop Percher)', () => {
    for (const chosen of [['dead-1', 'dead-2'], []]) {
      const game = table()
      game.seats[0].battlefieldCards.push(game.copy('Rooftop Percher', 'percher', 1))
      game.seats[1].graveyardCards.push(game.copy('Grizzly Bears', 'dead-1', 2), game.copy('Forest', 'dead-2', 2))
      game.enter('percher')
      expect(resolvePendingKeywordChoice(game.seats, game.state, 1, { cardIds: chosen }).ok).toBe(true)
      expect(resolveTopOfStack(game.seats, game.state).ok).toBe(true)
      expect(game.seats[0].lifeTotal).toBe(23)
      expect(game.seats[1].exileCards.map((card: any) => card.id).sort()).toEqual(chosen)
    }
  })

  it('chooses from graveyards (Ambush Wolf)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Ambush Wolf', 'wolf', 1))
    game.seats[1].graveyardCards.push(game.copy('Grizzly Bears', 'dead', 2), game.copy('Forest', 'dead-land', 2))
    game.enter('wolf')
    expect(resolvePendingKeywordChoice(game.seats, game.state, 1, { cardIds: ['dead'] }).ok).toBe(true)
    expect(resolveTopOfStack(game.seats, game.state).ok).toBe(true)
    expect(game.seats[1].exileCards.map((card: any) => card.id)).toEqual(['dead'])
    expect(game.seats[1].graveyardCards.map((card: any) => card.id)).toEqual(['dead-land'])
  })
})

describe('activated abilities with a target count', () => {
  it('untaps exactly two target lands (Argothian Elder)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Argothian Elder', 'elder', 1),
      game.copy('Forest', 'land-1', 1, { rotation: 90 }), game.copy('Forest', 'land-2', 1, { rotation: 90 }))
    expect(game.activate('elder', ['land-1']).ok).toBe(false)
    expect(game.activate('elder', ['land-1', 'land-1']).ok).toBe(false)
    expect(game.activate('elder', undefined, 'land-1').ok).toBe(false)
    expect(game.seats[0].battlefieldCards[0].rotation).toBe(0)
    const response = game.activate('elder', ['land-1', 'land-2'])
    expect(response.ok, response.error).toBe(true)
    expect(game.state.stack.at(-1).targets.map((target: any) => target.cardId)).toEqual(['land-1', 'land-2'])
    expect(resolveTopOfStack(game.seats, game.state).ok).toBe(true)
    expect(game.seats[0].battlefieldCards.slice(1).map((card: any) => card.rotation)).toEqual([0, 0])
  })

  it('returns each chosen graveyard card, or none (Font of Return)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Font of Return', 'font', 1))
    game.seats[0].graveyardCards.push(game.copy('Grizzly Bears', 'dead-1', 1), game.copy('Grizzly Bears', 'dead-2', 1),
      game.copy('Forest', 'dead-land', 1))
    expect(game.activate('font', ['dead-land']).ok).toBe(false)
    const response = game.activate('font', ['dead-1', 'dead-2'])
    expect(response.ok, response.error).toBe(true)
    expect(resolveTopOfStack(game.seats, game.state).ok).toBe(true)
    expect(game.seats[0].handCards.map((card: any) => card.id).sort()).toEqual(['dead-1', 'dead-2'])

    const none = table()
    none.seats[0].battlefieldCards.push(none.copy('Font of Return', 'font', 1))
    none.seats[0].graveyardCards.push(none.copy('Grizzly Bears', 'dead-1', 1))
    expect(none.activate('font', []).ok).toBe(true)
    expect(resolveTopOfStack(none.seats, none.state).ok).toBe(true)
    expect(none.seats[0].handCards).toEqual([])
  })
})
