import { beforeAll, describe, expect, it } from 'vitest'
// Loads the effect engine, which registers the object-filter matcher.
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// Object filters with a further card type or a creature type as a qualifier:
// "artifact creatures", "other Warrior creatures you control" (TQ1).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Chief of the Edge', 'Chief of the Scale', 'Tempered Steel', 'Ornithopter',
    'Grizzly Bears', 'Magnetic Flux'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId: number) =>
    ({ ...structuredClone(cards.get(name)), id, ownerSeatId, rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const put = (seatId: number, name: string, id: string) => {
    const card = copy(name, id, seatId)
    seats[seatId - 1].battlefieldCards.push(card)
    return card
  }
  const view = (card: any) => {
    refreshBattlefieldRuleEffects(seats, state)
    return deriveCardCharacteristics(card, state.continuousEffects ?? [], seats, state)
  }
  const stats = (card: any) => { const derived = view(card); return [derived.power, derived.toughness] }
  return { seats, state, copy, put, view, stats }
}

describe('type qualifiers in object filters', () => {
  it('other Warrior creatures you control get the bonus, not the lord, not other creatures (Chief of the Edge, Chief of the Scale)', () => {
    const game = table()
    const edge = game.put(1, 'Chief of the Edge', 'edge')
    const scale = game.put(1, 'Chief of the Scale', 'scale')
    const bear = game.put(1, 'Grizzly Bears', 'bear')
    const theirs = game.put(2, 'Chief of the Scale', 'their-scale')
    expect(game.stats(edge)).toEqual([3, 3])
    expect(game.stats(scale)).toEqual([3, 3])
    expect(game.stats(bear)).toEqual([2, 2])
    expect(game.stats(theirs)).toEqual([2, 3])
  })

  it('artifact creatures you control get +2/+2, other creatures do not (Tempered Steel)', () => {
    const game = table()
    game.put(1, 'Tempered Steel', 'steel')
    const thopter = game.put(1, 'Ornithopter', 'thopter')
    const bear = game.put(1, 'Grizzly Bears', 'bear')
    const theirs = game.put(2, 'Ornithopter', 'their-thopter')
    expect(game.stats(thopter)).toEqual([2, 4])
    expect(game.stats(bear)).toEqual([2, 2])
    expect(game.stats(theirs)).toEqual([0, 2])
  })

  it('artifact creatures you control gain flying until end of turn (Magnetic Flux)', () => {
    const game = table()
    const thopter = game.put(1, 'Ornithopter', 'thopter')
    const bear = game.put(1, 'Grizzly Bears', 'bear')
    // Ornithopter already flies; strip it to see the grant.
    thopter.keywords = []
    thopter.oracleText = ''
    expect(game.view(thopter).keywords ?? []).not.toContain('Flying')
    const flux = game.copy('Magnetic Flux', 'flux', 1)
    game.seats[0].handCards.push(flux)
    const result: any = castSpell(game.seats, game.state, 1, 'flux', getCardSpellDefinition(flux), {},
      getBattlefieldTriggeredAbilities, {})
    expect(result.ok, result.error).toBe(true)
    while (game.state.stack.length) expect(resolveTopOfStack(game.seats, game.state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(game.view(thopter).keywords).toContain('Flying')
    expect(game.view(bear).keywords ?? []).not.toContain('Flying')
  })
})
