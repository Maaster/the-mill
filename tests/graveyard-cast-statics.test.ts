import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition, getCardSpellSummary } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState, resolveTopOfStack } from '../server/rules-engine.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// PZ3: "during each of your turns, you may cast a <kind> spell from your
// graveyard", once each turn.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Karador, Ghost Chieftain', 'Kess, Dissident Mage', 'Gisa and Geralf', 'Grizzly Bears',
    'Lightning Bolt', 'Scathe Zombies', 'Island'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 40, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: [1, 2, 3, 4].map((index) => copy('Island', `deck-${id}-${index}`, id)),
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const cast = (seatId: number, id: string, targets: any = {}) => {
    const card = seats[seatId - 1].graveyardCards.find((entry: any) => entry.id === id)
    state.prioritySeatId = seatId
    return castSpell(seats, state, seatId, id, getCardSpellDefinition(card), targets, getBattlefieldTriggeredAbilities,
      { sourceZone: 'graveyardPermission' }) as any
  }
  const resolve = () => {
    while (state.stack.length) {
      const result: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      if (!result.ok) throw new Error(result.error)
    }
  }
  const permitted = (seatId: number, id: string) => getCardSpellSummary(seats[seatId - 1].graveyardCards
    .find((entry: any) => entry.id === id), seats, state, seatId)?.graveyardCastPermitted === true
  return { seats, state, copy, cast, resolve, permitted }
}

describe('casting spells from your graveyard each turn', () => {
  it('casts one creature spell from your graveyard during each of your turns (Karador, Ghost Chieftain)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Karador, Ghost Chieftain', 'karador'))
    game.seats[0].graveyardCards.push(game.copy('Grizzly Bears', 'bears-1'), game.copy('Grizzly Bears', 'bears-2'),
      game.copy('Lightning Bolt', 'bolt'))
    game.seats[1].graveyardCards.push(game.copy('Grizzly Bears', 'their-bears', 2))
    expect(game.permitted(1, 'bears-1')).toBe(true)
    expect(game.permitted(1, 'bolt')).toBe(false)
    expect(game.permitted(2, 'their-bears')).toBe(false)
    // Not during an opponent's turn.
    game.state.activeSeatId = 2
    expect(game.permitted(1, 'bears-1')).toBe(false)
    expect(game.cast(1, 'bears-1').ok).toBe(false)
    game.state.activeSeatId = 1
    expect(game.cast(1, 'bolt', { targetSeatId: 2 }).ok).toBe(false)
    const response = game.cast(1, 'bears-1')
    expect(response.ok, response.error).toBe(true)
    game.resolve()
    expect(game.seats[0].battlefieldCards.some((card: any) => card.id === 'bears-1')).toBe(true)
    // Once each turn; again on your next turn.
    expect(game.permitted(1, 'bears-2')).toBe(false)
    expect(game.cast(1, 'bears-2').ok).toBe(false)
    game.state.turnNumber = 4
    expect(game.permitted(1, 'bears-2')).toBe(true)
    expect(game.cast(1, 'bears-2').ok).toBe(true)
  })

  it('exiles an instant cast this way instead of putting it into your graveyard (Kess, Dissident Mage)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Kess, Dissident Mage', 'kess'))
    game.seats[0].graveyardCards.push(game.copy('Lightning Bolt', 'bolt'))
    const response = game.cast(1, 'bolt', { targetSeatId: 2 })
    expect(response.ok, response.error).toBe(true)
    game.resolve()
    expect(game.seats[1].lifeTotal).toBe(37)
    expect(game.seats[0].exileCards.some((card: any) => card.id === 'bolt')).toBe(true)
    expect(game.seats[0].graveyardCards).toEqual([])
  })

  it('allows only Zombie creature spells (Gisa and Geralf)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Gisa and Geralf', 'gisa'))
    game.seats[0].graveyardCards.push(game.copy('Grizzly Bears', 'bears'), game.copy('Scathe Zombies', 'crawler'))
    expect(game.cast(1, 'bears').ok).toBe(false)
    const response = game.cast(1, 'crawler')
    expect(response.ok, response.error).toBe(true)
  })
})
