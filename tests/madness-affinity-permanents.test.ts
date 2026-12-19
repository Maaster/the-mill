import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { discardMadnessCard } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// KE1: Madness on permanent cards (702.35) and Affinity for creatures,
// enchantments, a subtype or a creature type (702.41a), from the import.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Hell Mongrel', 'Senseless Rage', 'Basking Rootwalla', 'Argivian Phalanx',
    'Oxidda Finisher', 'Claws Out', 'Spire Golem', 'Grizzly Bears', 'Island', 'Bonesplitter', 'Savannah Lions',
    'Mountain'])
})

const EMPTY = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { ...EMPTY } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const cast = (spell: any, targets: any = {}, options: any = {}) => {
    refreshBattlefieldRuleEffects(seats, state)
    const response: any = castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), targets,
      getBattlefieldTriggeredAbilities, options)
    if (!response.ok) return response
    while (state.stack.length) {
      const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
    }
    return response
  }
  return { seats, state, copy, cast }
}

describe('madness on a permanent card', () => {
  it('casts a discarded creature for its madness cost (Hell Mongrel)', () => {
    const game = table()
    const mongrel = game.copy('Hell Mongrel', 'mongrel')
    game.seats[0].handCards.push(mongrel)
    expect(discardMadnessCard(game.seats[0], 'mongrel', game.state)).toMatchObject({ ok: true })
    game.seats[0].manaCounters = { ...EMPTY, black: 1, colorless: 1 }
    expect(game.cast(mongrel, {}, { sourceZone: 'madness' }).ok).toBe(false)
    game.seats[0].manaCounters = { ...EMPTY, black: 1, colorless: 2 }
    expect(game.cast(mongrel, {}, { sourceZone: 'madness' }).ok).toBe(true)
    expect(game.seats[0].battlefieldCards.map((card: any) => card.id)).toEqual(['mongrel'])
    expect(game.seats[0].manaCounters).toEqual(EMPTY)
    expect(game.seats[0].pendingMadness).toBeNull()
  })

  it('casts a discarded creature for {0} at instant speed (Basking Rootwalla)', () => {
    const game = table()
    game.state.activeSeatId = 2
    const rootwalla = game.copy('Basking Rootwalla', 'rootwalla')
    game.seats[0].handCards.push(rootwalla)
    expect(discardMadnessCard(game.seats[0], 'rootwalla', game.state)).toMatchObject({ ok: true })
    expect(game.cast(rootwalla, {}, { sourceZone: 'madness' }).ok).toBe(true)
    expect(game.seats[0].battlefieldCards.map((card: any) => card.id)).toEqual(['rootwalla'])
  })

  it('casts a discarded Aura for its madness cost onto a creature (Senseless Rage)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Grizzly Bears', 'bears'))
    const rage = game.copy('Senseless Rage', 'rage')
    game.seats[0].handCards.push(rage)
    expect(discardMadnessCard(game.seats[0], 'rage', game.state)).toMatchObject({ ok: true })
    game.seats[0].manaCounters = { ...EMPTY, red: 1, colorless: 1 }
    expect(game.cast(rage, { targetCardId: 'bears' }, { sourceZone: 'madness' }).ok).toBe(true)
    expect(game.seats[0].battlefieldCards.find((card: any) => card.id === 'rage')?.attachedToCardId).toBe('bears')
  })
})

describe('affinity kinds', () => {
  it('costs {1} less for each creature you control (Argivian Phalanx)', () => {
    const game = table()
    for (const id of ['bears-1', 'bears-2', 'bears-3']) game.seats[0].battlefieldCards.push(game.copy('Grizzly Bears', id))
    game.seats[1].battlefieldCards.push(game.copy('Grizzly Bears', 'their-bears', 2))
    const phalanx = game.copy('Argivian Phalanx', 'phalanx')
    game.seats[0].handCards.push(phalanx)
    game.seats[0].manaCounters = { ...EMPTY, white: 1, colorless: 1 }
    expect(game.cast(phalanx).ok).toBe(false)
    game.seats[0].manaCounters = { ...EMPTY, white: 1, colorless: 2 }
    expect(game.cast(phalanx).ok).toBe(true)
    expect(game.seats[0].manaCounters).toEqual(EMPTY)
    expect(game.seats[0].battlefieldCards.map((card: any) => card.id)).toContain('phalanx')
  })

  it('costs {1} less for each Equipment, Island or Cat you control (Oxidda Finisher, Spire Golem, Claws Out)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Bonesplitter', 'bonesplitter-1'), game.copy('Bonesplitter', 'bonesplitter-2'),
      game.copy('Island', 'island-1'), game.copy('Island', 'island-2'), game.copy('Mountain', 'mountain'),
      game.copy('Savannah Lions', 'lions-1'), game.copy('Savannah Lions', 'lions-2'))
    const finisher = game.copy('Oxidda Finisher', 'finisher')
    game.seats[0].handCards.push(finisher)
    game.seats[0].manaCounters = { ...EMPTY, red: 2, colorless: 3 }
    expect(game.cast(finisher).ok).toBe(true)
    expect(game.seats[0].manaCounters).toEqual(EMPTY)
    const golem = game.copy('Spire Golem', 'golem')
    game.seats[0].handCards.push(golem)
    game.seats[0].manaCounters = { ...EMPTY, colorless: 4 }
    expect(game.cast(golem).ok).toBe(true)
    expect(game.seats[0].manaCounters).toEqual(EMPTY)
    const claws = game.copy('Claws Out', 'claws')
    game.seats[0].handCards.push(claws)
    game.seats[0].manaCounters = { ...EMPTY, white: 2, colorless: 1 }
    expect(game.cast(claws).ok).toBe(true)
    expect(game.seats[0].manaCounters).toEqual(EMPTY)
  })
})
