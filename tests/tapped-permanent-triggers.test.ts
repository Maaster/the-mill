import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities } from '../server/card-rules.mjs'
import { createRulesRuntimeState, queueTriggeredAbilities, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// TV2: "whenever a <permanent> becomes tapped (untapped)" (Lifetap, Royal
// Decree, Wake Thrasher), "whenever a player (an opponent, you) taps a
// <permanent> for mana" (Scald, Price of Glory, Zhur-Taa Druid) and "whenever
// an opponent (a player) draws a card" (Sheoldred, the Apocalypse).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Lifetap', 'Royal Decree', 'Wake Thrasher', 'Scald', 'Price of Glory', 'Zhur-Taa Druid',
    'Sheoldred, the Apocalypse', 'Phyrexian Tyranny', 'Forest', 'Island', 'Plains', 'Grizzly Bears', 'Vampire Nighthawk'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId: number) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: Array.from({ length: 5 }, (_, card) => copy('Grizzly Bears', `library-${id}-${card}`, id)),
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 3, step: 'main1',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const put = (name: string, id: string, seatId: number) => {
    const permanent = copy(name, id, seatId)
    seats[seatId - 1].battlefieldCards.push(permanent)
    return permanent
  }
  const trigger = (events: any[]) => queueTriggeredAbilities(seats, state, events, getBattlefieldTriggeredAbilities(seats, events, state))
  const resolveAll = () => {
    while (state.stack.length > 0) {
      const result: any = resolveTopOfStack(seats, state)
      expect(result.ok, result.error).toBe(true)
    }
  }
  const tapped = (cardId: string, seatId: number) => ({ type: 'permanent-became-tapped', cardId, seatId })
  // A land's mana ability (rules-mana) reports the land; another permanent's (rules-mana-production) its source.
  const landMana = (cardId: string, seatId: number) => ({ type: 'mana-produced', cardId, sourceCardId: cardId, seatId,
    manaColors: ['blue'], isLandAbility: true, isPermanentTappedForMana: true })
  return { seats, state, put, trigger, resolveAll, tapped, landMana }
}

describe('tapped and untapped permanents', () => {
  it("gains 1 life when an opponent's Forest becomes tapped, not yours or another land (Lifetap)", () => {
    const game = table()
    game.put('Lifetap', 'lifetap', 1)
    game.put('Forest', 'my-forest', 1)
    game.put('Forest', 'their-forest', 2)
    game.put('Island', 'their-island', 2)
    game.trigger([game.tapped('my-forest', 1), game.tapped('their-island', 2)])
    expect(game.state.stack).toHaveLength(0)
    game.trigger([game.tapped('their-forest', 2)])
    game.resolveAll()
    expect(game.seats[0].lifeTotal).toBe(21)
  })

  it("deals 1 damage to a black permanent's controller as it becomes tapped (Royal Decree)", () => {
    const game = table()
    game.put('Royal Decree', 'decree', 1)
    game.put('Vampire Nighthawk', 'nighthawk', 2)
    game.put('Grizzly Bears', 'bears', 2)
    game.trigger([game.tapped('bears', 2)])
    expect(game.state.stack).toHaveLength(0)
    game.trigger([game.tapped('nighthawk', 2)])
    game.resolveAll()
    expect(game.seats.map((seat: any) => seat.lifeTotal)).toEqual([20, 19])
  })

  it('gets +1/+1 for each permanent you control that becomes untapped (Wake Thrasher)', () => {
    const game = table()
    game.put('Wake Thrasher', 'thrasher', 1)
    game.put('Forest', 'forest', 1)
    game.put('Plains', 'plains', 1)
    game.put('Forest', 'their-forest', 2)
    game.trigger(['forest', 'plains'].map((cardId) => ({ type: 'permanent-became-untapped', cardId, seatId: 1 }))
      .concat([{ type: 'permanent-became-untapped', cardId: 'their-forest', seatId: 2 }]))
    expect(game.state.stack).toHaveLength(2)
    game.resolveAll()
    const thrasher = game.seats[0].battlefieldCards.find((card: any) => card.id === 'thrasher')
    const characteristics: any = deriveCardCharacteristics(thrasher, game.state.continuousEffects, game.seats, game.state)
    expect([characteristics.power, characteristics.toughness]).toEqual([3, 3])
  })
})

describe('permanents tapped for mana', () => {
  it('deals 1 damage to the player who taps an Island for mana (Scald)', () => {
    const game = table()
    game.put('Scald', 'scald', 1)
    game.put('Island', 'island', 2)
    game.put('Forest', 'forest', 2)
    game.trigger([game.landMana('forest', 2)])
    expect(game.state.stack).toHaveLength(0)
    game.trigger([game.landMana('island', 2)])
    game.resolveAll()
    expect(game.seats.map((seat: any) => seat.lifeTotal)).toEqual([20, 19])
  })

  it("destroys a land tapped for mana on another player's turn only (Price of Glory)", () => {
    const game = table()
    game.put('Price of Glory', 'price', 1)
    game.put('Island', 'my-island', 1)
    game.put('Island', 'their-island', 2)
    game.trigger([game.landMana('my-island', 1)])
    expect(game.state.stack).toHaveLength(0)
    game.trigger([game.landMana('their-island', 2)])
    game.resolveAll()
    expect(game.seats[1].battlefieldCards.map((card: any) => card.id)).not.toContain('their-island')
    expect(game.seats[1].graveyardCards.map((card: any) => card.id)).toContain('their-island')
  })

  it('deals 1 damage to each opponent when you tap it for mana, not another creature (Zhur-Taa Druid)', () => {
    const game = table()
    game.put('Zhur-Taa Druid', 'druid', 1)
    game.put('Grizzly Bears', 'bears', 1)
    const mana = (sourceCardId: string) => ({ type: 'mana-produced', sourceCardId, seatId: 1, manaColors: ['green'],
      isLandAbility: false, isPermanentTappedForMana: true })
    game.trigger([mana('bears')])
    expect(game.state.stack).toHaveLength(0)
    game.trigger([mana('druid')])
    game.resolveAll()
    expect(game.seats.map((seat: any) => seat.lifeTotal)).toEqual([20, 19])
  })
})

describe('draw triggers', () => {
  it('makes an opponent who draws a card lose 2 life, and you gain 2 for yours (Sheoldred, the Apocalypse)', () => {
    const game = table()
    game.put('Sheoldred, the Apocalypse', 'sheoldred', 1)
    const drawn = (seatId: number) => {
      const card = game.seats[seatId - 1].mainDeck.pop()
      game.seats[seatId - 1].handCards.push(card)
      return { type: 'card-drawn', seatId, cardId: card.id, cardName: card.name }
    }
    game.trigger([drawn(2)])
    game.resolveAll()
    expect(game.seats.map((seat: any) => seat.lifeTotal)).toEqual([20, 18])
    game.trigger([drawn(1)])
    game.resolveAll()
    expect(game.seats.map((seat: any) => seat.lifeTotal)).toEqual([22, 18])
  })

  it('makes a player who draws a card lose 2 life unless they pay {2} (Phyrexian Tyranny)', () => {
    const game = table()
    game.put('Phyrexian Tyranny', 'tyranny', 1)
    const card = game.seats[1].mainDeck.pop()
    game.seats[1].handCards.push(card)
    game.trigger([{ type: 'card-drawn', seatId: 2, cardId: card.id, cardName: card.name }])
    expect(game.state.stack).toHaveLength(1)
    const result: any = resolveTopOfStack(game.seats, game.state)
    expect(result.ok, result.error).toBe(true)
    expect(game.state.pendingKeywordChoice?.decision).toMatchObject({ type: 'payCost', chooserSeatId: 2, mana: { generic: 2 } })
    const declined: any = resolvePendingKeywordChoice(game.seats, game.state, 2, { value: 'decline' })
    expect(declined.ok, declined.error).toBe(true)
    expect(game.seats.map((seat: any) => seat.lifeTotal)).toEqual([20, 18])
  })
})
