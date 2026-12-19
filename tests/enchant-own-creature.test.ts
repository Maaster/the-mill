import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { performStateBasedActions } from '../server/rules-state.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// TA6: "Enchant creature you control" Auras (Cartouche of Knowledge, Murder
// Investigation): cast targeting a creature you control, checked again as
// they resolve, and put into the graveyard when the creature is controlled
// by another player (303.4d); "destroy enchanted creature" (Yoke of the
// Damned).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Cartouche of Knowledge', 'Murder Investigation', 'Yoke of the Damned', 'Grizzly Bears',
    'Hill Giant', 'Island'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: [1, 2, 3].map((index) => copy('Island', `library-${id}-${index}`, id)),
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 3, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const put = (seatId: number, name: string, id: string) => {
    const permanent = copy(name, id, seatId)
    seats[seatId - 1].battlefieldCards.push(permanent)
    return permanent
  }
  const resolve = () => {
    for (let guard = 0; state.stack.length > 0; guard += 1) {
      expect(guard).toBeLessThan(8)
      const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
    }
  }
  const cast = (name: string, id: string, targets: any) => {
    const spell = copy(name, id)
    seats[0].handCards.push(spell)
    return castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), targets, getBattlefieldTriggeredAbilities) as any
  }
  const trigger = (events: any[]) => {
    queueTriggeredAbilities(seats, state, events, getBattlefieldTriggeredAbilities(seats, events, state))
    resolve()
  }
  const characteristics = (card: any) => deriveCardCharacteristics(card, state.continuousEffects, seats, state)
  return { seats, state, put, cast, resolve, trigger, characteristics }
}

describe('Enchant creature you control', () => {
  it('enchants only a creature you control (Cartouche of Knowledge)', () => {
    const game = table()
    const bears = game.put(1, 'Grizzly Bears', 'bears')
    game.put(2, 'Hill Giant', 'giant')
    expect(game.cast('Cartouche of Knowledge', 'not-yours', { targetCardId: 'giant' }).ok).toBe(false)
    const response = game.cast('Cartouche of Knowledge', 'cartouche', { targetCardId: 'bears' })
    expect(response.ok, response.error).toBe(true)
    game.resolve()
    expect(game.seats[0].battlefieldCards.find((card: any) => card.id === 'cartouche')?.attachedToCardId).toBe('bears')
    expect(game.characteristics(bears)).toMatchObject({ power: 3, toughness: 3 })
    expect(game.characteristics(bears).keywords).toContain('Flying')
    // Its enters trigger drew a card.
    expect(game.seats[0].handCards.map((card: any) => card.id)).toEqual(['not-yours', 'library-1-3'])
  })

  it('is put into the graveyard when another player gains control of the creature (303.4d)', () => {
    const game = table()
    game.put(1, 'Grizzly Bears', 'bears')
    const response = game.cast('Cartouche of Knowledge', 'cartouche', { targetCardId: 'bears' })
    expect(response.ok, response.error).toBe(true)
    game.resolve()
    performStateBasedActions(game.seats, game.state)
    expect(game.seats[0].battlefieldCards.map((card: any) => card.id)).toContain('cartouche')
    const bears = game.seats[0].battlefieldCards.splice(game.seats[0].battlefieldCards.findIndex((card: any) => card.id === 'bears'), 1)[0]
    game.seats[1].battlefieldCards.push(bears)
    performStateBasedActions(game.seats, game.state)
    expect(game.seats[0].graveyardCards.map((card: any) => card.id)).toContain('cartouche')
  })

  it("doesn't resolve onto a creature that changed control before it resolved", () => {
    const game = table()
    game.put(1, 'Grizzly Bears', 'bears')
    const response = game.cast('Murder Investigation', 'investigation', { targetCardId: 'bears' })
    expect(response.ok, response.error).toBe(true)
    const bears = game.seats[0].battlefieldCards.splice(0, 1)[0]
    game.seats[1].battlefieldCards.push(bears)
    game.resolve()
    // 608.3b: its target is illegal, so it doesn't enter.
    expect(game.seats[0].battlefieldCards.map((card: any) => card.id)).not.toContain('investigation')
    expect(game.seats[0].graveyardCards.map((card: any) => card.id)).toContain('investigation')
  })
})

describe('destroying the enchanted creature', () => {
  it('destroys the enchanted creature when a creature dies (Yoke of the Damned)', () => {
    const game = table()
    game.put(2, 'Hill Giant', 'giant')
    game.put(2, 'Grizzly Bears', 'bears')
    const yoke = game.put(1, 'Yoke of the Damned', 'yoke')
    yoke.attachedToCardId = 'giant'
    const bears = game.seats[1].battlefieldCards.splice(1, 1)[0]
    game.seats[1].graveyardCards.push(bears)
    game.trigger([{ type: 'creature-died', cardId: 'bears', seatId: 2, ownerSeatId: 2, cardName: 'Grizzly Bears' }])
    expect(game.seats[1].graveyardCards.map((card: any) => card.id)).toContain('giant')
  })
})
