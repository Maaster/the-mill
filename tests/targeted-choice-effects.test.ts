import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// TW1: Branch / FlipCoin / Clash lines with their own target, on real catalog
// cards: the target is declared on the stack and the branch reads it.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Epicenter', 'Rancid Earth', 'Grey Knight Paragon', 'Mountain', 'Forest', 'Grizzly Bears',
    'Archfiend of Despair'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId: number) =>
    ({ ...structuredClone(cards.get(name)), id, ownerSeatId, rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], attackers: [], blockers: [],
    continuousEffects: [], replacementEffects: [] }
  // A choice's answer: the option the test names (`wanted`), else the first offered.
  const wanted: { value?: string } = {}
  const resolve = () => {
    for (let guard = 0; guard < 20 && (state.stack.length || state.pendingKeywordChoice); guard += 1) {
      const choice = state.pendingKeywordChoice
      if (choice) {
        const values = (choice.decision?.options ?? []).map((option: any) => option.value)
        // An object choice ("choose a land to sacrifice") is answered with card ids.
        const answered: any = resolvePendingKeywordChoice(seats, state, choice.chooserSeatId,
          choice.decision?.type === 'chooseObjects' ? { cardIds: [choice.decision.options[0].id] }
            : { value: values.includes(wanted.value) ? wanted.value : values[0] })
        expect(answered.ok, answered.error).toBe(true)
        continue
      }
      const resolved: any = resolveTopOfStack(seats, state)
      expect(resolved.ok, resolved.error).toBe(true)
      const events = resolved.events ?? []
      if (events.length) queueTriggeredAbilities(seats, state, events, getBattlefieldTriggeredAbilities(seats, events, state))
    }
  }
  const put = (name: string, id: string, seatId: number) => {
    const card = copy(name, id, seatId)
    seats[seatId - 1].battlefieldCards.push(card)
    return card
  }
  const cast = (name: string, target: Record<string, unknown> = {}) => {
    const card = copy(name, `${name}-cast`, 1)
    seats[0].handCards.push(card)
    const result: any = castSpell(seats, state, 1, card.id, getCardSpellDefinition(card), target, getBattlefieldTriggeredAbilities, {})
    expect(result.ok, result.error).toBe(true)
    resolve()
  }
  const fillGraveyard = (count: number) => {
    seats[0].graveyardCards = Array.from({ length: count }, (_, index) => copy('Mountain', `gy-${index}`, 1))
  }
  const ids = (seatId: number) => seats[seatId - 1].battlefieldCards.map((card: any) => card.id).sort()
  return { seats, state, wanted, resolve, put, cast, fillGraveyard, ids }
}

describe('TW1: targeted Branch / FlipCoin / Clash lines', () => {
  it('Epicenter: the target player sacrifices a land; with threshold each player sacrifices all lands', () => {
    const game = table()
    game.put('Mountain', 'm1', 2)
    game.put('Forest', 'f1', 2)
    game.put('Mountain', 'mine', 1)
    game.cast('Epicenter', { targetSeatId: 2 })
    expect(game.ids(2)).toHaveLength(1)
    expect(game.ids(1)).toEqual(['mine'])
    const after = table()
    after.put('Mountain', 'm1', 2)
    after.put('Forest', 'f1', 2)
    after.put('Mountain', 'mine', 1)
    after.fillGraveyard(7)
    after.cast('Epicenter', { targetSeatId: 2 })
    expect(after.ids(2)).toEqual([])
    expect(after.ids(1)).toEqual([])
  })

  it('Rancid Earth: destroy the target land; with threshold also 1 damage to each creature and each player', () => {
    const game = table()
    game.put('Forest', 'land', 2)
    game.put('Grizzly Bears', 'bears', 2)
    game.cast('Rancid Earth', { targetCardId: 'land' })
    expect(game.ids(2)).toEqual(['bears'])
    expect(game.seats[1].lifeTotal).toBe(20)
    const after = table()
    after.put('Forest', 'land', 2)
    const bears = after.put('Grizzly Bears', 'bears', 2)
    after.fillGraveyard(7)
    after.cast('Rancid Earth', { targetCardId: 'land' })
    expect(after.ids(2)).toEqual(['bears'])
    expect(bears.damageMarked).toBe(1)
    expect(after.seats.map((seat: any) => seat.lifeTotal)).toEqual([19, 19])
  })

  it('Grey Knight Paragon: the target attacking Demon is exiled, another attacking creature destroyed', () => {
    for (const [target, zone] of [['demon', 'exileCards'], ['bears', 'graveyardCards']]) {
      const game = table()
      game.put('Archfiend of Despair', 'demon', 2)
      game.put('Grizzly Bears', 'bears', 2)
      Object.assign(game.state, { activeSeatId: 2, step: 'declareBlockers', prioritySeatId: 1,
        attackers: [{ cardId: 'demon', defenderSeatId: 1 }, { cardId: 'bears', defenderSeatId: 1 }] })
      game.wanted.value = target
      game.cast('Grey Knight Paragon')
      expect(game.ids(2)).toEqual(['bears', 'demon'].filter((id) => id !== target))
      expect(game.seats[1][zone].map((card: any) => card.id)).toContain(target)
    }
  })
})
