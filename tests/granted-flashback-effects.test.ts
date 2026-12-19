import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition, getCardSpellSummary } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState, resolveTopOfStack } from '../server/rules-engine.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// PZ6: "target instant or sorcery card in your graveyard gains flashback until
// end of turn. The flashback cost is equal to its mana cost."
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Flashback', 'Recoup', 'Lightning Bolt', 'Divination', 'Island'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 40, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: [1, 2, 3, 4].map((index) => copy('Island', `deck-${id}-${index}`, id)),
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const pool = (mana: Record<string, number>) => {
    seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0, ...mana }
  }
  const castFromHand = (name: string, id: string, targets: any) => {
    const spell = copy(name, id)
    seats[0].handCards.push(spell)
    return castSpell(seats, state, 1, id, getCardSpellDefinition(spell), targets, getBattlefieldTriggeredAbilities) as any
  }
  const castFromGraveyard = (id: string, targets: any = {}) => {
    const card = seats[0].graveyardCards.find((entry: any) => entry.id === id)
    return castSpell(seats, state, 1, id, getCardSpellDefinition(card), targets, getBattlefieldTriggeredAbilities,
      { sourceZone: 'graveyard' }) as any
  }
  const resolve = () => {
    while (state.stack.length) {
      const result: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      if (!result.ok) throw new Error(result.error)
    }
  }
  return { seats, state, copy, pool, castFromHand, castFromGraveyard, resolve }
}

describe('flashback until end of turn', () => {
  it('lets you cast the target card from your graveyard for its mana cost this turn (Flashback)', () => {
    const game = table()
    game.seats[0].graveyardCards.push(game.copy('Lightning Bolt', 'bolt'))
    const bolt = () => game.seats[0].graveyardCards.find((card: any) => card.id === 'bolt')
    game.pool({ red: 2 })
    expect(game.castFromGraveyard('bolt', { targetSeatId: 2 }).ok).toBe(false)
    expect(game.castFromHand('Flashback', 'flashback', { targetCardId: 'bolt' }).ok).toBe(true)
    game.resolve()
    expect(getCardSpellSummary(bolt(), game.seats, game.state, 1)?.flashback).toBe(true)
    const response = game.castFromGraveyard('bolt', { targetSeatId: 2 })
    expect(response.ok, response.error).toBe(true)
    game.resolve()
    expect(game.seats[1].lifeTotal).toBe(37)
    expect(game.seats[0].exileCards.some((card: any) => card.id === 'bolt')).toBe(true)
  })

  it('ends with the turn and targets only sorceries (Recoup)', () => {
    const game = table()
    game.seats[0].graveyardCards.push(game.copy('Divination', 'divination'), game.copy('Lightning Bolt', 'bolt'))
    game.pool({ red: 2, blue: 3 })
    expect(game.castFromHand('Recoup', 'recoup-bolt', { targetCardId: 'bolt' }).ok).toBe(false)
    game.seats[0].handCards = []
    expect(game.castFromHand('Recoup', 'recoup', { targetCardId: 'divination' }).ok).toBe(true)
    game.resolve()
    const divination = game.seats[0].graveyardCards.find((card: any) => card.id === 'divination')
    expect(getCardSpellSummary(divination, game.seats, game.state, 1)?.flashback).toBe(true)
    game.state.turnNumber = 3
    expect(getCardSpellSummary(divination, game.seats, game.state, 1)?.flashback).toBeFalsy()
    expect(game.castFromGraveyard('divination').ok).toBe(false)
  })
})
