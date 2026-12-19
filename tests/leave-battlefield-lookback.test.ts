import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { performStateBasedActions } from '../server/rules-state.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// Leave-the-battlefield triggers look back in time (603.10a, LB1): a creature
// that dies at the same time as other creatures sees their deaths, and its own.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Midnight Reaper', 'Grizzly Bears', 'Wrath of God', 'Murder', 'Thragtusk',
    'Swords to Plowshares', 'Unsummon', 'Thalakos Seer'])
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

describe('leave-the-battlefield triggers look back', () => {
  it('triggers for each nontoken creature dying with it, its own death included (Midnight Reaper)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Midnight Reaper', 'reaper'), game.copy('Grizzly Bears', 'bear'))
    game.seats[1].battlefieldCards.push(game.copy('Grizzly Bears', 'their-bear', 2))
    game.cast('Wrath of God')
    expect(game.seats[0].battlefieldCards).toHaveLength(0)
    // Two of your nontoken creatures died: 2 damage, 2 cards; the opponent's bear doesn't count.
    expect(game.seats[0].lifeTotal).toBe(18)
    expect(game.seats[0].handCards).toHaveLength(2)
  })

  it('triggers however it leaves: destroyed, exiled or returned to hand (Thragtusk)', () => {
    for (const [spell, gone] of [['Murder', 'graveyard'], ['Swords to Plowshares', 'exile'], ['Unsummon', 'hand']] as const) {
      const game = table()
      game.seats[0].battlefieldCards.push(game.copy('Thragtusk', 'tusk'))
      game.cast(spell, { targetCardId: 'tusk' })
      expect(game.seats[0].battlefieldCards.map((card: any) => card.name), spell).toEqual(['Beast'])
      const zone = { graveyard: 'graveyardCards', exile: 'exileCards', hand: 'handCards' }[gone]
      expect(game.seats[0][zone].map((card: any) => card.id), spell).toContain('tusk')
    }
  })

  it('draws a card when it leaves, bounced or destroyed (Thalakos Seer)', () => {
    for (const spell of ['Unsummon', 'Murder']) {
      const game = table()
      game.seats[0].battlefieldCards.push(game.copy('Thalakos Seer', 'seer'))
      game.cast(spell, { targetCardId: 'seer' })
      const drawn = game.seats[0].handCards.filter((card: any) => card.id.startsWith('deck-'))
      expect(drawn, spell).toHaveLength(1)
    }
  })

  it('triggers when another creature dies while it stays (Midnight Reaper)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Midnight Reaper', 'reaper'), game.copy('Grizzly Bears', 'bear'))
    game.cast('Murder', { targetCardId: 'bear' })
    expect(game.seats[0].lifeTotal).toBe(19)
    expect(game.seats[0].handCards).toHaveLength(1)
  })
})
