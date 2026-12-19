import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardLandRulesDefinition } from '../server/card-rules.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { playBasicLand } from '../server/rules-mana.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// TT4: "whenever you (an opponent, a player) play a land [an Island, a
// nonbasic land, a legendary land]" (the land-played report of a land play,
// as the server's play-land handler reports it with the land's entry), and
// "you may put a land card from your hand onto the battlefield [tapped]".
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Dirtcowl Wurm', 'Pangosaur', 'Jokulmorder', 'Hidden Herd', "Shanid, Sleepers' Scourge",
    'Null Profusion', 'Infernal Sovereign', 'Burgeoning', 'Arboreal Grazer', 'Elvish Pioneer', 'Forest', 'Island',
    'Command Tower', 'Shivan Gorge', 'Reliquary Tower', 'Barren Moor'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId: number) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: [1, 2, 3].map((index) => copy('Forest', `deck-${id}-${index}`, id)),
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 3, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const trigger = (events: any[]) => queueTriggeredAbilities(seats, state, events, getBattlefieldTriggeredAbilities(seats, events, state))
  const entered = (seat: any, card: any) => ({ type: 'permanent-entered', cardId: card.id, seatId: seat.id, ownerSeatId: seat.id,
    name: card.name, typeLine: card.type_line, keywords: card.keywords ?? [], tokens: [], sourceZone: 'hand' })
  // The player plays a land from their hand on their turn; the server reports
  // its entry and the land play (queueLandEntryTriggers in server.mjs).
  const playLand = (seatId: number, name: string, id: string) => {
    const seat = seats.find((item) => item.id === seatId)
    const land: any = copy(name, id, seatId)
    seat.handCards.push({ ...land, landRulesDefinition: getCardLandRulesDefinition(land) })
    Object.assign(state, { activeSeatId: seatId, prioritySeatId: seatId, landPlayedSeatIdsThisTurn: [],
      landPlaysThisTurn: 0, landPlayUsedThisTurn: false })
    const played: any = playBasicLand(seats, state, seatId, id)
    expect(played.ok, played.error).toBe(true)
    const card = seat.battlefieldCards.find((item: any) => item.id === id)
    return trigger([entered(seat, card), { type: 'land-played', cardId: id, seatId, ownerSeatId: seatId, name: card.name,
      typeLine: card.type_line }])
  }
  const resolveAll = () => {
    for (let guard = 0; state.stack.length > 0 && !state.pendingKeywordChoice; guard += 1) {
      expect(guard).toBeLessThan(10)
      const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
    }
  }
  const answer = (seatId: number, value: string) => {
    const answered: any = resolvePendingKeywordChoice(seats, state, seatId, { value })
    expect(answered.ok, answered.error).toBe(true)
  }
  const find = (id: string) => seats.flatMap((seat) => seat.battlefieldCards).find((card: any) => card.id === id)
  return { seats, state, copy, trigger, entered, playLand, resolveAll, answer, find }
}

describe('whenever a player plays a land', () => {
  it('puts a +1/+1 counter on it when an opponent plays a land, not you (Dirtcowl Wurm)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Dirtcowl Wurm', 'wurm', 1))
    expect(game.playLand(1, 'Forest', 'my-forest')).toBe(0)
    expect(game.playLand(2, 'Forest', 'their-forest')).toBe(1)
    game.resolveAll()
    expect(game.find('wurm').plusOneCounters).toBe(1)
  })

  it('returns itself to its owner\'s hand when any player plays a land (Pangosaur)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Pangosaur', 'pangosaur', 1))
    expect(game.playLand(2, 'Forest', 'their-forest')).toBe(1)
    game.resolveAll()
    expect(game.seats[0].handCards.map((card: any) => card.id)).toEqual(['pangosaur'])
  })

  it('draws when you play a land, and the land half of "play a card" (Null Profusion, Infernal Sovereign)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Null Profusion', 'profusion', 1), game.copy('Infernal Sovereign', 'sovereign', 1))
    expect(game.playLand(2, 'Forest', 'their-forest')).toBe(0)
    expect(game.playLand(1, 'Forest', 'my-forest')).toBe(2)
    game.resolveAll()
    expect(game.seats[0].handCards).toHaveLength(2)
    expect(game.seats[0].lifeTotal).toBe(19)
  })

  it('may untap itself only when you play an Island (Jokulmorder)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push({ ...game.copy('Jokulmorder', 'jokulmorder', 1), rotation: 90 })
    expect(game.playLand(1, 'Forest', 'my-forest')).toBe(0)
    expect(game.playLand(1, 'Island', 'my-island')).toBe(1)
    game.resolveAll()
    game.answer(1, 'yes')
    game.resolveAll()
    expect(game.find('jokulmorder').rotation).toBe(0)
  })

  it('becomes a 3/3 Beast creature when an opponent plays a nonbasic land, if it is an enchantment (Hidden Herd)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Hidden Herd', 'herd', 1))
    expect(game.playLand(2, 'Forest', 'their-forest')).toBe(0)
    expect(game.playLand(1, 'Reliquary Tower', 'my-tower')).toBe(0)
    expect(game.playLand(2, 'Reliquary Tower', 'their-tower')).toBe(1)
    game.resolveAll()
    const derived: any = deriveCardCharacteristics(game.find('herd'), game.state.continuousEffects, game.seats, game.state)
    expect([derived.power, derived.toughness]).toEqual([3, 3])
    expect(derived.typeLine).toMatch(/\bCreature\b.*\bBeast\b/)
    expect(derived.typeLine).not.toMatch(/\bEnchantment\b/)
    // No longer an enchantment: another nonbasic land doesn't trigger it.
    game.state.landPlayedSeatIdsThisTurn = []
    expect(game.playLand(2, 'Barren Moor', 'their-moor')).toBe(0)
  })

  it('draws and loses 1 life when you play a legendary land, not a basic one (Shanid, Sleepers\' Scourge)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy("Shanid, Sleepers' Scourge", 'shanid', 1))
    expect(game.playLand(1, 'Forest', 'my-forest')).toBe(0)
    expect(game.playLand(1, 'Shivan Gorge', 'my-gorge')).toBe(1)
    game.resolveAll()
    expect([game.seats[0].handCards.length, game.seats[0].lifeTotal]).toEqual([1, 19])
  })
})

describe('you may put a land card from your hand onto the battlefield', () => {
  it('puts a land from your hand onto the battlefield when an opponent plays a land; that isn\'t a land play (Burgeoning)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Burgeoning', 'burgeoning', 1), game.copy('Dirtcowl Wurm', 'wurm', 1))
    game.seats[0].handCards.push(game.copy('Island', 'hand-island', 1))
    // Burgeoning and Dirtcowl Wurm.
    expect(game.playLand(2, 'Forest', 'their-forest')).toBe(2)
    game.resolveAll()
    expect(game.state.pendingKeywordChoice?.decision?.options?.map((option: any) => option.value))
      .toEqual(['hand-island', 'decline'])
    game.answer(1, 'hand-island')
    game.resolveAll()
    expect(game.find('hand-island')).toMatchObject({ rotation: 0 })
    expect(game.state.stack).toHaveLength(0)
    expect(game.find('wurm').plusOneCounters).toBe(1)
  })

  it('puts a land tapped, or declines, when it enters (Arboreal Grazer)', () => {
    const game = table()
    const grazer = game.copy('Arboreal Grazer', 'grazer', 1)
    game.seats[0].battlefieldCards.push(grazer)
    game.seats[0].handCards.push(game.copy('Command Tower', 'hand-tower', 1))
    expect(game.trigger([game.entered(game.seats[0], grazer)])).toBe(1)
    game.resolveAll()
    game.answer(1, 'hand-tower')
    expect(game.find('hand-tower')).toMatchObject({ rotation: 90 })

    const declined = table()
    const other = declined.copy('Arboreal Grazer', 'grazer', 1)
    declined.seats[0].battlefieldCards.push(other)
    declined.seats[0].handCards.push(declined.copy('Forest', 'hand-forest', 1))
    expect(declined.trigger([declined.entered(declined.seats[0], other)])).toBe(1)
    declined.resolveAll()
    declined.answer(1, 'decline')
    expect(declined.seats[0].handCards.map((card: any) => card.id)).toEqual(['hand-forest'])
  })

  it('offers only a basic land card (Elvish Pioneer)', () => {
    const game = table()
    const pioneer = game.copy('Elvish Pioneer', 'pioneer', 1)
    game.seats[0].battlefieldCards.push(pioneer)
    game.seats[0].handCards.push(game.copy('Command Tower', 'hand-tower', 1), game.copy('Forest', 'hand-forest', 1))
    expect(game.trigger([game.entered(game.seats[0], pioneer)])).toBe(1)
    game.resolveAll()
    expect(game.state.pendingKeywordChoice?.decision?.options?.map((option: any) => option.value))
      .toEqual(['hand-forest', 'decline'])
    game.answer(1, 'hand-forest')
    expect(game.find('hand-forest')).toMatchObject({ rotation: 90 })
  })
})
