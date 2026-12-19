import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { getCounterAmount } from '../server/rules-state/rules-counters.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolvePendingKeywordChoice, resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { performStateBasedActions } from '../server/rules-state.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// "Whenever another creature you control dies", "when enchanted creature
// dies", "whenever equipped creature dies" (LB2): an object filter on the
// permanent as it left, or the source's attachments as it left.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Zulaport Cutthroat', 'Elephant Guide', 'Skullclamp', 'Ninth Bridge Patrol',
    'Grizzly Bears', 'Wrath of God', 'Murder', 'Unsummon', 'Death Watch', 'Hill Giant'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: Array.from({ length: 5 }, (_, index) => ({ ...structuredClone(cards.get('Grizzly Bears')), id: `deck-${id}-${index}`, ownerSeatId: id })),
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const resolveAll = () => {
    while (state.stack.length > 0) {
      if (state.pendingKeywordChoice) {
        // Optional triggers ("you may"): accept.
        expect(resolvePendingKeywordChoice(seats, state, 1, { value: 'yes' }).ok).toBe(true)
        continue
      }
      const resolved: any = resolveTopOfStack(seats, state)
      expect(resolved.ok, resolved.error).toBe(true)
      const events = [...(resolved.events ?? []), ...(performStateBasedActions(seats, state)?.events ?? [])]
      queueTriggeredAbilities(seats, state, events, getBattlefieldTriggeredAbilities(seats, events, state))
    }
  }
  const cast = (name: string, targets: Record<string, unknown> = {}) => {
    const spell = copy(name, `spell-${name}`)
    seats[0].handCards.push(spell)
    const response = castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), targets)
    expect(response.ok, response.error).toBe(true)
    resolveAll()
  }
  return { seats, state, copy, cast }
}

describe('filters on the permanent that left', () => {
  it('drains for itself and each of your creatures dying with it, not an opponent\'s (Zulaport Cutthroat)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Zulaport Cutthroat', 'zulaport'), game.copy('Grizzly Bears', 'bear'))
    game.seats[1].battlefieldCards.push(game.copy('Grizzly Bears', 'their-bear', 2))
    game.cast('Wrath of God')
    expect(game.seats[1].lifeTotal).toBe(18)
    expect(game.seats[0].lifeTotal).toBe(22)
  })

  it('creates an Elephant when the enchanted creature dies (Elephant Guide)', () => {
    const game = table()
    const bear = game.copy('Grizzly Bears', 'bear')
    const guide = { ...game.copy('Elephant Guide', 'guide'), attachedToCardId: 'bear' }
    game.seats[0].battlefieldCards.push(bear, guide)
    game.cast('Murder', { targetCardId: 'bear' })
    expect(game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Elephant')).toHaveLength(1)
  })

  it('reads the dead creature\'s controller and power as it last existed (Death Watch)', () => {
    const game = table()
    game.seats[1].battlefieldCards.push(game.copy('Hill Giant', 'giant', 2))
    game.seats[0].battlefieldCards.push({ ...game.copy('Death Watch', 'watch'), attachedToCardId: 'giant' })
    game.cast('Murder', { targetCardId: 'giant' })
    expect(game.seats[1].lifeTotal).toBe(17)
    expect(game.seats[0].lifeTotal).toBe(23)
  })

  it('draws two when the equipped creature dies, nothing for another creature (Skullclamp)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Grizzly Bears', 'bear'), game.copy('Grizzly Bears', 'other'),
      { ...game.copy('Skullclamp', 'clamp'), attachedToCardId: 'bear' })
    game.cast('Murder', { targetCardId: 'other' })
    expect(game.seats[0].handCards).toHaveLength(0)
    game.cast('Murder', { targetCardId: 'bear' })
    expect(game.seats[0].handCards).toHaveLength(2)
  })

  it('counts another creature you control leaving any way, bounced included (Ninth Bridge Patrol)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Ninth Bridge Patrol', 'patrol'), game.copy('Grizzly Bears', 'bear'))
    game.cast('Unsummon', { targetCardId: 'bear' })
    const patrol = game.seats[0].battlefieldCards.find((card: any) => card.id === 'patrol')
    expect(getCounterAmount(patrol, '+1/+1')).toBe(1)
  })
})
