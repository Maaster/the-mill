import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// UC1: "<effect> unless you sacrifice / return / discard ... / pay N life", and
// "you may discard a card. If you do, ...": you choose whether to pay.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Plant Elemental', 'Carnophage', 'Tweeze', 'Forest', 'Grizzly Bears'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: Array.from({ length: 4 }, (_, index) => copy('Forest', `deck-${id}-${index}`, id)),
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const trigger = (event: any) => {
    queueTriggeredAbilities(seats, state, [event], getBattlefieldTriggeredAbilities(seats, [event], state))
    return resolveTopOfStack(seats, state) as any
  }
  return { seats, state, copy, trigger }
}

describe('unless costs paid by choice', () => {
  it('keeps the creature when you sacrifice a Forest (Plant Elemental)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Plant Elemental', 'plant'), game.copy('Forest', 'forest'))
    expect(game.trigger({ type: 'permanent-entered', cardId: 'plant', seatId: 1 })).toMatchObject({ ok: true, pendingKeywordChoice: true })
    expect(resolvePendingKeywordChoice(game.seats, game.state, 1, { cardIds: ['forest'] }).ok).toBe(true)
    expect(game.seats[0].battlefieldCards.map((card: any) => card.id)).toEqual(['plant'])
  })

  it('sacrifices the creature when you decline (Plant Elemental)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Plant Elemental', 'plant'), game.copy('Forest', 'forest'))
    expect(game.trigger({ type: 'permanent-entered', cardId: 'plant', seatId: 1 })).toMatchObject({ ok: true, pendingKeywordChoice: true })
    expect(resolvePendingKeywordChoice(game.seats, game.state, 1, { cardIds: [] }).ok).toBe(true)
    expect(game.seats[0].battlefieldCards.map((card: any) => card.id)).toEqual(['forest'])
  })

  it('taps it unless you pay 1 life (Carnophage)', () => {
    const paying = table()
    const carnophage = paying.copy('Carnophage', 'carnophage')
    paying.seats[0].battlefieldCards.push(carnophage)
    expect(paying.trigger({ type: 'upkeep-begins', cardId: 'carnophage', seatId: 1 })).toMatchObject({ ok: true, pendingKeywordChoice: true })
    expect(resolvePendingKeywordChoice(paying.seats, paying.state, 1, { value: 'yes' }).ok).toBe(true)
    expect([paying.seats[0].lifeTotal, carnophage.rotation]).toEqual([19, 0])
    const declining = table()
    const other = declining.copy('Carnophage', 'carnophage')
    declining.seats[0].battlefieldCards.push(other)
    declining.trigger({ type: 'upkeep-begins', cardId: 'carnophage', seatId: 1 })
    expect(resolvePendingKeywordChoice(declining.seats, declining.state, 1, { value: 'no' }).ok).toBe(true)
    expect([declining.seats[0].lifeTotal, other.rotation]).toEqual([20, 90])
  })

  it('draws only if you discard (Tweeze)', () => {
    const game = table()
    game.seats[0].handCards.push(game.copy('Forest', 'hand-forest'))
    const spell = game.copy('Tweeze', 'tweeze')
    game.seats[0].handCards.push(spell)
    const cast: any = castSpell(game.seats, game.state, 1, spell.id, getCardSpellDefinition(spell), { targetSeatId: 2 })
    expect(cast.ok, cast.error).toBe(true)
    expect(resolveTopOfStack(game.seats, game.state)).toMatchObject({ ok: true, pendingKeywordChoice: true })
    // The optional discard offers the cards and "Decline".
    expect(game.state.pendingKeywordChoice.decision.options.map((option: any) => option.value)).toEqual(['hand-forest', 'decline'])
    const answered: any = resolvePendingKeywordChoice(game.seats, game.state, 1, { value: 'hand-forest' })
    expect(answered.ok, answered.error).toBe(true)
    expect(game.seats[1].lifeTotal).toBe(17)
    expect(game.seats[0].graveyardCards.map((card: any) => card.id)).toContain('hand-forest')
    expect(game.seats[0].handCards).toHaveLength(1)
  })
})
