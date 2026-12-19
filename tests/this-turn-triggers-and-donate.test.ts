import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// SU3: "Whenever a creature dies (blocks) this turn, ..." as a delayed trigger
// that triggers once for each matching event until the turn ends (603.2c,
// 603.7c), and "target player gains control of target permanent you control".
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Death Frenzy', "Mage Hunters' Onslaught", 'Battle Cry', "Warhost's Frenzy", 'Donate',
    'Grizzly Bears', 'Hill Giant', 'Island'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: [1, 2, 3].map((index) => copy('Island', `deck-${id}-${index}`, id)),
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 5, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const put = (name: string, id: string, seatId = 1) => {
    const permanent = copy(name, id, seatId)
    seats[seatId - 1].battlefieldCards.push(permanent)
    return permanent
  }
  const resolveAll = () => {
    for (let guard = 0; state.stack.length > 0; guard += 1) {
      expect(guard).toBeLessThan(10)
      const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
    }
  }
  const cast = (name: string, targets: any = {}, choices: any = undefined) => {
    const spell = copy(name, `${name}-spell`)
    seats[0].handCards.push(spell)
    const response: any = castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), targets, getBattlefieldTriggeredAbilities,
      ...(choices ? [choices] : []))
    expect(response.ok, response.error).toBe(true)
    resolveAll()
  }
  // Events that happen later in the turn, with their triggers resolved.
  const happen = (events: any[]) => {
    queueTriggeredAbilities(seats, state, events, getBattlefieldTriggeredAbilities(seats, events, state))
    resolveAll()
  }
  return { seats, state, put, cast, happen, resolveAll }
}

describe('triggers for the rest of the turn', () => {
  it('gains 1 life for each creature that dies, including two at once (Death Frenzy)', () => {
    const game = table()
    game.put('Grizzly Bears', 'bears', 2)
    game.put('Grizzly Bears', 'my-bears', 1)
    game.put('Hill Giant', 'giant', 2)
    game.cast('Death Frenzy')
    expect(game.seats[1].battlefieldCards.map((card: any) => card.id)).toEqual(['giant'])
    expect(game.seats[0].lifeTotal).toBe(22)
    // A creature dying later this turn triggers it again; next turn it doesn't.
    game.happen([{ type: 'creature-died', cardId: 'giant', seatId: 2 }])
    expect(game.seats[0].lifeTotal).toBe(23)
    game.state.turnNumber = 6
    game.happen([{ type: 'creature-died', cardId: 'other', seatId: 2 }])
    expect(game.seats[0].lifeTotal).toBe(23)
  })

  it("makes each blocking creature's controller lose 1 life (Mage Hunters' Onslaught)", () => {
    const game = table()
    game.put('Hill Giant', 'giant', 2)
    game.put('Grizzly Bears', 'blocker-1', 2)
    game.put('Grizzly Bears', 'blocker-2', 2)
    game.cast("Mage Hunters' Onslaught", { targetCardId: 'giant' })
    expect(game.seats[1].graveyardCards.map((card: any) => card.id)).toEqual(['giant'])
    game.happen([{ type: 'creature-blocks', cardId: 'blocker-1', seatId: 2 }, { type: 'creature-blocks', cardId: 'blocker-2', seatId: 2 }])
    expect(game.seats[1].lifeTotal).toBe(18)
    expect(game.seats[0].lifeTotal).toBe(20)
  })

  it('gives each blocking creature +0/+1 until end of turn (Battle Cry)', () => {
    const game = table()
    const blocker = game.put('Grizzly Bears', 'blocker', 2)
    game.cast('Battle Cry')
    game.happen([{ type: 'creature-blocks', cardId: 'blocker', seatId: 2 }])
    expect(deriveCardCharacteristics(blocker, game.state.continuousEffects, game.seats, game.state).toughness).toBe(3)
  })

  it("draws a card when a creature you control dies only if kicked (Warhost's Frenzy)", () => {
    const unkicked = table()
    unkicked.cast("Warhost's Frenzy")
    unkicked.happen([{ type: 'creature-died', cardId: 'mine', seatId: 1 }])
    expect(unkicked.seats[0].handCards).toHaveLength(0)
    const kicked = table()
    kicked.cast("Warhost's Frenzy", {}, { costs: { optional: ['kicker'] } })
    kicked.happen([{ type: 'creature-died', cardId: 'theirs', seatId: 2 }])
    expect(kicked.seats[0].handCards).toHaveLength(0)
    kicked.happen([{ type: 'creature-died', cardId: 'mine', seatId: 1 }])
    expect(kicked.seats[0].handCards).toHaveLength(1)
  })

  it('gives control of your permanent to the target player (Donate)', () => {
    const game = table()
    game.put('Hill Giant', 'giant', 1)
    game.cast('Donate', { targetSeatId: 2, secondTargetCardId: 'giant' })
    expect(game.seats[0].battlefieldCards).toHaveLength(0)
    expect(game.seats[1].battlefieldCards.map((card: any) => card.id)).toEqual(['giant'])
  })

  it("refuses an opponent's permanent as Donate's second target", () => {
    const game = table()
    game.put('Hill Giant', 'giant', 2)
    const spell = { ...structuredClone(cards.get('Donate')), id: 'donate', ownerSeatId: 1, rotation: 0 }
    game.seats[0].handCards.push(spell)
    const response: any = castSpell(game.seats, game.state, 1, 'donate', getCardSpellDefinition(spell),
      { targetSeatId: 2, secondTargetCardId: 'giant' }, getBattlefieldTriggeredAbilities)
    expect(response.ok).toBe(false)
  })
})
