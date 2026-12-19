import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getCardSpellDefinition, getCardSpellSummary } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { performStateBasedActions } from '../server/rules-state.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// Spells with two card targets, each with its own requirements (TT1): "target
// creature you control fights / deals damage equal to its power to target
// creature you don't control".
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Prey Upon', 'Rabid Bite', 'Hill Giant', 'Grizzly Bears', 'Craw Wurm'])
})

function table(spellName: string) {
  const copy = (name: string, id: string, ownerSeatId: number) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  seats[0].battlefieldCards.push(copy('Hill Giant', 'giant', 1))
  seats[1].battlefieldCards.push(copy('Grizzly Bears', 'bears', 2), copy('Craw Wurm', 'wurm', 2))
  const spell = copy(spellName, 'spell', 1)
  seats[0].handCards.push(spell)
  const cast = (targets: Record<string, unknown>) => castSpell(seats, state, 1, 'spell', getCardSpellDefinition(spell), targets)
  const resolve = () => {
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    performStateBasedActions(seats, state)
  }
  const permanent = (id: string) => seats.flatMap((seat) => seat.battlefieldCards).find((card: any) => card.id === id)
  return { seats, state, cast, resolve, permanent }
}

describe('spells with two card targets', () => {
  it('has the two creatures fight (Prey Upon)', () => {
    const game = table('Prey Upon')
    const response = game.cast({ targetCardId: 'giant', secondTargetCardId: 'bears' })
    expect(response.ok, response.error).toBe(true)
    expect(game.state.stack[0].targets.map((target: any) => target.cardId)).toEqual(['giant', 'bears'])
    game.resolve()
    expect(game.permanent('bears')).toBeUndefined()
    expect(game.permanent('giant')?.damageMarked).toBe(2)
  })

  it('refuses a target that breaks its own requirement, or a missing second target (Prey Upon)', () => {
    expect(table('Prey Upon').cast({ targetCardId: 'bears', secondTargetCardId: 'giant' }).ok).toBe(false)
    expect(table('Prey Upon').cast({ targetCardId: 'giant' }).ok).toBe(false)
  })

  it('does nothing when one fighter is gone, as an illegal target (Prey Upon)', () => {
    const game = table('Prey Upon')
    expect(game.cast({ targetCardId: 'giant', secondTargetCardId: 'wurm' }).ok).toBe(true)
    game.seats[1].battlefieldCards = game.seats[1].battlefieldCards.filter((card: any) => card.id !== 'wurm')
    game.resolve()
    expect(game.permanent('giant')?.damageMarked).toBe(0)
  })

  it('deals damage equal to the first creature\'s power to the second only (Rabid Bite)', () => {
    const game = table('Rabid Bite')
    expect(game.cast({ targetCardId: 'giant', secondTargetCardId: 'wurm' }).ok).toBe(true)
    game.resolve()
    expect(game.permanent('wurm')?.damageMarked).toBe(3)
    expect(game.permanent('giant')?.damageMarked).toBe(0)
  })

  it('tells the client each target\'s requirements', () => {
    expect((getCardSpellSummary(cards.get('Prey Upon')) as any).pairedTargetRequirements).toEqual([
      { requireCreature: true, requireController: true }, { requireCreature: true, requireOpponentControlled: true }])
  })
})
