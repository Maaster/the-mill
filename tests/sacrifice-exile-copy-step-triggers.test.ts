import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities } from '../server/card-rules.mjs'
import { createRulesRuntimeState, queueTriggeredAbilities, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { exilePermanentForRules, sacrificePermanentForRules } from '../server/rules-state.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// TV5: "when you sacrifice this" (Daemogoth Woe-Eater), "whenever an opponent
// sacrifices a noncreature token" (Bloodroot Apothecary), "during your turn,
// once each turn" (Tolls of War), "whenever a creature is exiled from the
// battlefield" (Soulherder, Captain Marvel, Shooting Star), "whenever you copy
// an instant or sorcery spell" (Leonin Lightscribe) and each opponent's draw
// step (The Theorist, Jace Beleren).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Daemogoth Woe-Eater', 'Bloodroot Apothecary', 'Tolls of War', 'Soulherder',
    'Captain Marvel, Shooting Star', 'Leonin Lightscribe', 'Mage Hunter', 'The Theorist, Jace Beleren', 'Grizzly Bears', 'Hill Giant'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId: number) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: Array.from({ length: 2 }, (_, card) => copy('Grizzly Bears', `hand-${id}-${card}`, id)),
    battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: Array.from({ length: 5 }, (_, card) => copy('Grizzly Bears', `deck-${id}-${card}`, id)),
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }, poisonCounters: 0 }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 3, step: 'main1',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const put = (name: string, id: string, seatId = 1) => {
    const permanent = copy(name, id, seatId)
    seats[seatId - 1].battlefieldCards.push(permanent)
    return permanent
  }
  const token = (id: string, seatId: number, typeLine: string) => {
    const permanent = { id, name: 'Treasure', type_line: typeLine, oracle_text: '', isToken: true, ownerSeatId: seatId,
      mana_cost: '', cmc: 0, colors: [], keywords: [], card_faces: [], tokens: [], rotation: 0, damageMarked: 0, x: 0, y: 0 }
    seats[seatId - 1].battlefieldCards.push(permanent)
    return permanent
  }
  const trigger = (events: any[]) => queueTriggeredAbilities(seats, state, events, getBattlefieldTriggeredAbilities)
  const resolveAll = () => {
    while (state.stack.length > 0) {
      const result: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities as any)
      expect(result.ok, result.error).toBe(true)
    }
  }
  const sacrifice = (cardId: string) => {
    const moved: any = sacrificePermanentForRules(seats, state, cardId)
    expect(moved, `sacrifice ${cardId}`).toBeTruthy()
    return moved.event
  }
  const exile = (cardId: string) => {
    const moved: any = exilePermanentForRules(seats, state, cardId)
    expect(moved, `exile ${cardId}`).toBeTruthy()
    return moved.event
  }
  return { seats, state, put, token, trigger, resolveAll, sacrifice, exile }
}

describe('sacrifice triggers', () => {
  it('makes each opponent discard, draws and gains 2 life when you sacrifice it (Daemogoth Woe-Eater)', () => {
    const game = table()
    game.put('Daemogoth Woe-Eater', 'woe-eater')
    game.trigger([game.sacrifice('woe-eater')])
    expect(game.state.stack).toHaveLength(1)
    const resolved: any = resolveTopOfStack(game.seats, game.state, getBattlefieldTriggeredAbilities as any)
    expect(resolved.ok, resolved.error).toBe(true)
    // The opponent chooses the card to discard.
    const decision = game.state.pendingKeywordChoice?.decision
    expect(decision).toMatchObject({ chooserSeatId: 2 })
    const answered: any = resolvePendingKeywordChoice(game.seats, game.state, 2, { value: decision.options?.[0]?.value,
      cardIds: [game.seats[1].handCards[0].id] })
    expect(answered.ok, answered.error).toBe(true)
    expect(game.seats[0].lifeTotal).toBe(22)
    expect(game.seats[0].handCards).toHaveLength(3)
    expect(game.seats[1].handCards).toHaveLength(1)
  })

  it('gives two poison counters to an opponent who sacrifices a noncreature token (Bloodroot Apothecary)', () => {
    const game = table()
    game.put('Bloodroot Apothecary', 'apothecary')
    game.token('my-treasure', 1, 'Token Artifact — Treasure')
    game.token('their-treasure', 2, 'Token Artifact — Treasure')
    game.trigger([game.sacrifice('my-treasure')])
    expect(game.state.stack).toHaveLength(0)
    game.trigger([game.sacrifice('their-treasure')])
    game.resolveAll()
    expect(game.seats[1].poisonCounters).toBe(2)
  })

  it('creates an Ally once for sacrifices during your turn (Tolls of War)', () => {
    const game = table()
    game.put('Tolls of War', 'tolls')
    game.put('Grizzly Bears', 'bears-a')
    game.put('Grizzly Bears', 'bears-b')
    game.put('Grizzly Bears', 'bears-c')
    game.state.activeSeatId = 2
    game.trigger([game.sacrifice('bears-a')])
    expect(game.state.stack).toHaveLength(0)
    game.state.activeSeatId = 1
    game.trigger([game.sacrifice('bears-b')])
    game.resolveAll()
    game.trigger([game.sacrifice('bears-c')])
    expect(game.state.stack).toHaveLength(0)
    expect(game.seats[0].battlefieldCards.filter((card: any) => card.isToken && card.name === 'Ally')).toHaveLength(1)
  })
})

describe('creatures exiled from the battlefield', () => {
  it('gets a +1/+1 counter for any creature exiled, not a noncreature (Soulherder)', () => {
    const game = table()
    game.put('Soulherder', 'soulherder')
    game.put('Grizzly Bears', 'bears', 2)
    game.token('treasure', 2, 'Token Artifact — Treasure')
    game.trigger([game.exile('treasure')])
    expect(game.state.stack).toHaveLength(0)
    game.trigger([game.exile('bears')])
    game.resolveAll()
    expect(game.seats[0].battlefieldCards.find((card: any) => card.id === 'soulherder').plusOneCounters).toBe(1)
  })

  it("gains life equal to an exiled creature's power (Captain Marvel, Shooting Star)", () => {
    const game = table()
    game.put('Captain Marvel, Shooting Star', 'marvel')
    game.put('Hill Giant', 'giant', 2)
    game.trigger([game.exile('giant')])
    game.resolveAll()
    expect(game.seats[0].lifeTotal).toBe(23)
  })
})

describe('copies and draw steps', () => {
  it('pumps your creatures when you copy an instant or sorcery spell, not an opponent (Leonin Lightscribe)', () => {
    const game = table()
    const scribe = game.put('Leonin Lightscribe', 'scribe')
    const copied = (seatId: number) => ({ type: 'spell-copied', seatId, sourceCardId: 'bolt', stackObjectId: `copy-${seatId}`,
      targetCardIds: [], spellType: 'Instant', spellColors: ['R'] })
    game.trigger([copied(2)])
    expect(game.state.stack).toHaveLength(0)
    game.trigger([copied(1)])
    game.resolveAll()
    const characteristics: any = deriveCardCharacteristics(scribe, game.state.continuousEffects, game.seats, game.state)
    expect([characteristics.power, characteristics.toughness]).toEqual([3, 3])
  })

  it('makes an opponent who copies an instant or sorcery spell lose 1 life, not you (Mage Hunter)', () => {
    const game = table()
    game.put('Mage Hunter', 'hunter')
    const copied = (seatId: number) => ({ type: 'spell-copied', seatId, sourceCardId: 'bolt', stackObjectId: `copy-${seatId}`,
      targetCardIds: [], spellType: 'Sorcery', spellColors: ['R'] })
    game.trigger([copied(1)])
    expect(game.state.stack).toHaveLength(0)
    game.trigger([copied(2)])
    game.resolveAll()
    expect(game.seats.map((seat: any) => seat.lifeTotal)).toEqual([20, 19])
  })

  it("draws a card at the beginning of each opponent's draw step, not yours (The Theorist, Jace Beleren)", () => {
    const game = table()
    game.put('The Theorist, Jace Beleren', 'jace')
    game.trigger([{ type: 'draw-step-begins', seatId: 1 }])
    expect(game.state.stack).toHaveLength(0)
    game.trigger([{ type: 'draw-step-begins', seatId: 2 }])
    game.resolveAll()
    expect(game.seats[0].handCards).toHaveLength(3)
  })
})
