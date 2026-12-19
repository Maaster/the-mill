import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { destroyPermanentForRules } from '../server/rules-state.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// KA4: earthbend N (target land you control becomes a 0/0 creature with haste
// that's still a land, with N +1/+1 counters; it returns tapped when it dies or
// is exiled) and endure N (701.63: N +1/+1 counters on it, or an N/N Spirit).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Earthbending Lesson', 'Cracked Earth Technique', "Beifong's Bounty Hunters",
    'Fortress Kin-Guard', 'Grizzly Bears', 'Craw Wurm', 'Forest', 'Plains'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId: number) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true, handCards: [],
    battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: [1, 2, 3].map((index) => copy('Forest', `deck-${id}-${index}`, id)),
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const resolve = () => {
    while (state.stack.length > 0 && !state.pendingKeywordChoice) {
      const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
    }
  }
  const put = (seat: number, name: string, id: string) => {
    const card = copy(name, id, seat)
    seats[seat - 1].battlefieldCards.push(card)
    return card
  }
  const cast = (name: string, targets: any = {}) => {
    const spell = copy(name, `spell-${name}`, 1)
    seats[0].handCards.push(spell)
    const response: any = castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), targets, getBattlefieldTriggeredAbilities)
    expect(response.ok, response.error).toBe(true)
    resolve()
  }
  const queue = (events: any[]) => {
    queueTriggeredAbilities(seats, state, events, getBattlefieldTriggeredAbilities(seats, events, state))
  }
  const answer = (response: any) => {
    const answered: any = resolvePendingKeywordChoice(seats, state, 1, response)
    expect(answered.ok, answered.error).toBe(true)
    resolve()
  }
  const characteristics = (card: any) => deriveCardCharacteristics(card, state.continuousEffects, seats, state)
  return { seats, state, put, cast, queue, answer, resolve, characteristics }
}

describe('earthbend', () => {
  it('Earthbending Lesson: the land becomes a 4/4 creature with haste, and returns tapped when it dies', () => {
    const game = table()
    const forest = game.put(1, 'Forest', 'forest')
    game.cast('Earthbending Lesson', { targetCardId: 'forest' })
    const animated = game.characteristics(forest)
    expect(animated.typeLine).toMatch(/\bLand\b.*\bCreature\b|\bCreature\b.*\bLand\b/)
    expect([animated.power, animated.toughness]).toEqual([4, 4])
    expect(animated.keywords).toContain('Haste')
    const left: any = destroyPermanentForRules(game.seats, game.state, forest.id)
    game.queue([left.event])
    game.resolve()
    const returned = game.seats[0].battlefieldCards.find((card: any) => card.id === 'forest')
    expect(returned).toMatchObject({ rotation: 90 })
    expect(game.characteristics(returned).typeLine).not.toMatch(/\bCreature\b/)
  })

  it('Cracked Earth Technique may earthbend the same land twice, then you gain 3 life', () => {
    const game = table()
    const forest = game.put(1, 'Forest', 'forest')
    game.put(2, 'Plains', 'their-land')
    game.cast('Cracked Earth Technique', { targetCardId: 'forest', secondTargetCardId: 'forest' })
    expect(forest.plusOneCounters).toBe(6)
    expect(game.seats[0].lifeTotal).toBe(23)
    const theirs = table()
    theirs.put(2, 'Plains', 'their-land')
    theirs.put(1, 'Forest', 'forest')
    const spell = { ...structuredClone(cards.get('Cracked Earth Technique')), id: 'spell', ownerSeatId: 1 }
    theirs.seats[0].handCards.push(spell)
    expect((castSpell(theirs.seats, theirs.state, 1, spell.id, getCardSpellDefinition(spell),
      { targetCardId: 'their-land', secondTargetCardId: 'forest' }) as any).ok).toBe(false)
  })

  it('Beifong\'s Bounty Hunters earthbends X, the dying creature\'s power', () => {
    const game = table()
    game.put(1, "Beifong's Bounty Hunters", 'hunters')
    const forest = game.put(1, 'Forest', 'forest')
    game.put(1, 'Craw Wurm', 'wurm')
    game.put(2, 'Plains', 'their-land')
    const left: any = destroyPermanentForRules(game.seats, game.state, 'wurm')
    game.queue([left.event])
    // The trigger's target, chosen as it is put on the stack: only your land.
    expect(game.state.pendingKeywordChoice?.decision).toMatchObject({ type: 'chooseOption', options: [{ value: 'forest' }] })
    game.answer({ value: 'forest' })
    expect(forest.plusOneCounters).toBe(Number(cards.get('Craw Wurm').power))
  })
})

describe('endure', () => {
  const enter = (mode: string) => {
    const game = table()
    const guard = game.put(1, 'Fortress Kin-Guard', 'guard')
    game.queue([{ type: 'permanent-entered', cardId: guard.id, seatId: 1 }])
    game.resolve()
    expect(game.state.pendingKeywordChoice?.decision).toMatchObject({ type: 'chooseMode', min: 1, max: 1 })
    game.answer({ values: [mode] })
    return { game, guard }
  }

  it('Fortress Kin-Guard endures 1: a +1/+1 counter on it, or a 1/1 white Spirit token', () => {
    const counters = enter('0')
    expect(counters.guard.plusOneCounters).toBe(1)
    expect(counters.game.seats[0].battlefieldCards.filter((card: any) => card.isToken)).toEqual([])
    const token = enter('1')
    expect(token.guard.plusOneCounters ?? 0).toBe(0)
    const [spirit] = token.game.seats[0].battlefieldCards.filter((card: any) => card.isToken)
    expect(spirit).toMatchObject({ name: 'Spirit' })
    const characteristics = token.game.characteristics(spirit)
    expect([characteristics.power, characteristics.toughness, characteristics.colors]).toEqual([1, 1, ['W']])
  })
})
