import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility, queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// "Create a token that's a copy of <creature>" (CP1): of a target creature or
// of the source itself, with haste, nonlegendary and end-step riders.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Kiki-Jiki, Mirror Breaker', 'Myr Propagator', 'Polyraptor', 'Quantum Misalignment',
    'Grizzly Bears', 'Shock'])
})

function table(names: string[]) {
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  for (const name of names) {
    seats[0].battlefieldCards.push({ ...structuredClone(cards.get(name)), id: name, ownerSeatId: 1, rotation: 0,
      damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  }
  const resolveAll = (events: any[]) => {
    queueTriggeredAbilities(seats, state, events, getBattlefieldTriggeredAbilities(seats, events, state))
    while (state.stack.length > 0) {
      const resolved: any = resolveTopOfStack(seats, state)
      expect(resolved.ok, resolved.error).toBe(true)
      const more = resolved.events ?? []
      queueTriggeredAbilities(seats, state, more, getBattlefieldTriggeredAbilities(seats, more, state))
    }
  }
  const cast = (name: string, targets: Record<string, unknown> = {}) => {
    const spell = { ...structuredClone(cards.get(name)), id: `spell-${name}`, ownerSeatId: 1 }
    seats[0].handCards.push(spell)
    const response = castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), targets)
    expect(response.ok, response.error).toBe(true)
    resolveAll(response.events ?? [])
  }
  const activate = (cardId: string, targetCardId?: string) => activateLandAbility(seats, state, 1, cardId, 0, targetCardId)
  const tokens = () => seats[0].battlefieldCards.filter((card: any) => card.isToken)
  return { seats, state, resolveAll, cast, activate, tokens }
}

describe('creature token copies', () => {
  it('copies a target nonlegendary creature with haste, sacrificed at the next end step (Kiki-Jiki, Mirror Breaker)', () => {
    const game = table(['Kiki-Jiki, Mirror Breaker', 'Grizzly Bears'])
    expect((game.activate('Kiki-Jiki, Mirror Breaker', 'Kiki-Jiki, Mirror Breaker') as any).ok).toBe(false)
    const response: any = game.activate('Kiki-Jiki, Mirror Breaker', 'Grizzly Bears')
    expect(response.ok, response.error).toBe(true)
    game.resolveAll(response.events ?? [])
    const [token] = game.tokens()
    expect(token.name).toBe('Grizzly Bears')
    expect(token.keywords).toContain('Haste')
    expect(token.sacrificeAtNextEndStepTurnNumber).toBe(2)
  })

  it('copies its own source (Myr Propagator)', () => {
    const game = table(['Myr Propagator'])
    const response: any = game.activate('Myr Propagator')
    expect(response.ok, response.error).toBe(true)
    game.resolveAll(response.events ?? [])
    expect(game.tokens().map((card: any) => card.name)).toEqual(['Myr Propagator'])
    expect(game.tokens()[0].tapped).not.toBe(true)
  })

  it('copies its source from last known information after it left the battlefield (Myr Propagator)', () => {
    const game = table(['Myr Propagator'])
    const response: any = game.activate('Myr Propagator')
    expect(response.ok, response.error).toBe(true)
    // In response, the Propagator dies.
    game.cast('Shock', { targetCardId: 'Myr Propagator' })
    expect(game.seats[0].battlefieldCards.some((card: any) => card.id === 'Myr Propagator')).toBe(false)
    expect(game.tokens().map((card: any) => card.name)).toEqual(['Myr Propagator'])
  })

  it('copies itself when it is dealt damage (Polyraptor)', () => {
    const game = table(['Polyraptor'])
    game.cast('Shock', { targetCardId: 'Polyraptor' })
    expect(game.tokens().map((card: any) => card.name)).toEqual(['Polyraptor'])
    expect(game.tokens()[0].damageMarked ?? 0).toBe(0)
  })

  it('makes the copy nonlegendary (Quantum Misalignment)', () => {
    const game = table(['Kiki-Jiki, Mirror Breaker'])
    game.cast('Quantum Misalignment', { targetCardId: 'Kiki-Jiki, Mirror Breaker' })
    const [token] = game.tokens()
    expect(token.name).toBe('Kiki-Jiki, Mirror Breaker')
    expect(token.type_line).not.toMatch(/Legendary/)
    expect(game.seats[0].battlefieldCards).toHaveLength(2)
  })
})
