import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState, queueTriggeredAbilities } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// ZN4: Piper's Melody shuffles any number of target creature cards from your
// graveyard into your library; Turn the Earth has the owners of up to three
// target cards in graveyards shuffle them into their libraries, and you gain 2 life.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(["Piper's Melody", 'Turn the Earth', 'Elven Warhounds', 'Grizzly Bears', 'Hill Giant', 'Forest',
    'Sol Ring'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: [copy('Forest', `deck-${id}`, id)],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 3, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const cast = (name: string, id: string, targets: any) => {
    const spell = copy(name, id)
    seats[0].handCards.push(spell)
    const response: any = castSpell(seats, state, 1, id, getCardSpellDefinition(spell), targets, getBattlefieldTriggeredAbilities)
    if (!response.ok) return response
    while (state.stack.length > 0 && !state.pendingKeywordChoice) {
      const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
    }
    return response
  }
  const ids = (cardsList: any[]) => cardsList.map((item: any) => item.id).sort()
  return { seats, state, copy, cast, ids }
}

describe('target graveyard cards shuffled into a library (ZN4)', () => {
  it("Piper's Melody shuffles the chosen creature cards into your library", () => {
    const { seats, copy, cast, ids } = table()
    seats[0].graveyardCards.push(copy('Grizzly Bears', 'bears'), copy('Hill Giant', 'giant'), copy('Sol Ring', 'ring'))
    expect(cast("Piper's Melody", 'refused', { targetCardIds: ['ring'] }).ok).toBe(false)
    expect(cast("Piper's Melody", 'melody', { targetCardIds: ['bears', 'giant'] }).ok).toBe(true)
    expect(ids(seats[0].mainDeck)).toEqual(['bears', 'deck-1', 'giant'])
    expect(ids(seats[0].graveyardCards)).toEqual(['melody', 'ring'])
  })

  it('Turn the Earth puts each card into its owner\'s library and gains you 2 life', () => {
    const { seats, copy, cast, ids } = table()
    seats[0].graveyardCards.push(copy('Grizzly Bears', 'mine'))
    seats[1].graveyardCards.push(copy('Hill Giant', 'theirs', 2))
    expect(cast('Turn the Earth', 'turn', { targetCardIds: ['mine', 'theirs'] }).ok).toBe(true)
    expect(ids(seats[0].mainDeck)).toEqual(['deck-1', 'mine'])
    expect(ids(seats[1].mainDeck)).toEqual(['deck-2', 'theirs'])
    expect(seats[0].lifeTotal).toBe(22)
  })

  it('Elven Warhounds puts the creature blocking it on top of its owner\'s library', () => {
    const { seats, state, copy } = table()
    seats[0].battlefieldCards.push(copy('Elven Warhounds', 'hounds'))
    seats[1].battlefieldCards.push(copy('Grizzly Bears', 'bears', 2))
    const event = { type: 'creature-blocks-creature', cardId: 'bears', targetCardId: 'hounds', seatId: 2 }
    queueTriggeredAbilities(seats, state, [event], getBattlefieldTriggeredAbilities)
    while (state.stack.length > 0) {
      const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
    }
    expect(seats[1].battlefieldCards).toEqual([])
    expect(seats[1].mainDeck.at(-1).id).toBe('bears')
    expect(seats[0].battlefieldCards.map((card: any) => card.id)).toEqual(['hounds'])
  })
})
