import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { resolvePendingKeywordChoice, resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// CH2: "Choose a creature type", then an effect on the creatures of the chosen
// type (or the ones that aren't): Extinction, Kindred Dominance, Crippling
// Fear, Bloodline Bidding. Changelings are of every creature type.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Extinction', 'Kindred Dominance', 'Crippling Fear', 'Bloodline Bidding',
    'Llanowar Elves', 'Grizzly Bears', 'Hill Giant', 'Changeling Outcast'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId: number) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const permanent = (name: string, id: string, seat: number) => {
    const card = copy(name, id, seat)
    seats[seat - 1].battlefieldCards.push(card)
    return card
  }
  // Cast from seat 1's hand and resolve, naming `type` when asked.
  const cast = (name: string, type: string) => {
    const spell = copy(name, `spell-${name}`, 1)
    seats[0].handCards.push(spell)
    const response: any = castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), {}, getBattlefieldTriggeredAbilities)
    expect(response.ok, response.error).toBe(true)
    let result: any = resolveTopOfStack(seats, state)
    const asked: any[] = []
    while (state.pendingKeywordChoice) {
      const decision = state.pendingKeywordChoice.decision
      asked.push(decision)
      result = resolvePendingKeywordChoice(seats, state, decision.chooserSeatId, { value: type })
      expect(result.ok, result.error).toBe(true)
    }
    expect(result.ok, result.error).toBe(true)
    return asked
  }
  const ids = (seat: number, zone = 'battlefieldCards') => seats[seat - 1][zone].map((card: any) => card.id).sort()
  return { seats, state, permanent, cast, ids }
}

describe('effects on a chosen creature type (CH2)', () => {
  it('destroys the creatures of the named type, changelings included (Extinction)', () => {
    const game = table()
    game.permanent('Llanowar Elves', 'elves', 1)
    game.permanent('Grizzly Bears', 'bears', 2)
    game.permanent('Changeling Outcast', 'outcast', 2)
    const asked = game.cast('Extinction', 'Elf')
    expect(asked).toEqual([expect.objectContaining({ type: 'chooseName', nameKind: 'creatureType', chooserSeatId: 1 })])
    expect(game.ids(1)).toEqual([])
    expect(game.ids(2)).toEqual(['bears'])
  })

  it('destroys the creatures that are not of the named type (Kindred Dominance)', () => {
    const game = table()
    game.permanent('Llanowar Elves', 'elves', 1)
    game.permanent('Grizzly Bears', 'bears', 2)
    game.permanent('Hill Giant', 'giant', 2)
    game.permanent('Changeling Outcast', 'outcast', 2)
    game.cast('Kindred Dominance', 'Bear')
    expect(game.ids(1)).toEqual([])
    expect(game.ids(2)).toEqual(['bears', 'outcast'])
  })

  it('gives -3/-3 until end of turn to the creatures not of the named type (Crippling Fear)', () => {
    const game = table()
    const giant = game.permanent('Hill Giant', 'giant', 2)
    const bears = game.permanent('Grizzly Bears', 'bears', 2)
    game.cast('Crippling Fear', 'Giant')
    expect(game.ids(2)).toEqual(['giant'])
    expect(deriveCardCharacteristics(giant, game.state.continuousEffects, game.seats, game.state))
      .toMatchObject({ power: 3, toughness: 3 })
    expect(game.seats[1].graveyardCards.map((card: any) => card.id)).toContain(bears.id)
  })

  it('returns the creature cards of the named type from your graveyard (Bloodline Bidding)', () => {
    const game = table()
    const copy = (name: string, id: string) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId: 1 })
    game.seats[0].graveyardCards.push(copy('Llanowar Elves', 'grave-elves'), copy('Grizzly Bears', 'grave-bears'))
    game.seats[1].graveyardCards.push({ ...copy('Llanowar Elves', 'their-elves'), ownerSeatId: 2 })
    game.cast('Bloodline Bidding', 'Elf')
    expect(game.ids(1)).toEqual(['grave-elves'])
    expect(game.ids(1, 'graveyardCards')).toEqual(['grave-bears', 'spell-Bloodline Bidding'])
    expect(game.ids(2, 'graveyardCards')).toEqual(['their-elves'])
  })
})
