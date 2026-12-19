import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// SN8: Bargain (702.166) with "This spell costs {N} less to cast if it's
// bargained" (Johann's Stopgap, Hamlet Glutton): the reduction applies only
// when an artifact, enchantment or token is sacrificed as the spell is cast.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(["Johann's Stopgap", 'Hamlet Glutton', 'Mind Stone', 'Grizzly Bears'])
})

function table(mana: Record<string, number>) {
  const copy = (name: string, id: string, ownerSeatId: number) =>
    ({ ...structuredClone(cards.get(name)), id, ownerSeatId, rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: [1, 2, 3].map((index) => copy('Grizzly Bears', `library-${id}-${index}`, id)),
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0, ...(id === 1 ? mana : {}) } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 3, step: 'precombatMain', activeSeatId: 1,
    prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const put = (seatId: number, name: string, id: string) => {
    const permanent = copy(name, id, seatId)
    seats[seatId - 1].battlefieldCards.push(permanent)
    return permanent
  }
  const cast = (name: string, targets: object, choices: object) => {
    const spell = copy(name, `spell-${name}`, 1)
    seats[0].handCards.push(spell)
    return castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), targets, getBattlefieldTriggeredAbilities, choices) as any
  }
  const resolve = () => {
    while (state.stack.length) expect((resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities) as any).ok).toBe(true)
  }
  return { seats, state, put, cast, resolve }
}

describe('Bargain cost reductions', () => {
  it("costs {2} less when bargained, and not otherwise (Johann's Stopgap)", () => {
    const unbargained = table({ blue: 1, colorless: 1 })
    unbargained.put(1, 'Mind Stone', 'stone')
    unbargained.put(2, 'Grizzly Bears', 'bears')
    const refused = unbargained.cast("Johann's Stopgap", { targetCardId: 'bears' }, {})
    expect(refused.ok).toBe(false)
    expect(refused.error).toMatch(/enough mana/)

    const game = table({ blue: 1, colorless: 1 })
    game.put(1, 'Mind Stone', 'stone')
    game.put(2, 'Grizzly Bears', 'bears')
    const response = game.cast("Johann's Stopgap", { targetCardId: 'bears' }, { bargainSacrificeCardId: 'stone' })
    expect(response.ok, response.error).toBe(true)
    game.resolve()
    expect(game.seats[0].graveyardCards.map((card: any) => card.id)).toContain('stone')
    expect(game.seats[1].handCards.map((card: any) => card.id)).toContain('bears')
    expect(game.seats[0].handCards).toHaveLength(1)
    expect(game.seats[0].manaCounters).toMatchObject({ blue: 0, colorless: 0 })
  })

  it('casts Hamlet Glutton for {3}{G}{G} when bargained', () => {
    const game = table({ green: 2, colorless: 3 })
    game.put(1, 'Mind Stone', 'stone')
    const response = game.cast('Hamlet Glutton', {}, { bargainSacrificeCardId: 'stone' })
    expect(response.ok, response.error).toBe(true)
    game.resolve()
    expect(game.seats[0].battlefieldCards.map((card: any) => card.id)).toContain('spell-Hamlet Glutton')
    expect(game.seats[0].lifeTotal).toBe(23)
  })
})
