import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition, getCardSpellSummary } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolvePendingKeywordChoice, resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// EB1: "up to N target ..." (or "two target ...") inside a mode of a modal
// spell or trigger. The mode's targets are chosen as a list with the mode
// (601.2b-c); the effect happens once for each target.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Ebony Charm', 'Read the Tides', "Ghoulcaller's Chant", 'Heritage Reclamation',
    'Qutrub Forayer', 'Kami of Restless Shadows', 'Grizzly Bears', 'Forest', 'Gravecrawler', 'Island'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId: number) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2, 3].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [copy('Grizzly Bears', `bears-${id}`, id)],
    graveyardCards: [copy('Grizzly Bears', `dead-a-${id}`, id), copy('Grizzly Bears', `dead-b-${id}`, id),
      copy('Forest', `forest-${id}`, id)],
    exileCards: [], mainDeck: [copy('Island', `deck-${id}`, id), copy('Island', `deck-b-${id}`, id)],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const resolve = () => {
    while (state.stack.length > 0 && !state.pendingKeywordChoice) {
      const resolved: any = resolveTopOfStack(seats, state)
      expect(resolved.ok, resolved.error).toBe(true)
    }
  }
  const ids = (seat: any, zone = 'graveyardCards') => seat[zone].map((card: any) => card.id)
  const spell = (name: string) => {
    const card = copy(name, 'spell', 1)
    seats[0].handCards.push(card)
    return (modeIndexes: number[], modeTargets: Record<number, unknown> = {}) => castSpell(seats, state, 1, card.id,
      getCardSpellDefinition(card), {}, getBattlefieldTriggeredAbilities, { modeIndexes, modeTargets }) as any
  }
  const choose = (answer: Record<string, unknown>) => resolvePendingKeywordChoice(seats, state, 1, answer) as any
  return { seats, state, copy, resolve, ids, spell, choose }
}

describe('counted targets in a mode', () => {
  it('exiles up to three target cards from a single graveyard (Ebony Charm)', () => {
    const game = table()
    const cast = game.spell('Ebony Charm')
    expect(cast([1], { 1: { targetCardIds: ['dead-a-2', 'dead-a-3'] } }))
      .toMatchObject({ ok: false, error: "Choose targets from a single player's cards." })
    expect(cast([1], { 1: { targetCardIds: ['dead-a-2', 'dead-b-2', 'forest-2', 'dead-a-1'] } }).ok).toBe(false)
    // One target, not a list: refused.
    expect(cast([1], { 1: { targetCardId: 'dead-a-2' } }).ok).toBe(false)
    const response = cast([1], { 1: { targetCardIds: ['dead-a-2', 'forest-2', 'dead-b-2'] } })
    expect(response.ok, response.error).toBe(true)
    expect(game.state.stack.at(-1).targets.map((target: any) => target.cardId)).toEqual(['dead-a-2', 'forest-2', 'dead-b-2'])
    game.resolve()
    expect(game.ids(game.seats[1])).toEqual([])
    expect(game.ids(game.seats[1], 'exileCards').sort()).toEqual(['dead-a-2', 'dead-b-2', 'forest-2'])
    expect(game.ids(game.seats[2])).toEqual(['dead-a-3', 'dead-b-3', 'forest-3'])
  })

  it('may choose no target at all for "up to" (Ebony Charm)', () => {
    const game = table()
    const cast = game.spell('Ebony Charm')
    const response = cast([1], { 1: { targetCardIds: [] } })
    expect(response.ok, response.error).toBe(true)
    game.resolve()
    expect(game.seats.map((seat: any) => seat.exileCards.length)).toEqual([0, 0, 0])
    expect(game.ids(game.seats[0])).toContain('spell')
  })

  it("returns up to two target creatures to their owners' hands, and not three (Read the Tides)", () => {
    const game = table()
    const cast = game.spell('Read the Tides')
    expect(getCardSpellSummary(game.seats[0].handCards[0]).modes[1].targetCount).toEqual({ min: 0, max: 2 })
    expect(cast([1], { 1: { targetCardIds: ['bears-1', 'bears-2', 'bears-3'] } }).ok).toBe(false)
    expect(cast([1], { 1: { targetCardIds: ['dead-a-2'] } }).ok).toBe(false)
    const response = cast([1], { 1: { targetCardIds: ['bears-2', 'bears-3'] } })
    expect(response.ok, response.error).toBe(true)
    game.resolve()
    expect(game.ids(game.seats[1], 'handCards')).toEqual(['bears-2'])
    expect(game.ids(game.seats[2], 'handCards')).toEqual(['bears-3'])
    expect(game.ids(game.seats[0], 'battlefieldCards')).toEqual(['bears-1'])
  })

  it('still affects the remaining target when the other became illegal (Read the Tides)', () => {
    const game = table()
    const cast = game.spell('Read the Tides')
    expect(cast([1], { 1: { targetCardIds: ['bears-2', 'bears-3'] } }).ok).toBe(true)
    // One target leaves the battlefield before the spell resolves.
    game.seats[2].graveyardCards.push(game.seats[2].battlefieldCards.pop())
    game.resolve()
    expect(game.ids(game.seats[1], 'handCards')).toEqual(['bears-2'])
    expect(game.ids(game.seats[2], 'handCards')).toEqual([])
  })

  it("needs exactly two target Zombie cards from your graveyard (Ghoulcaller's Chant)", () => {
    const game = table()
    game.seats[0].graveyardCards.push(game.copy('Gravecrawler', 'zombie-a', 1), game.copy('Gravecrawler', 'zombie-b', 1))
    game.seats[1].graveyardCards.push(game.copy('Gravecrawler', 'their-zombie', 2))
    const cast = game.spell("Ghoulcaller's Chant")
    expect(cast([1], { 1: { targetCardIds: ['zombie-a'] } }).ok).toBe(false)
    expect(cast([1], { 1: { targetCardIds: ['zombie-a', 'their-zombie'] } }).ok).toBe(false)
    expect(cast([1], { 1: { targetCardIds: ['zombie-a', 'dead-a-1'] } }).ok).toBe(false)
    const response = cast([1], { 1: { targetCardIds: ['zombie-a', 'zombie-b'] } })
    expect(response.ok, response.error).toBe(true)
    game.resolve()
    expect(game.ids(game.seats[0], 'handCards').sort()).toEqual(['zombie-a', 'zombie-b'])
  })

  it('draws a card whether or not a card was exiled (Heritage Reclamation)', () => {
    const exile = table()
    const cast = exile.spell('Heritage Reclamation')
    expect(cast([2], { 2: { targetCardIds: ['dead-a-1', 'dead-b-1'] } }).ok).toBe(false)
    expect(cast([2], { 2: { targetCardIds: ['forest-3'] } }).ok).toBe(true)
    exile.resolve()
    expect(exile.ids(exile.seats[2], 'exileCards')).toEqual(['forest-3'])
    expect(exile.seats[0].handCards).toHaveLength(1)

    const none = table()
    expect(none.spell('Heritage Reclamation')([2]).ok).toBe(true)
    none.resolve()
    expect(none.seats.map((seat: any) => seat.exileCards.length)).toEqual([0, 0, 0])
    expect(none.seats[0].handCards).toHaveLength(1)
  })
})

describe('counted targets in a modal trigger', () => {
  it('exiles up to two target cards from a single graveyard after the mode is chosen (Qutrub Forayer)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Qutrub Forayer', 'forayer', 1))
    const event = { type: 'permanent-entered', cardId: 'forayer', seatId: 1 }
    queueTriggeredAbilities(game.seats, game.state, [event], getBattlefieldTriggeredAbilities(game.seats, [event], game.state))
    // No creature was dealt damage this turn: only the exile mode can be
    // chosen, so it is chosen without asking; its targets are asked next.
    expect(game.state.pendingKeywordChoice?.decision).toMatchObject({ type: 'chooseObjects', sameSeat: true, max: 2 })
    expect(game.choose({ cardIds: ['dead-a-2', 'dead-a-3'] }).ok).toBe(false)
    const answered = game.choose({ cardIds: ['dead-a-2', 'forest-2'] })
    expect(answered.ok, answered.error).toBe(true)
    game.resolve()
    expect(game.ids(game.seats[1])).toEqual(['dead-b-2'])
    expect(game.ids(game.seats[1], 'exileCards').sort()).toEqual(['dead-a-2', 'forest-2'])
  })

  it('offers "up to one target" even with no legal target, and then does nothing (Kami of Restless Shadows)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Kami of Restless Shadows', 'kami', 1))
    const event = { type: 'permanent-entered', cardId: 'kami', seatId: 1 }
    queueTriggeredAbilities(game.seats, game.state, [event], getBattlefieldTriggeredAbilities(game.seats, [event], game.state))
    const options = game.state.pendingKeywordChoice?.decision?.options?.map((option: any) => option.name ?? option.label)
    expect(options).toHaveLength(2)
    expect(options[0]).toContain('Ninja or Rogue')
    expect(game.choose({ cardIds: ['0'] }).ok).toBe(true)
    game.resolve()
    expect(game.state.stack).toHaveLength(0)
    expect(game.ids(game.seats[0], 'handCards')).toEqual([])
    expect(game.ids(game.seats[0])).toEqual(['dead-a-1', 'dead-b-1', 'forest-1'])
  })
})
