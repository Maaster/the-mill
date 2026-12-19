import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolvePendingKeywordChoice, resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// EK5: conspire (702.78) and casualty (702.153) copy the spell, and "you may
// choose a new target for the copy": the copy's controller keeps the target or
// picks another legal one.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Burn Trail', "Light 'Em Up", 'Raging Goblin', 'Goblin Piker', 'Grizzly Bears', 'Hill Giant'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2, 3].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const cast = (name: string, targets: Record<string, unknown>, choices: Record<string, unknown>) => {
    const card = copy(name, 'spell')
    seats[0].handCards.push(card)
    return castSpell(seats, state, 1, card.id, getCardSpellDefinition(card), targets, getBattlefieldTriggeredAbilities, choices) as any
  }
  // Resolve the stack, answering each copy-target choice with the given values in turn.
  const resolveAll = (answers: string[] = []) => {
    for (let guard = 0; state.stack.length > 0 || state.pendingKeywordChoice; guard += 1) {
      expect(guard).toBeLessThan(20)
      if (state.pendingKeywordChoice) {
        const value = answers.shift()
        expect(value, 'an answer for the copy target choice').toBeDefined()
        const answered: any = resolvePendingKeywordChoice(seats, state, 1, { value })
        expect(answered.ok, answered.error).toBe(true)
        continue
      }
      const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
    }
  }
  return { seats, state, copy, cast, resolveAll }
}

describe('conspire with a new target for the copy (Burn Trail)', () => {
  it('taps two red creatures, copies the spell and lets the copy target another player', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Raging Goblin', 'goblin-a'), game.copy('Goblin Piker', 'goblin-b'))
    const cast = game.cast('Burn Trail', { targetSeatId: 2 }, { conspireCardIds: ['goblin-a', 'goblin-b'] })
    expect(cast.ok, cast.error).toBe(true)
    expect(game.seats[0].battlefieldCards.map((card: any) => card.rotation)).toEqual([90, 90])
    // The copy resolves first: it changes its target to seat 3; the original keeps seat 2.
    game.resolveAll(['3'])
    expect(game.seats.map((seat) => seat.lifeTotal)).toEqual([20, 17, 17])
  })

  it('may keep the same target', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Raging Goblin', 'goblin-a'), game.copy('Goblin Piker', 'goblin-b'))
    expect(game.cast('Burn Trail', { targetSeatId: 2 }, { conspireCardIds: ['goblin-a', 'goblin-b'] }).ok).toBe(true)
    game.resolveAll(['keep'])
    expect(game.seats.map((seat) => seat.lifeTotal)).toEqual([20, 14, 20])
  })

  it('refuses creatures that share no color with the spell', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Grizzly Bears', 'bears'), game.copy('Raging Goblin', 'goblin-a'))
    expect(game.cast('Burn Trail', { targetSeatId: 2 }, { conspireCardIds: ['bears', 'goblin-a'] }).ok).toBe(false)
  })
})

describe("casualty with a new target for the copy (Light 'Em Up)", () => {
  it('sacrifices a creature with power 2 or greater and the copy damages another creature', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Hill Giant', 'giant'))
    game.seats[1].battlefieldCards.push(game.copy('Grizzly Bears', 'bears-a', 2), game.copy('Grizzly Bears', 'bears-b', 2))
    const cast = game.cast("Light 'Em Up", { targetCardId: 'bears-a' }, { casualtySacrificeCardId: 'giant' })
    expect(cast.ok, cast.error).toBe(true)
    game.resolveAll(['bears-b'])
    expect(game.seats[1].graveyardCards.map((card: any) => card.id).sort()).toEqual(['bears-a', 'bears-b'])
    expect(game.seats[0].graveyardCards.map((card: any) => card.id).sort()).toEqual(['giant', 'spell'])
  })
})
