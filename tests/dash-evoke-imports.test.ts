import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { advanceCombatStep } from '../server/combat-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// SB1: Dash (702.109a) and Evoke (702.74a) on imported creature cards: the
// permanent spell's alternative cost, read by the engine's Dash and Evoke
// cast options.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Goblin Heelcutter', 'Pitiless Horde', 'Shriekmaw', 'Nulldrifter',
    'Grizzly Bears', 'Forest'])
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
  const cast = (spell: any, choices: any = {}) => {
    seats[0].handCards.push(spell)
    refreshBattlefieldRuleEffects(seats, state)
    const response: any = castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), {},
      getBattlefieldTriggeredAbilities, choices)
    if (!response.ok) seats[0].handCards = seats[0].handCards.filter((card: any) => card.id !== spell.id)
    return response
  }
  const ids = (seat: any, zone = 'battlefieldCards') => seat[zone].map((card: any) => card.id)
  return { seats, state, copy, cast, resolve, ids }
}

describe('Dash on an imported creature', () => {
  it('casts Goblin Heelcutter for {2}{R}, gives it haste and returns it at the next end step', () => {
    const game = table()
    expect((getCardSpellDefinition(cards.get('Goblin Heelcutter')) as any)?.dashCost).toEqual({ generic: 2, red: 1 })
    game.seats[0].manaCounters = { ...EMPTY, red: 1, colorless: 1 }
    expect(game.cast(game.copy('Goblin Heelcutter', 'heelcutter'), { dash: true }).ok).toBe(false)
    game.seats[0].manaCounters = { ...EMPTY, red: 1, colorless: 2 }
    expect(game.cast(game.copy('Goblin Heelcutter', 'heelcutter'), { dash: true }).ok).toBe(true)
    expect(game.seats[0].manaCounters).toEqual(EMPTY)
    game.resolve()
    expect(game.seats[0].battlefieldCards[0]).toMatchObject({ id: 'heelcutter', dashHasteUntilTurnEnd: true,
      dashReturnTurnNumber: 2 })
    const postcombat = advanceCombatStep(game.seats, { ...game.state, step: 'endOfCombat', damageResolved: true },
      getBattlefieldTriggeredAbilities)
    const endStep = advanceCombatStep(game.seats, postcombat.turnState, getBattlefieldTriggeredAbilities)
    expect(endStep.turnState.step).toBe('endStep')
    expect(endStep.queuedTriggerCount).toBe(1)
    expect(resolveTopOfStack(game.seats, endStep.turnState, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(game.ids(game.seats[0])).toEqual([])
    expect(game.ids(game.seats[0], 'handCards')).toEqual(['heelcutter'])
  })

  it('casts Pitiless Horde for its mana cost without dash: no haste, and it stays', () => {
    const game = table()
    game.seats[0].manaCounters = { ...EMPTY, black: 1, colorless: 2 }
    expect(game.cast(game.copy('Pitiless Horde', 'horde')).ok).toBe(true)
    game.resolve()
    const horde = game.seats[0].battlefieldCards[0]
    expect(horde.id).toBe('horde')
    expect(horde.dashHasteUntilTurnEnd).toBeUndefined()
    expect(horde.dashReturnTurnNumber).toBeUndefined()
  })
})

describe('Evoke on an imported creature', () => {
  it('evokes Shriekmaw for {1}{B}: it destroys the target and is sacrificed', () => {
    const game = table()
    game.seats[1].battlefieldCards.push(game.copy('Grizzly Bears', 'bears', 2))
    game.seats[0].manaCounters = { ...EMPTY, black: 1 }
    expect(game.cast(game.copy('Shriekmaw', 'shriekmaw'), { evoke: true }).ok).toBe(false)
    game.seats[0].manaCounters = { ...EMPTY, black: 1, colorless: 1 }
    expect(game.cast(game.copy('Shriekmaw', 'shriekmaw'), { evoke: true }).ok).toBe(true)
    expect(game.seats[0].manaCounters).toEqual(EMPTY)
    game.resolve()
    expect(game.state.pendingKeywordChoice?.decision).toMatchObject({ type: 'chooseOption',
      options: [expect.objectContaining({ value: 'bears' })] })
    const answered: any = resolvePendingKeywordChoice(game.seats, game.state, 1, { value: 'bears' })
    expect(answered.ok, answered.error).toBe(true)
    game.resolve()
    expect(game.ids(game.seats[1])).toEqual([])
    expect(game.ids(game.seats[1], 'graveyardCards')).toEqual(['bears'])
    expect(game.ids(game.seats[0])).toEqual([])
    expect(game.ids(game.seats[0], 'graveyardCards')).toEqual(['shriekmaw'])
  })

  it('evokes Nulldrifter for {2}{U}: its cast trigger draws two, and it is sacrificed on entry', () => {
    const game = table()
    game.seats[0].manaCounters = { ...EMPTY, blue: 1, colorless: 2 }
    expect(game.cast(game.copy('Nulldrifter', 'nulldrifter'), { evoke: true }).ok).toBe(true)
    game.resolve()
    expect(game.ids(game.seats[0], 'handCards')).toHaveLength(2)
    expect(game.ids(game.seats[0])).toEqual([])
    expect(game.ids(game.seats[0], 'graveyardCards')).toEqual(['nulldrifter'])
  })

  it('keeps a Shriekmaw cast for its mana cost on the battlefield', () => {
    const game = table()
    game.seats[0].manaCounters = { ...EMPTY, black: 1, colorless: 4 }
    expect(game.cast(game.copy('Shriekmaw', 'shriekmaw')).ok).toBe(true)
    game.resolve()
    expect(game.ids(game.seats[0])).toEqual(['shriekmaw'])
  })
})
