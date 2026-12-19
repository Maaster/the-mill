import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// DL2: "When that creature dies this turn, ..." (dies-this-turn delayed trigger) and "When you
// cast your next instant or sorcery spell this turn, copy that spell" (next-spell-cast delayed trigger), on real catalog cards.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Felonious Rage', 'Searing Blood', 'Virulent Wound', 'Graceful Reprieve',
    'Desperate Measures', 'Doublecast', 'Lightning Bolt', 'Grizzly Bears', 'Hill Giant', 'Island'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: [1, 2, 3, 4, 5, 6, 7, 8].map((index) => copy('Island', `deck-${id}-${index}`, id)),
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const game: any = { seats, copy }
  game.state = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], attackers: [], blockers: [],
    continuousEffects: [] }
  game.queue = (events: any[] = []) =>
    queueTriggeredAbilities(seats, game.state, events, getBattlefieldTriggeredAbilities(seats, events, game.state))
  game.settle = (events: any[] = []) => {
    game.queue(events)
    while (game.state.stack.length || game.state.pendingKeywordChoice) {
      if (game.state.pendingKeywordChoice) {
        const answered: any = resolvePendingKeywordChoice(seats, game.state, 1, { value: 'keep' })
        expect(answered.ok, answered.error).toBe(true)
        game.queue(answered.events ?? [])
        continue
      }
      const result: any = resolveTopOfStack(seats, game.state)
      expect(result.ok, result.error).toBe(true)
      game.queue(result.events ?? [])
    }
  }
  game.cast = (name: string, id: string, choices: Record<string, unknown> = {}, seat = 1) => {
    const spell = game.copy(name, id, seat)
    seats[seat - 1].handCards.push(spell)
    const response: any = castSpell(seats, game.state, seat, spell.id, getCardSpellDefinition(spell), choices,
      getBattlefieldTriggeredAbilities, {})
    expect(response.ok, response.error).toBe(true)
    game.settle(response.events ?? [])
  }
  game.ids = (seat: number, zone = 'battlefieldCards') => seats[seat - 1][zone].map((card: any) => card.id)
  return game
}

describe('delayed trigger when a targeted creature dies this turn', () => {
  it('draws two cards when the targeted creature dies this turn, not when another one does (Desperate Measures)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Grizzly Bears', 'bears'), game.copy('Hill Giant', 'giant'))
    game.cast('Desperate Measures', 'measures-1', { targetCardId: 'bears' })
    expect(game.state.delayedTriggers).toHaveLength(1)
    // Another creature dying draws nothing.
    game.cast('Lightning Bolt', 'bolt-giant', { targetCardId: 'giant' })
    expect(game.ids(1, 'graveyardCards')).toContain('giant')
    expect(game.seats[0].handCards).toHaveLength(0)
    game.cast('Lightning Bolt', 'bolt-bears', { targetCardId: 'bears' })
    expect(game.ids(1, 'graveyardCards')).toContain('bears')
    expect(game.seats[0].handCards).toHaveLength(2)
    expect(game.state.delayedTriggers ?? []).toHaveLength(0)
  })

  it('creates a 2/2 Detective token when the creature dies this turn (Felonious Rage)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Grizzly Bears', 'bears'))
    game.cast('Felonious Rage', 'rage', { targetCardId: 'bears' })
    game.cast('Lightning Bolt', 'bolt', { targetCardId: 'bears' })
    expect(game.ids(1)).toHaveLength(1)
    const [detective] = game.seats[0].battlefieldCards
    expect(detective).toMatchObject({ name: 'Detective', isToken: true })
  })

  it("deals 3 damage to the dead creature's controller (Searing Blood)", () => {
    const game = table()
    game.seats[1].battlefieldCards.push(game.copy('Grizzly Bears', 'bears', 2))
    game.cast('Searing Blood', 'blood', { targetCardId: 'bears' })
    expect(game.ids(2, 'graveyardCards')).toEqual(['bears'])
    expect(game.seats[1].lifeTotal).toBe(17)
    expect(game.seats[0].lifeTotal).toBe(20)
  })

  it('gives the dead creature\'s controller a poison counter (Virulent Wound)', () => {
    const game = table()
    game.seats[1].battlefieldCards.push(game.copy('Grizzly Bears', 'bears', 2))
    game.seats[1].battlefieldCards[0].plusOneCounters = 0
    game.cast('Virulent Wound', 'wound', { targetCardId: 'bears' })
    // A 2/2 with a -1/-1 counter survives; killing it later this turn gives its controller the counter.
    expect(game.ids(2)).toEqual(['bears'])
    game.cast('Lightning Bolt', 'bolt', { targetCardId: 'bears' })
    expect(game.ids(2, 'graveyardCards')).toEqual(['bears'])
    expect(game.seats[1].poisonCounters ?? game.seats[1].poison).toBe(1)
  })

  it('returns the creature to the battlefield under its owner\'s control when it dies this turn (Graceful Reprieve)', () => {
    const game = table()
    game.seats[1].battlefieldCards.push(game.copy('Hill Giant', 'giant', 2))
    game.cast('Graceful Reprieve', 'reprieve', { targetCardId: 'giant' })
    game.cast('Lightning Bolt', 'bolt', { targetCardId: 'giant' })
    // 3 damage kills the 3/3 and it comes back, a new object under its owner's control.
    expect(game.ids(2)).toEqual(['giant'])
    expect(game.ids(2, 'graveyardCards')).toEqual([])
  })

  it('draws only when it dies under your control (Desperate Measures)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Grizzly Bears', 'mine'))
    game.cast('Desperate Measures', 'measures', { targetCardId: 'mine' })
    game.cast('Lightning Bolt', 'bolt', { targetCardId: 'mine' })
    expect(game.ids(1, 'graveyardCards')).toContain('mine')
    expect(game.seats[0].handCards).toHaveLength(2)
  })
})

describe('delayed trigger on the next instant or sorcery spell', () => {
  it('copies the next instant you cast this turn (Doublecast)', () => {
    const game = table()
    game.cast('Doublecast', 'doublecast')
    expect(game.state.nextInstantSorcerySpellCopyPermissions).toHaveLength(1)
    game.cast('Lightning Bolt', 'bolt', { targetSeatId: 2 })
    expect(game.seats[1].lifeTotal).toBe(14)
    expect(game.state.nextInstantSorcerySpellCopyPermissions).toHaveLength(0)
    // Only the next one: a second Bolt is not copied.
    game.cast('Lightning Bolt', 'bolt-2', { targetSeatId: 2 })
    expect(game.seats[1].lifeTotal).toBe(11)
  })
})
