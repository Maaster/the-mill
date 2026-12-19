import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// PC2: "Whenever ..., you may pay {N}. If you do, <effect on a target>": the
// target is chosen as the trigger goes on the stack; paying is offered as it resolves.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Nurturer Initiate', 'Llanowar Elves', 'Embersmith', 'Sol Ring', 'Grizzly Bears', 'Island'])
})

function table(pool: Record<string, number>) {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: [1, 2, 3].map((index) => copy('Island', `deck-${id}-${index}`, id)),
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
  seats[0].manaCounters = { ...seats[0].manaCounters, ...pool }
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const answer = (choice: object) => {
    const answered: any = resolvePendingKeywordChoice(seats, state, 1, choice)
    expect(answered.ok, answered.error).toBe(true)
  }
  const cast = (name: string, id: string) => {
    const spell = copy(name, id)
    seats[0].handCards.push(spell)
    const response: any = castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), {}, getBattlefieldTriggeredAbilities)
    expect(response.ok, response.error).toBe(true)
  }
  const resolveTop = () => {
    const resolved: any = resolveTopOfStack(seats, state)
    expect(resolved.ok, resolved.error).toBe(true)
  }
  const stats = (id: string) => {
    refreshBattlefieldRuleEffects(seats, state)
    const card = seats.flatMap((seat) => seat.battlefieldCards).find((entry: any) => entry.id === id)
    const derived: any = deriveCardCharacteristics(card, state.continuousEffects, seats, state)
    return [derived.power, derived.toughness]
  }
  return { seats, state, copy, answer, cast, resolveTop, stats }
}

describe('a paid trigger with a target', () => {
  it('gives the target creature +1/+1 when you pay {1} (Nurturer Initiate)', () => {
    const game = table({ green: 1, colorless: 1 })
    game.seats[0].battlefieldCards.push(game.copy('Nurturer Initiate', 'initiate'), game.copy('Grizzly Bears', 'bears'))
    game.cast('Llanowar Elves', 'elves')
    // The trigger's target, chosen as it goes on the stack.
    expect(game.state.pendingKeywordChoice.decision).toMatchObject({ type: 'chooseOption' })
    game.answer({ value: 'bears' })
    game.resolveTop()
    expect(game.state.pendingKeywordChoice.decision).toMatchObject({ type: 'payCost', chooserSeatId: 1 })
    game.answer({ value: 'pay' })
    expect(game.stats('bears')).toEqual([3, 3])
    expect(game.seats[0].manaCounters.colorless).toBe(0)
  })

  it('does nothing when you decline (Nurturer Initiate)', () => {
    const game = table({ green: 1, colorless: 1 })
    game.seats[0].battlefieldCards.push(game.copy('Nurturer Initiate', 'initiate'), game.copy('Grizzly Bears', 'bears'))
    game.cast('Llanowar Elves', 'elves')
    game.answer({ value: 'bears' })
    game.resolveTop()
    game.answer({ value: 'decline' })
    expect(game.stats('bears')).toEqual([2, 2])
    expect(game.seats[0].manaCounters.colorless).toBe(1)
  })

  it('deals 1 damage to the target when you pay {1} (Embersmith)', () => {
    const game = table({ colorless: 2 })
    game.seats[0].battlefieldCards.push(game.copy('Embersmith', 'embersmith'))
    game.seats[1].battlefieldCards.push(game.copy('Grizzly Bears', 'bears', 2))
    game.cast('Sol Ring', 'new-ring')
    expect(game.state.pendingKeywordChoice).toBeTruthy()
    game.answer({ value: 'bears' })
    game.resolveTop()
    game.answer({ value: 'pay' })
    expect(game.seats[1].battlefieldCards.find((card: any) => card.id === 'bears').damageMarked).toBe(1)
  })
})
