import { beforeAll, describe, expect, it } from 'vitest'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { getCounterAmount } from '../server/rules-state/rules-counters.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolvePendingKeywordChoice, resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// Untargeted spell and ability effects read as sub-ability steps (SA1):
// amass, mana, proliferate and investigate as a spell's or ability's main effect.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Relentless Advance', 'Channel the Suns', 'Steady Progress', 'Floodhound',
    'Grizzly Bears', 'Forest'])
})

function table() {
  const copy = (name: string, id: string) =>
    ({ ...structuredClone(cards.get(name)), id, ownerSeatId: 1, rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  for (let index = 0; index < 4; index += 1) seats[0].mainDeck.push(copy('Forest', `deck-${index}`))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }
  const resolve = (answer: (choice: any) => object = () => ({ value: 'decline' })) => {
    while (state.stack.length || state.pendingKeywordChoice) {
      if (state.pendingKeywordChoice) {
        const answered: any = resolvePendingKeywordChoice(seats, state, 1, answer(state.pendingKeywordChoice))
        expect(answered.ok, answered.error).toBe(true)
        continue
      }
      const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
    }
  }
  const cast = (name: string) => {
    const card = copy(name, `spell-${name}`)
    seats[0].handCards.push(card)
    const result: any = castSpell(seats, state, 1, card.id, getCardSpellDefinition(card), {}, getBattlefieldTriggeredAbilities, {})
    expect(result.ok, result.error).toBe(true)
  }
  return { seats, state, copy, cast, resolve }
}

describe('untargeted main effects read as steps', () => {
  it('amasses from a spell (Relentless Advance)', () => {
    const game = table()
    game.cast('Relentless Advance')
    game.resolve()
    const army = game.seats[0].battlefieldCards.find((card: any) => /Army/.test(card.type_line ?? card.typeLine ?? ''))
    expect(army).toBeDefined()
    expect(getCounterAmount(army, '+1/+1')).toBe(3)
  })

  it('adds five colors of mana from a spell (Channel the Suns)', () => {
    const game = table()
    game.cast('Channel the Suns')
    const before = { ...game.seats[0].manaCounters }
    game.resolve()
    for (const color of ['white', 'blue', 'black', 'red', 'green']) {
      expect(game.seats[0].manaCounters[color], color).toBe(before[color] + 1)
    }
  })

  it('proliferates the chosen permanents, then draws (Steady Progress)', () => {
    const game = table()
    const bear = game.copy('Grizzly Bears', 'bear')
    bear.plusOneCounters = 1
    game.seats[0].battlefieldCards.push(bear)
    game.cast('Steady Progress')
    game.resolve((choice) => choice.decision?.type === 'chooseObjects' ? { cardIds: ['bear'] } : { value: 'decline' })
    expect(getCounterAmount(bear, '+1/+1')).toBe(2)
    expect(game.seats[0].handCards).toHaveLength(1)
  })

  it('investigates from an activated ability (Floodhound)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Floodhound', 'hound'))
    const activated: any = activateLandAbility(game.seats, game.state, 1, 'hound', 0)
    expect(activated.ok, activated.error).toBe(true)
    game.resolve()
    expect(game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Clue')).toHaveLength(1)
  })
})
