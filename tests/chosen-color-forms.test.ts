import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility, queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// CX1: "choose a color" before a targeted step (Addle, Persecute), in a
// counted amount (Rith, Treva), after a paid trigger cost (Crosis), and "the
// color or colors of your choice" (Prismatic Lace, Quickchange, Dream Coat,
// Shyft).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Addle', 'Persecute', 'Prismatic Lace', 'Quickchange', 'Dream Coat', 'Shyft',
    'Rith, the Awakener', 'Treva, the Renewer', 'Crosis, the Purger', 'Grizzly Bears', 'Hill Giant', 'Lightning Bolt',
    'Shock', 'Giant Growth', 'Island', 'Merfolk of the Pearl Trident'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId: number) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [copy('Island', `deck-${id}`, id)],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const put = (seat: number, name: string, id: string, extra: any = {}) => {
    const permanent = { ...copy(name, id, seat), ...extra }
    seats[seat - 1].battlefieldCards.push(permanent)
    return permanent
  }
  const hand = (seat: number, name: string, id: string) => {
    const held = copy(name, id, seat)
    seats[seat - 1].handCards.push(held)
    return held
  }
  // Resolve the stack, answering each decision in turn: a color name, a list
  // of color modes ('0'-'4', white to green), or 'pay' / 'decline'.
  const resolveAll = (answers: any[]) => {
    const decisions: any[] = []
    while (state.stack.length > 0 || state.pendingKeywordChoice) {
      const choice = state.pendingKeywordChoice
      if (choice) {
        decisions.push(choice.decision)
        const answer = answers.shift()
        const response = resolvePendingKeywordChoice(seats, state, choice.chooserSeatId,
          Array.isArray(answer) ? { values: answer } : { value: answer })
        expect(response.ok, response.error).toBe(true)
        continue
      }
      const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
    }
    expect(answers).toEqual([])
    return decisions
  }
  const cast = (name: string, id: string, targets: any = {}) => {
    const spell = hand(1, name, id)
    const response: any = castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), targets, getBattlefieldTriggeredAbilities)
    expect(response.ok, response.error).toBe(true)
  }
  const trigger = (event: any) => {
    expect(queueTriggeredAbilities(seats, state, [event], getBattlefieldTriggeredAbilities(seats, [event], state))).toBe(1)
  }
  const colors = (card: any) => deriveCardCharacteristics(card, state.continuousEffects, seats, state).colors
  const ids = (zone: any[]) => zone.map((card: any) => card.id).sort()
  return { seats, state, put, hand, cast, trigger, resolveAll, colors, ids }
}

describe('a chosen color before a targeted step', () => {
  it('reveals the target player\'s hand and discards the card you choose of that color (Addle)', () => {
    const game = table()
    game.hand(2, 'Lightning Bolt', 'bolt')
    game.hand(2, 'Shock', 'shock')
    game.hand(2, 'Giant Growth', 'growth')
    game.cast('Addle', 'addle', { targetSeatId: 2 })
    const decisions = game.resolveAll(['red', 'shock'])
    expect(decisions[0]).toMatchObject({ type: 'chooseOption', prompt: 'Choose a color.' })
    // Only the red cards are offered.
    expect(decisions[1].options.map((option: any) => option.id).sort()).toEqual(['bolt', 'shock'])
    expect(game.ids(game.seats[1].graveyardCards)).toEqual(['shock'])
    expect(game.ids(game.seats[1].handCards)).toEqual(['bolt', 'growth'])
  })

  it('discards every card of the chosen color from the target player\'s hand (Persecute)', () => {
    const game = table()
    game.hand(2, 'Lightning Bolt', 'bolt')
    game.hand(2, 'Shock', 'shock')
    game.hand(2, 'Giant Growth', 'growth')
    game.cast('Persecute', 'persecute', { targetSeatId: 2 })
    game.resolveAll(['red'])
    expect(game.ids(game.seats[1].graveyardCards)).toEqual(['bolt', 'shock'])
    expect(game.ids(game.seats[1].handCards)).toEqual(['growth'])
  })
})

describe('a chosen color in a counted amount, after a paid trigger cost', () => {
  const combatDamage = (sourceCardId: string) => ({ type: 'damage-dealt', sourceCardId, targetSeatId: 2, amount: 6, combatDamage: true })

  it('creates a Saproling for each permanent of the chosen color (Rith, the Awakener)', () => {
    const game = table()
    game.put(1, 'Rith, the Awakener', 'rith')
    game.put(1, 'Grizzly Bears', 'bears')
    game.put(2, 'Hill Giant', 'giant')
    game.put(2, 'Merfolk of the Pearl Trident', 'merfolk')
    game.trigger(combatDamage('rith'))
    game.resolveAll(['pay', 'green'])
    // Rith (red, green and white) and the Bears are green.
    const saprolings = game.seats[0].battlefieldCards.filter((card: any) => card.isToken)
    expect(saprolings).toHaveLength(2)
    expect(game.colors(saprolings[0])).toEqual(['G'])
  })

  it('gains 1 life for each permanent of the chosen color, only when paid (Treva, the Renewer)', () => {
    const game = table()
    game.put(1, 'Treva, the Renewer', 'treva')
    game.put(2, 'Merfolk of the Pearl Trident', 'merfolk')
    game.trigger(combatDamage('treva'))
    game.resolveAll(['pay', 'blue'])
    expect(game.seats[0].lifeTotal).toBe(22)
    game.trigger(combatDamage('treva'))
    game.resolveAll(['decline'])
    expect(game.seats[0].lifeTotal).toBe(22)
  })

  it('has the player dealt damage reveal their hand and discard the cards of the chosen color (Crosis, the Purger)', () => {
    const game = table()
    game.put(1, 'Crosis, the Purger', 'crosis')
    game.hand(2, 'Lightning Bolt', 'bolt')
    game.hand(2, 'Giant Growth', 'growth')
    game.trigger(combatDamage('crosis'))
    game.resolveAll(['pay', 'green'])
    expect(game.ids(game.seats[1].graveyardCards)).toEqual(['growth'])
    expect(game.ids(game.seats[1].handCards)).toEqual(['bolt'])
  })
})

describe('the color or colors of your choice', () => {
  it('makes the target permanent exactly the chosen colors, indefinitely (Prismatic Lace)', () => {
    const game = table()
    const giant = game.put(2, 'Hill Giant', 'giant')
    game.cast('Prismatic Lace', 'lace', { targetCardId: 'giant' })
    const decisions = game.resolveAll([['0', '4']])
    expect(decisions[0]).toMatchObject({ type: 'chooseMode', min: 1, max: 5 })
    expect(game.colors(giant).sort()).toEqual(['G', 'W'])
    // It lasts beyond the turn.
    game.state.continuousEffects = game.state.continuousEffects.filter((effect: any) => effect.duration !== 'untilEndOfTurn')
    expect(game.colors(giant).sort()).toEqual(['G', 'W'])
  })

  it('changes the target creature\'s colors until end of turn, then draws (Quickchange)', () => {
    const game = table()
    const bears = game.put(1, 'Grizzly Bears', 'bears')
    game.cast('Quickchange', 'quickchange', { targetCardId: 'bears' })
    game.resolveAll([['1']])
    expect(game.colors(bears)).toEqual(['U'])
    expect(game.ids(game.seats[0].handCards)).toEqual(['deck-1'])
    game.state.continuousEffects = game.state.continuousEffects.filter((effect: any) => effect.duration !== 'untilEndOfTurn')
    expect(game.colors(bears)).toEqual(['G'])
  })

  it('makes the enchanted creature the chosen colors, once each turn (Dream Coat)', () => {
    const game = table()
    const bears = game.put(1, 'Grizzly Bears', 'bears')
    game.put(1, 'Dream Coat', 'coat', { attachedToCardId: 'bears' })
    const response: any = activateLandAbility(game.seats, game.state, 1, 'coat', 0)
    expect(response.ok, response.error).toBe(true)
    game.resolveAll([['2', '3']])
    expect(game.colors(bears).sort()).toEqual(['B', 'R'])
    expect((activateLandAbility(game.seats, game.state, 1, 'coat', 0) as any).ok).toBe(false)
  })

  it('may have Shyft become the chosen colors at the beginning of your upkeep (Shyft)', () => {
    const game = table()
    const shyft = game.put(1, 'Shyft', 'shyft')
    game.state.step = 'upkeep'
    game.trigger({ type: 'upkeep-begins', cardId: 'shyft', seatId: 1 })
    game.resolveAll(['yes', ['0']])
    expect(game.colors(shyft)).toEqual(['W'])
    game.trigger({ type: 'upkeep-begins', cardId: 'shyft', seatId: 1 })
    game.resolveAll(['no'])
    expect(game.colors(shyft)).toEqual(['W'])
  })
})
