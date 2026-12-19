import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState, queueTriggeredAbilities } from '../server/rules-engine.mjs'
import { resolvePendingKeywordChoice, resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// ZC21: behavior tests for imported mapping families that had none: "whenever
// you activate an exhaust ability" (Adrenaline Jockey), "whenever a Knight you
// control deals combat damage to a player" (Exsanguinator Cavalry), "whenever
// enchanted creature deals combat damage to an opponent" (Sleeper's Robe) and
// "cast this spell only if an opponent cast a creature spell this turn" (Lure of Prey).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Adrenaline Jockey', 'Exsanguinator Cavalry', "Sleeper's Robe", 'Lure of Prey',
    'Grizzly Bears', 'Knight of Grace', 'Llanowar Elves'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [{ ...copy('Grizzly Bears', `deck-${id}`, id) }],
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const trigger = (event: any) => {
    refreshBattlefieldRuleEffects(seats, state)
    queueTriggeredAbilities(seats, state, [event], getBattlefieldTriggeredAbilities(seats, [event], state))
  }
  const resolveAll = () => {
    while (state.stack.length) {
      const resolved: any = resolveTopOfStack(seats, state)
      expect(resolved.ok, resolved.error).toBe(true)
      if (state.pendingKeywordChoice) {
        const response: any = resolvePendingKeywordChoice(seats, state, 1, { value: 'yes' })
        expect(response.ok, response.error).toBe(true)
      }
    }
  }
  return { seats, state, copy, trigger, resolveAll }
}

const counters = (card: any) => card.plusOneCounters ?? 0

describe('imported trigger families without a test before ZC21', () => {
  it('puts a +1/+1 counter on it only when you activate an exhaust ability (Adrenaline Jockey)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Adrenaline Jockey', 'jockey'))
    const activation = (seatId: number, label: string, extra: any = {}) => ({ type: 'activated-ability-activated',
      cardId: 'other', sourceCardId: 'other', seatId, sourceControllerSeatId: seatId, isManaAbility: false,
      stackObjectSnapshot: { label, ...extra } })
    game.trigger(activation(1, 'Some Artifact: Draw a card'))
    game.trigger(activation(2, "Rangers' Aetherhive Exhaust", { exhaustAbility: true }))
    expect(game.state.stack).toHaveLength(0)
    game.trigger(activation(1, "Rangers' Aetherhive Exhaust", { exhaustAbility: true }))
    expect(game.state.stack).toHaveLength(1)
    game.resolveAll()
    expect(counters(game.seats[0].battlefieldCards.find((card: any) => card.id === 'jockey'))).toBe(1)
  })

  it('puts a counter on the Knight that dealt combat damage to a player and creates a Blood token (Exsanguinator Cavalry)', () => {
    const game = table()
    game.state.step = 'combatDamage'
    game.seats[0].battlefieldCards.push(game.copy('Exsanguinator Cavalry', 'cavalry'), game.copy('Knight of Grace', 'knight'),
      game.copy('Grizzly Bears', 'bears'))
    game.trigger({ type: 'damage-dealt', sourceCardId: 'bears', targetSeatId: 2, amount: 2, combatDamage: true })
    expect(game.state.stack).toHaveLength(0)
    game.trigger({ type: 'damage-dealt', sourceCardId: 'knight', targetSeatId: 2, amount: 2, combatDamage: true })
    game.resolveAll()
    const battlefield = game.seats[0].battlefieldCards
    expect(counters(battlefield.find((card: any) => card.id === 'knight'))).toBe(1)
    expect(counters(battlefield.find((card: any) => card.id === 'cavalry'))).toBe(0)
    expect(battlefield.filter((card: any) => card.name === 'Blood')).toHaveLength(1)
  })

  it('lets you draw a card when the enchanted creature deals combat damage to an opponent (Sleeper\'s Robe)', () => {
    const game = table()
    game.state.step = 'combatDamage'
    game.seats[0].battlefieldCards.push(game.copy('Grizzly Bears', 'bears'), game.copy('Llanowar Elves', 'elves'),
      { ...game.copy("Sleeper's Robe", 'robe'), attachedToCardId: 'bears' })
    game.trigger({ type: 'damage-dealt', sourceCardId: 'elves', targetSeatId: 2, amount: 1, combatDamage: true })
    game.trigger({ type: 'damage-dealt', sourceCardId: 'bears', targetSeatId: 2, amount: 2, combatDamage: false })
    expect(game.state.stack).toHaveLength(0)
    game.trigger({ type: 'damage-dealt', sourceCardId: 'bears', targetSeatId: 2, amount: 2, combatDamage: true })
    game.resolveAll()
    expect(game.seats[0].handCards.map((card: any) => card.id)).toEqual(['deck-1'])
  })

  it('can be cast only after an opponent cast a creature spell this turn (Lure of Prey)', () => {
    const game = table()
    game.seats[0].manaCounters.green = 4
    const lure = game.copy('Lure of Prey', 'lure')
    game.seats[0].handCards.push(lure, game.copy('Grizzly Bears', 'hand-bears'), game.copy('Knight of Grace', 'hand-knight'))
    const cast = () => castSpell(game.seats, game.state, 1, 'lure', getCardSpellDefinition(lure), {}, getBattlefieldTriggeredAbilities) as any
    expect(cast().ok).toBe(false)
    game.state.spellsCastThisTurn = [{ seatId: 1, cardId: 'mine', name: 'Grizzly Bears', typeLine: 'Creature — Bear', colors: ['G'] }]
    expect(cast().ok).toBe(false)
    game.state.spellsCastThisTurn.push({ seatId: 2, cardId: 'theirs', name: 'Grizzly Bears', typeLine: 'Creature — Bear', colors: ['G'] })
    const response = cast()
    expect(response.ok, response.error).toBe(true)
    const resolved: any = resolveTopOfStack(game.seats, game.state)
    expect(resolved.ok, resolved.error).toBe(true)
    const choice: any = game.state.pendingKeywordChoice
    expect(choice).toBeTruthy()
    const options = JSON.stringify(choice)
    expect(options).toContain('hand-bears')
    expect(options).not.toContain('hand-knight')
    const chosen: any = resolvePendingKeywordChoice(game.seats, game.state, 1, { value: 'hand-bears' })
    expect(chosen.ok, chosen.error).toBe(true)
    expect(game.seats[0].battlefieldCards.map((card: any) => card.id)).toEqual(['hand-bears'])
  })
})
