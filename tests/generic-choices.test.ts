import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// PC3: "<a> or <b>" chosen by a player as the spell or ability resolves
// (generic choice), then only the chosen part happens.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Essence Filter', 'Tireless Provisioner', 'Vision of Love', 'Pacifism',
    'Glorious Anthem', 'Rancor', 'Island', 'Forest'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: [1, 2, 3, 4].map((index) => copy('Island', `deck-${id}-${index}`, id)),
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const cast = (name: string) => {
    const spell = copy(name, 'spell')
    seats[0].handCards.push(spell)
    const response: any = castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), {}, getBattlefieldTriggeredAbilities)
    expect(response.ok, response.error).toBe(true)
    const resolved: any = resolveTopOfStack(seats, state)
    expect(resolved.ok, resolved.error).toBe(true)
  }
  const answer = (seatId: number, value: string) => {
    const response: any = resolvePendingKeywordChoice(seats, state, seatId, { value })
    expect(response.ok, response.error).toBe(true)
  }
  const ids = (zone: any[]) => zone.map((card) => card.id)
  return { seats, state, copy, cast, answer, ids }
}

describe('a choice made as it resolves', () => {
  it('destroys only nonwhite enchantments when that is chosen (Essence Filter)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Glorious Anthem', 'anthem'), game.copy('Rancor', 'rancor'))
    game.seats[1].battlefieldCards.push(game.copy('Pacifism', 'pacifism', 2))
    game.cast('Essence Filter')
    const decision = game.state.pendingKeywordChoice.decision
    expect(decision).toMatchObject({ type: 'chooseOption', chooserSeatId: 1 })
    expect(decision.options.map((option: any) => option.label))
      .toEqual(['Destroy all enchantments.', 'Destroy all nonwhite enchantments.'])
    // The opponent can't answer for the caster.
    expect(resolvePendingKeywordChoice(game.seats, game.state, 2, { value: 'choice1' }).ok).toBe(false)
    game.answer(1, 'choice2')
    expect(game.ids(game.seats[0].battlefieldCards)).toEqual(['anthem'])
    expect(game.ids(game.seats[1].battlefieldCards)).toEqual(['pacifism'])
    expect(game.ids(game.seats[0].graveyardCards)).toContain('rancor')
  })

  it('destroys every enchantment when that is chosen (Essence Filter)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Glorious Anthem', 'anthem'), game.copy('Rancor', 'rancor'))
    game.seats[1].battlefieldCards.push(game.copy('Pacifism', 'pacifism', 2))
    game.cast('Essence Filter')
    game.answer(1, 'choice1')
    expect(game.seats[0].battlefieldCards).toHaveLength(0)
    expect(game.seats[1].battlefieldCards).toHaveLength(0)
  })

  it('creates the token you choose on landfall (Tireless Provisioner)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Tireless Provisioner', 'provisioner'), game.copy('Forest', 'forest'))
    const event = { type: 'permanent-entered', cardId: 'forest', seatId: 1, typeLine: 'Basic Land — Forest' }
    expect(queueTriggeredAbilities(game.seats, game.state, [event],
      getBattlefieldTriggeredAbilities(game.seats, [event], game.state))).toBe(1)
    expect(resolveTopOfStack(game.seats, game.state).ok).toBe(true)
    expect(game.state.pendingKeywordChoice.decision.options.map((option: any) => option.label)).toEqual(['Food', 'Treasure'])
    game.answer(1, 'choice2')
    const tokens = game.seats[0].battlefieldCards.filter((card: any) => card.isToken)
    expect(tokens.map((token: any) => token.name)).toEqual(['Treasure'])
  })

  it('draws two cards after the chosen discard, and nothing when you decline (Vision of Love)', () => {
    const game = table()
    game.seats[0].handCards.push(game.copy('Forest', 'hand-forest'))
    game.cast('Vision of Love')
    game.answer(1, 'choice2')
    expect(game.state.pendingKeywordChoice.decision).toMatchObject({ type: 'chooseOption', chooserSeatId: 1,
      options: [{ value: 'hand-forest' }, { value: 'decline' }] })
    game.answer(1, 'hand-forest')
    expect(game.ids(game.seats[0].graveyardCards)).toContain('hand-forest')
    expect(game.ids(game.seats[0].handCards)).toEqual(['deck-1-4', 'deck-1-3'])

    const declined = table()
    declined.cast('Vision of Love')
    // No artifact to sacrifice: choosing it does nothing.
    declined.answer(1, 'choice1')
    expect(declined.seats[0].handCards).toHaveLength(0)
    expect(declined.state.pendingKeywordChoice ?? null).toBeNull()
  })
})
