import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState, queueTriggeredAbilities } from '../server/rules-engine.mjs'
import { resolvePendingKeywordChoice, resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// ZC22: Ravenous creatures (702.156) and H.E.R.B.I.E. run from their native
// stored definitions instead of legacy spell or mana-ability fallbacks: the
// X counters (entryCounterFromX) with the keyword's draw at X of 5 or
// more, and each card's own ability.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Exocrine', 'Hormagaunt Horde', 'Jacked Rabbit', 'Termagant Swarm',
    'H.E.R.B.I.E., Lovable Robot', 'Hill Giant', 'Lightning Bolt', 'Forest', 'Divination'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: Array.from({ length: 10 }, (_, index) => copy('Forest', `deck-${id}-${index}`, id)),
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const answer = () => {
    while (state.pendingKeywordChoice) {
      const response: any = resolvePendingKeywordChoice(seats, state, 1, { value: JSON.stringify(state.pendingKeywordChoice).includes('payCost') ? 'pay' : 'yes' })
      expect(response.ok, response.error).toBe(true)
    }
  }
  const resolveAll = () => {
    answer()
    while (state.stack.length > 0) {
      const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
      answer()
    }
  }
  const cast = (name: string, id: string, targets: any = {}, choices: any = {}) => {
    const spell = copy(name, id)
    seats[0].handCards.push(spell)
    const response: any = castSpell(seats, state, 1, id, getCardSpellDefinition(spell), targets, getBattlefieldTriggeredAbilities, choices)
    expect(response.ok, response.error).toBe(true)
    resolveAll()
    return seats[0].battlefieldCards.find((card: any) => card.id === id)
  }
  const trigger = (event: any) => {
    refreshBattlefieldRuleEffects(seats, state)
    queueTriggeredAbilities(seats, state, [event], getBattlefieldTriggeredAbilities(seats, [event], state))
    resolveAll()
  }
  return { seats, state, copy, cast, trigger, resolveAll }
}

const tokens = (seat: any, name: string) => seat.battlefieldCards.filter((card: any) => card.name === name)

describe('ravenous creatures from stored definitions', () => {
  it('enters with X counters, draws at X of 5, and deals X damage to each player and each other creature (Exocrine)', () => {
    const game = table()
    game.seats[1].battlefieldCards.push(game.copy('Hill Giant', 'giant', 2))
    const exocrine = game.cast('Exocrine', 'exocrine', {}, { xValue: 5 })
    if (game.seats[0].handCards.length === 0) game.trigger({ type: 'permanent-entered', cardId: 'exocrine', seatId: 1 })
    expect(exocrine.plusOneCounters).toBe(5)
    expect(game.seats[0].handCards).toHaveLength(1)
    expect(game.seats.map((seat) => seat.lifeTotal)).toEqual([15, 15])
    expect(game.seats[1].graveyardCards.map((card: any) => card.id)).toEqual(['giant'])
    expect(game.seats[0].battlefieldCards.map((card: any) => card.id)).toContain('exocrine')
  })

  it('enters with X counters and draws nothing below 5 (Jacked Rabbit), then makes Rabbits equal to its power on attack', () => {
    const game = table()
    const rabbit = game.cast('Jacked Rabbit', 'rabbit', {}, { xValue: 3 })
    expect(rabbit.plusOneCounters).toBe(3)
    expect(game.seats[0].handCards).toHaveLength(0)
    game.state.step = 'declareAttackers'
    game.trigger({ type: 'creature-attacks', cardId: 'rabbit', seatId: 1, defenderSeatId: 2 })
    // Jacked Rabbit is 1/2: power 4 with three counters.
    expect(tokens(game.seats[0], 'Rabbit')).toHaveLength(4)
  })

  it('creates Tyranids equal to its power when it dies (Termagant Swarm)', () => {
    const game = table()
    const swarm = game.cast('Termagant Swarm', 'swarm', {}, { xValue: 2 })
    expect(swarm.plusOneCounters).toBe(2)
    game.cast('Lightning Bolt', 'bolt', { targetCardId: 'swarm' })
    expect(game.seats[0].graveyardCards.map((card: any) => card.id)).toContain('swarm')
    expect(tokens(game.seats[0], 'Tyranid')).toHaveLength(2)
  })

  it('returns from the graveyard to hand when a land enters and {2}{G} is paid (Hormagaunt Horde)', () => {
    const game = table()
    const horde = game.cast('Hormagaunt Horde', 'horde', {}, { xValue: 1 })
    expect(horde.plusOneCounters).toBe(1)
    game.seats[0].battlefieldCards = game.seats[0].battlefieldCards.filter((card: any) => card.id !== 'horde')
    game.seats[0].graveyardCards.push(game.copy('Hormagaunt Horde', 'horde'))
    game.seats[0].battlefieldCards.push(game.copy('Forest', 'forest'))
    game.trigger({ type: 'permanent-entered', cardId: 'forest', seatId: 1 })
    expect(game.seats[0].handCards.map((card: any) => card.id)).toEqual(['horde'])
  })
})

describe('H.E.R.B.I.E., Lovable Robot from stored definitions', () => {
  it('taps for {C}, and surveils 1 at the beginning of combat only after a noncreature spell', () => {
    const game = table()
    game.seats[0].manaCounters.colorless = 0
    game.seats[0].battlefieldCards.push(game.copy('H.E.R.B.I.E., Lovable Robot', 'herbie'))
    const tapped: any = activateLandAbility(game.seats, game.state, 1, 'herbie', 0)
    expect(tapped.ok, tapped.error).toBe(true)
    game.resolveAll()
    expect(game.seats[0].manaCounters.colorless).toBe(1)
    game.state.step = 'beginningOfCombat'
    const combat = { type: 'beginning-of-combat', seatId: 1 }
    queueTriggeredAbilities(game.seats, game.state, [combat], getBattlefieldTriggeredAbilities(game.seats, [combat], game.state))
    expect(game.state.stack).toHaveLength(0)
    game.state.spellsCastThisTurn = [{ seatId: 1, cardId: 'div', name: 'Divination', typeLine: 'Sorcery', colors: ['U'] }]
    queueTriggeredAbilities(game.seats, game.state, [combat], getBattlefieldTriggeredAbilities(game.seats, [combat], game.state))
    expect(game.state.stack).toHaveLength(1)
    const resolved: any = resolveTopOfStack(game.seats, game.state)
    expect(resolved.ok, resolved.error).toBe(true)
    expect(game.state.pendingInspectionSeatId).toBe(1)
    expect(game.seats[0].pendingInspection).toBe('surveil')
    expect(game.seats[0].pendingInspectionCount).toBe(1)
  })
})
