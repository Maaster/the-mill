import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
// The public cast, which also answers a Miracle offer.
import { castSpell, createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { performDrawEvent } from '../server/rules-state.mjs'
import { loadCommanderCardMap, loadCommanderCardProfiles } from './support/game-fixtures'

// SB4: Escalate (702.120a) on imported modal spells, and Miracle (702.94a) on
// imported spells and permanent cards (the catalog's structured Miracle cost,
// offered as the card is drawn).
let cards: Map<string, any>

beforeAll(async () => {
  const names = ['Borrowed Grace', 'Borrowed Malevolence', 'Thunderous Wrath', 'Sister Repentia', 'Grizzly Bears', 'Forest']
  cards = await loadCommanderCardMap(names)
  // The catalog's structured keyword costs (the live catalog carries them on each card).
  for (const profile of await loadCommanderCardProfiles(names)) {
    if (Object.keys(profile.keywordCosts ?? {}).length) cards.get(profile.name).keywordCosts = profile.keywordCosts
  }
})

const EMPTY = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: [1, 2, 3].map((index) => copy('Forest', `deck-${id}-${index}`, id)), manaCounters: { ...EMPTY } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const resolve = () => {
    while (state.stack.length > 0 && !state.pendingKeywordChoice) {
      const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
    }
  }
  const cast = (spell: any, targets: any = {}, choices: any = {}) => {
    if (!seats[0].handCards.includes(spell)) seats[0].handCards.push(spell)
    refreshBattlefieldRuleEffects(seats, state)
    return castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), targets,
      getBattlefieldTriggeredAbilities, choices) as any
  }
  const stats = (id: string) => {
    refreshBattlefieldRuleEffects(seats, state)
    const card = seats.flatMap((seat) => seat.battlefieldCards).find((entry: any) => entry.id === id)
    const derived: any = deriveCardCharacteristics(card, state.continuousEffects, seats, state)
    return [Number(derived.power), Number(derived.toughness)]
  }
  return { seats, state, copy, cast, resolve, stats }
}

describe('Escalate on an imported spell', () => {
  it('casts Borrowed Grace with both modes for {2}{W} plus {1}{W}', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Grizzly Bears', 'bears'))
    const grace = game.copy('Borrowed Grace', 'grace')
    game.seats[0].manaCounters = { ...EMPTY, white: 2, colorless: 2 }
    expect(game.cast(grace, {}, { modeIndexes: [0, 1] }).ok).toBe(false)
    game.seats[0].manaCounters = { ...EMPTY, white: 2, colorless: 3 }
    const response = game.cast(grace, {}, { modeIndexes: [0, 1] })
    expect(response.ok, response.error).toBe(true)
    expect(game.seats[0].manaCounters).toEqual(EMPTY)
    game.resolve()
    expect(game.stats('bears')).toEqual([4, 4])
  })

  it('casts Borrowed Malevolence with one mode for {B}, and both on two creatures for {2}{B}', () => {
    const one = table()
    one.seats[1].battlefieldCards.push(one.copy('Grizzly Bears', 'their-bears', 2))
    one.seats[0].manaCounters = { ...EMPTY, black: 1 }
    const single = one.cast(one.copy('Borrowed Malevolence', 'malevolence'), {}, { modeIndexes: [1],
      modeTargets: { 1: { targetCardId: 'their-bears' } } })
    expect(single.ok, single.error).toBe(true)
    one.resolve()
    expect(one.stats('their-bears')).toEqual([1, 1])
    const both = table()
    both.seats[0].battlefieldCards.push(both.copy('Grizzly Bears', 'bears'))
    both.seats[1].battlefieldCards.push(both.copy('Grizzly Bears', 'their-bears', 2))
    both.seats[0].manaCounters = { ...EMPTY, black: 1, colorless: 2 }
    const twice = both.cast(both.copy('Borrowed Malevolence', 'malevolence'), {}, { modeIndexes: [0, 1],
      modeTargets: { 0: { targetCardId: 'bears' }, 1: { targetCardId: 'their-bears' } } })
    expect(twice.ok, twice.error).toBe(true)
    expect(both.seats[0].manaCounters).toEqual(EMPTY)
    both.resolve()
    expect(both.stats('bears')).toEqual([3, 3])
    expect(both.stats('their-bears')).toEqual([1, 1])
  })
})

describe('Miracle on an imported card', () => {
  it('offers Thunderous Wrath for {R} when it is your first draw, and casts it for that cost', () => {
    const game = table()
    game.seats[0].mainDeck.push(game.copy('Thunderous Wrath', 'wrath'))
    game.seats[0].manaCounters = { ...EMPTY, red: 1 }
    expect(performDrawEvent(game.seats, game.state, 1, 1).drawnCount).toBe(1)
    expect(game.state.pendingKeywordChoice).toMatchObject({ chooserSeatId: 1,
      decision: { type: 'castOffer', options: [expect.objectContaining({ id: 'wrath', zone: 'hand', manaCost: expect.objectContaining({ red: 1 }) })] } })
    const wrath = game.seats[0].handCards.find((card: any) => card.id === 'wrath')
    const response = game.cast(wrath, { targetSeatId: 2 }, { sourceZone: 'effect' })
    expect(response.ok, response.error).toBe(true)
    expect(game.seats[0].manaCounters).toEqual(EMPTY)
    game.resolve()
    expect(game.seats[1].lifeTotal).toBe(15)
  })

  it('offers Sister Repentia for {W}{B} on the first draw only; declined, it stays in hand', () => {
    const game = table()
    game.seats[0].mainDeck.push(game.copy('Sister Repentia', 'repentia'))
    performDrawEvent(game.seats, game.state, 1, 1)
    expect(game.state.pendingKeywordChoice?.decision?.options?.[0]).toMatchObject({ id: 'repentia',
      manaCost: expect.objectContaining({ white: 1, black: 1, generic: 0 }) })
    expect(resolvePendingKeywordChoice(game.seats, game.state, 1, { value: 'decline' }).ok).toBe(true)
    expect(game.seats[0].handCards.map((card: any) => card.id)).toEqual(['repentia'])
    // Not on a later draw: the first card drawn this turn was a Forest.
    const later = table()
    performDrawEvent(later.seats, later.state, 1, 1)
    expect(later.state.pendingKeywordChoice).toBeFalsy()
    later.seats[0].mainDeck.push(later.copy('Sister Repentia', 'repentia'))
    performDrawEvent(later.seats, later.state, 1, 1)
    expect(later.seats[0].handCards.map((card: any) => card.id)).toContain('repentia')
    expect(later.state.pendingKeywordChoice).toBeFalsy()
  })
})
