import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility, queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'
import { targetCardIds } from './support/trigger-targets'

// SU5: doubling a creature's power (and toughness): it gets +X/+0 where X is
// its power as the spell or ability resolves (701.10d), then the bonus is fixed.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Unleash Fury', "Nylea's Colossus", 'Reckless Amplimancer', 'Tifa Lockhart', 'Giant Growth',
    'Hill Giant', 'Forest'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 3, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const put = (name: string, id: string) => {
    const permanent = copy(name, id)
    seats[0].battlefieldCards.push(permanent)
    return permanent
  }
  const resolveAll = () => {
    for (let guard = 0; state.stack.length > 0; guard += 1) {
      expect(guard).toBeLessThan(10)
      const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
    }
  }
  const cast = (name: string, targetCardId: string) => {
    const spell = copy(name, `${name}-spell`)
    seats[0].handCards.push(spell)
    const response: any = castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), { targetCardId }, getBattlefieldTriggeredAbilities)
    expect(response.ok, response.error).toBe(true)
    resolveAll()
  }
  const stats = (permanent: any) => {
    const derived: any = deriveCardCharacteristics(permanent, state.continuousEffects, seats, state)
    return [derived.power, derived.toughness]
  }
  return { seats, state, put, cast, resolveAll, stats }
}

describe("doubling a creature's power", () => {
  it('doubles the power of a pumped creature, and the bonus stays fixed (Unleash Fury)', () => {
    const game = table()
    const giant = game.put('Hill Giant', 'giant')
    game.cast('Giant Growth', 'giant')
    expect(game.stats(giant)).toEqual([6, 6])
    game.cast('Unleash Fury', 'giant')
    expect(game.stats(giant)).toEqual([12, 6])
  })

  it("doubles the source's power and toughness (Reckless Amplimancer)", () => {
    const game = table()
    const elf = game.put('Reckless Amplimancer', 'elf')
    const before = game.stats(elf)
    const activated: any = activateLandAbility(game.seats, game.state, 1, 'elf', 0)
    expect(activated.ok, activated.error).toBe(true)
    game.resolveAll()
    expect(game.stats(elf)).toEqual(before.map((value: number) => value * 2))
  })

  it("doubles the target's power and toughness when an enchantment enters (Nylea's Colossus)", () => {
    const game = table()
    game.put("Nylea's Colossus", 'colossus')
    const giant = game.put('Hill Giant', 'giant')
    const event = { type: 'permanent-entered', cardId: 'colossus', seatId: 1, typeLine: 'Enchantment Creature — Giant' }
    queueTriggeredAbilities(game.seats, game.state, [event], getBattlefieldTriggeredAbilities(game.seats, [event], game.state))
    expect(targetCardIds(game.state)).toContain('giant')
    const answered: any = resolvePendingKeywordChoice(game.seats, game.state, 1, { value: 'giant' })
    expect(answered.ok, answered.error).toBe(true)
    game.resolveAll()
    expect(game.stats(giant)).toEqual([6, 6])
  })

  it('doubles its own power on landfall (Tifa Lockhart)', () => {
    const game = table()
    const tifa = game.put('Tifa Lockhart', 'tifa')
    const [power] = game.stats(tifa)
    const forest = game.put('Forest', 'forest')
    const event = { type: 'permanent-entered', cardId: forest.id, seatId: 1, typeLine: 'Basic Land — Forest' }
    expect(queueTriggeredAbilities(game.seats, game.state, [event], getBattlefieldTriggeredAbilities(game.seats, [event], game.state))).toBe(1)
    game.resolveAll()
    expect(game.stats(tifa)[0]).toBe(power * 2)
  })
})
