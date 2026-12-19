import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { deriveCardCharacteristics, isCreature } from '../server/rules-characteristics.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// AA1: "All <permanents> become / have base ... / lose <keyword> until end of
// turn": every permanent the filter matches as the spell resolves.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Flatline', 'Spectacular Pileup', 'Natural Affinity', 'Hill Giant', 'Grizzly Bears',
    'Darksteel Myr', 'Forest'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const cast = (name: string) => {
    const spell = copy(name, `spell-${name}`)
    seats[0].handCards.push(spell)
    const response: any = castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), {})
    expect(response.ok, response.error).toBe(true)
    while (state.stack.length > 0) expect(resolveTopOfStack(seats, state).ok).toBe(true)
  }
  const characteristics = (card: any) => deriveCardCharacteristics(card, state.continuousEffects, seats, state)
  return { seats, state, copy, cast, characteristics }
}

describe('effects on all matching permanents', () => {
  it('gives opponents\' creatures base 0/1, not yours (Flatline)', () => {
    const game = table()
    const giant = game.copy('Hill Giant', 'giant')
    const theirs = game.copy('Hill Giant', 'their-giant', 2)
    game.seats[0].battlefieldCards.push(giant)
    game.seats[1].battlefieldCards.push(theirs)
    game.cast('Flatline')
    const stats = (card: any) => [game.characteristics(card).power, game.characteristics(card).toughness]
    expect(stats(theirs)).toEqual([0, 1])
    expect(stats(giant)).toEqual([3, 3])
  })

  it('removes indestructible, then destroys (Spectacular Pileup)', () => {
    const game = table()
    game.seats[1].battlefieldCards.push(game.copy('Darksteel Myr', 'myr', 2), game.copy('Grizzly Bears', 'bears', 2),
      game.copy('Forest', 'forest', 2))
    game.cast('Spectacular Pileup')
    expect(game.seats[1].battlefieldCards.map((card: any) => card.id)).toEqual(['forest'])
  })

  it('makes every land a 2/2 creature that is still a land (Natural Affinity)', () => {
    const game = table()
    const forest = game.copy('Forest', 'forest')
    const theirs = game.copy('Forest', 'their-forest', 2)
    game.seats[0].battlefieldCards.push(forest)
    game.seats[1].battlefieldCards.push(theirs)
    game.cast('Natural Affinity')
    for (const land of [forest, theirs]) {
      const result = game.characteristics(land)
      expect(isCreature(land, result)).toBe(true)
      expect([result.power, result.toughness]).toEqual([2, 2])
      expect(result.typeLine).toMatch(/\bLand\b/)
    }
  })
})
