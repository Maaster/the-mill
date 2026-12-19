import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// CK2: "Choose a card type" (a permanent type, creature or land) read by the
// steps after it, and a creature type read by library dig effects, via native
// card definitions.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Creeping Renaissance', 'Vigean Intuition', 'Winding Way', 'Bloodline Shaman',
    'Riptide Shapeshifter', 'Llanowar Elves', 'Grizzly Bears', 'Forest', 'Ornithopter', 'Shock', 'Elvish Mystic'])
})

function table(library: string[] = []) {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: id === 1 ? library.map((name, index) => copy(name, `library-${index}`)) : [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  // Resolve the top of the stack, answering the type choice with `value`.
  const resolve = (value: string) => {
    const asked: any[] = []
    let result: any = resolveTopOfStack(seats, state)
    while (state.pendingKeywordChoice) {
      const choice = state.pendingKeywordChoice
      const decision = choice.decision ?? choice
      asked.push(decision)
      result = resolvePendingKeywordChoice(seats, state, decision.chooserSeatId ?? choice.chooserSeatId, { value })
    }
    expect(result.ok, result.error).toBe(true)
    return asked
  }
  const cast = (name: string, value: string) => {
    const spell = copy(name, 'spell')
    seats[0].handCards.push(spell)
    const response: any = castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), {}, getBattlefieldTriggeredAbilities)
    expect(response.ok, response.error).toBe(true)
    return resolve(value)
  }
  const ids = (zone: any[]) => zone.map((entry: any) => entry.id).sort()
  return { seats, state, copy, resolve, cast, ids }
}

describe('effects on a chosen card type', () => {
  it('returns every card of the chosen permanent type from your graveyard (Creeping Renaissance)', () => {
    const game = table()
    game.seats[0].graveyardCards.push(game.copy('Grizzly Bears', 'bears'), game.copy('Llanowar Elves', 'elves'),
      game.copy('Forest', 'forest'), game.copy('Shock', 'shock'))
    game.seats[1].graveyardCards.push(game.copy('Grizzly Bears', 'their-bears', 2))
    const asked = game.cast('Creeping Renaissance', 'Creature')
    expect(asked[0].options.map((option: any) => option.value))
      .toEqual(['Artifact', 'Battle', 'Creature', 'Enchantment', 'Land', 'Planeswalker'])
    expect(game.ids(game.seats[0].handCards)).toEqual(['bears', 'elves'])
    expect(game.ids(game.seats[0].graveyardCards)).toEqual(['forest', 'shock', 'spell'])
    expect(game.ids(game.seats[1].graveyardCards)).toEqual(['their-bears'])
  })

  it('puts the revealed cards of the chosen type into your hand, the rest into your graveyard (Vigean Intuition)', () => {
    // The top of the library is the end of the list.
    const game = table(['Grizzly Bears', 'Forest', 'Shock', 'Ornithopter', 'Forest'])
    const asked = game.cast('Vigean Intuition', 'Land')
    expect(asked[0].options).toHaveLength(9)
    expect(game.ids(game.seats[0].handCards)).toEqual(['library-1', 'library-4'])
    expect(game.ids(game.seats[0].graveyardCards)).toEqual(['library-2', 'library-3', 'spell'])
    expect(game.ids(game.seats[0].mainDeck)).toEqual(['library-0'])
  })

  it('offers only creature or land (Winding Way)', () => {
    const game = table(['Forest', 'Ornithopter', 'Shock', 'Grizzly Bears'])
    const asked = game.cast('Winding Way', 'Creature')
    expect(asked[0].options.map((option: any) => option.value)).toEqual(['Creature', 'Land'])
    expect(game.ids(game.seats[0].handCards)).toEqual(['library-1', 'library-3'])
    expect(game.ids(game.seats[0].graveyardCards)).toEqual(['library-0', 'library-2', 'spell'])
  })

  it('takes the top card only if it is a creature card of the chosen type (Bloodline Shaman)', () => {
    const hit = table(['Forest', 'Llanowar Elves'])
    hit.seats[0].battlefieldCards.push(hit.copy('Bloodline Shaman', 'shaman'))
    expect((activateLandAbility(hit.seats, hit.state, 1, 'shaman', 0) as any).ok).toBe(true)
    hit.resolve('Elf')
    expect(hit.ids(hit.seats[0].handCards)).toEqual(['library-1'])
    const miss = table(['Forest', 'Grizzly Bears'])
    miss.seats[0].battlefieldCards.push(miss.copy('Bloodline Shaman', 'shaman'))
    expect((activateLandAbility(miss.seats, miss.state, 1, 'shaman', 0) as any).ok).toBe(true)
    miss.resolve('Elf')
    expect(miss.seats[0].handCards).toEqual([])
    expect(miss.ids(miss.seats[0].graveyardCards)).toEqual(['library-1'])
  })

  it('reveals until a creature card of the chosen type and puts it onto the battlefield (Riptide Shapeshifter)', () => {
    const game = table(['Shock', 'Elvish Mystic', 'Grizzly Bears', 'Forest'])
    game.seats[0].battlefieldCards.push(game.copy('Riptide Shapeshifter', 'shapeshifter'))
    expect((activateLandAbility(game.seats, game.state, 1, 'shapeshifter', 0) as any).ok).toBe(true)
    game.resolve('Elf')
    // Forest and Grizzly Bears are revealed first; the cards under the Elf stay.
    expect(game.ids(game.seats[0].battlefieldCards)).toEqual(['library-1'])
    expect(game.ids(game.seats[0].mainDeck)).toEqual(['library-0', 'library-2', 'library-3'])
    expect(game.ids(game.seats[0].graveyardCards)).toEqual(['shapeshifter'])
  })
})
