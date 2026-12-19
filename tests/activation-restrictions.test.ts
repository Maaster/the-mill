import { beforeAll, describe, expect, it } from 'vitest'
import { getCardActivatedAbilityDefinition } from '../server/card-rules.mjs'
import { activateLandAbility } from '../server/rules-stack.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import {
  activationRestrictionError, activationRestrictionFailure, recordRestrictedActivation,
} from '../server/engine/activation-restrictions.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// Activation restrictions of imported activated abilities (A1,
// server/engine/activation-restrictions.mjs): "Activate only during your
// turn, before attackers are declared", "... during your upkeep", Threshold,
// "only if you control a creature with flying", and N times each turn.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Talas Researcher', 'Augur il-Vec', 'Chainflinger', 'Celestial Enforcer',
    'Necrosavant', 'Aven Augur', 'Nim Devourer', 'Vampire Bats', 'Grizzly Bears', 'Birds of Paradise', 'Forest'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) =>
    ({ ...structuredClone(cards.get(name)), id, ownerSeatId, rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  seats[0].mainDeck.push(copy('Forest', 'library-1'), copy('Forest', 'library-2'))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], combatPhaseNumber: 0 }
  const put = (seatIndex: number, zone: 'battlefieldCards' | 'graveyardCards', name: string, id: string) => {
    const card = copy(name, id, seatIndex + 1)
    seats[seatIndex][zone].push(card)
    return card
  }
  // The restricted ability's index.
  const restrictedIndex = (card: any) => (getCardActivatedAbilityDefinition(card)?.activatedAbilities ?? [])
    .findIndex((ability: any) => ability.activationRestriction || ability.restrictions?.activation)
  const activate = (card: any, options: { targetCardId?: string, targetSeatId?: number, targetCardIds?: string[],
    additionalPermanentCostCardIds?: string[], costPayments?: { cardIds: string[] }[] } = {}) => {
    const args: any[] = new Array(25).fill(undefined)
    args[0] = options.targetCardId
    args[2] = options.targetSeatId
    args[8] = options.additionalPermanentCostCardIds
    args[14] = options.targetCardIds
    args[23] = options.costPayments
    return activateLandAbility(seats, state, 1, card.id, Math.max(0, restrictedIndex(card)), ...args)
  }
  const resolve = () => {
    while (state.stack.length) {
      const resolved = resolveTopOfStack(seats, state)
      expect(resolved.ok, resolved.error).toBe(true)
    }
  }
  return { seats, state, put, activate, resolve }
}

describe('activation restrictions', () => {
  it('activates only during your turn, before attackers are declared (Talas Researcher)', () => {
    const game = table()
    const researcher = game.put(0, 'battlefieldCards', 'Talas Researcher', 'researcher')
    game.state.activeSeatId = 2
    expect(game.activate(researcher).ok).toBe(false)
    game.state.activeSeatId = 1
    game.state.step = 'declareAttackers'
    game.state.combatPhaseNumber = 1
    expect(game.activate(researcher).ok).toBe(false)
    // The beginning of an additional combat is after attackers were declared.
    game.state.step = 'beginningOfCombat'
    game.state.combatPhaseNumber = 2
    expect(game.activate(researcher).ok).toBe(false)
    game.state.combatPhaseNumber = 1
    const activated = game.activate(researcher)
    expect(activated.ok, activated.error).toBe(true)
    game.resolve()
    expect(game.seats[0].handCards).toHaveLength(1)
  })

  it('activates only during your upkeep (Augur il-Vec)', () => {
    const game = table()
    const augur = game.put(0, 'battlefieldCards', 'Augur il-Vec', 'augur')
    expect(game.activate(augur).ok).toBe(false)
    game.state.step = 'upkeep'
    game.state.activeSeatId = 2
    expect(game.activate(augur).ok).toBe(false)
    game.state.activeSeatId = 1
    expect(game.activate(augur).ok).toBe(true)
    game.resolve()
    expect(game.seats[0].lifeTotal).toBe(24)
  })

  it('needs threshold (Chainflinger)', () => {
    const game = table()
    const chainflinger = game.put(0, 'battlefieldCards', 'Chainflinger', 'chainflinger')
    game.put(1, 'battlefieldCards', 'Grizzly Bears', 'bear')
    for (let index = 0; index < 6; index += 1) game.put(0, 'graveyardCards', 'Forest', `grave-${index}`)
    expect(game.activate(chainflinger, { targetCardId: 'bear' }).ok).toBe(false)
    game.put(0, 'graveyardCards', 'Forest', 'grave-6')
    const activated = game.activate(chainflinger, { targetCardId: 'bear' })
    expect(activated.ok, activated.error).toBe(true)
    game.resolve()
    expect(game.seats[1].graveyardCards.map((card: any) => card.id)).toEqual(['bear'])
  })

  it('needs a creature with flying you control (Celestial Enforcer)', () => {
    const game = table()
    const enforcer = game.put(0, 'battlefieldCards', 'Celestial Enforcer', 'enforcer')
    game.put(1, 'battlefieldCards', 'Birds of Paradise', 'their-birds')
    expect(game.activate(enforcer, { targetCardId: 'their-birds' }).ok).toBe(false)
    game.put(0, 'battlefieldCards', 'Birds of Paradise', 'birds')
    const activated = game.activate(enforcer, { targetCardId: 'their-birds' })
    expect(activated.ok, activated.error).toBe(true)
    game.resolve()
    expect(game.seats[1].battlefieldCards[0].rotation).toBe(90)
  })

  it('returns from the graveyard only during your upkeep (Necrosavant)', () => {
    const game = table()
    const necrosavant = game.put(0, 'graveyardCards', 'Necrosavant', 'necrosavant')
    game.put(0, 'battlefieldCards', 'Grizzly Bears', 'bear')
    const payment = { additionalPermanentCostCardIds: ['bear'] }
    expect(game.activate(necrosavant, payment).ok).toBe(false)
    game.state.step = 'upkeep'
    const activated = game.activate(necrosavant, payment)
    expect(activated.ok, activated.error).toBe(true)
    game.resolve()
    expect(game.seats[0].battlefieldCards.map((card: any) => card.id)).toEqual(['necrosavant'])
  })

  it('returns up to two target creatures (Aven Augur)', () => {
    const game = table()
    const augur = game.put(0, 'battlefieldCards', 'Aven Augur', 'augur')
    game.put(1, 'battlefieldCards', 'Grizzly Bears', 'bear-1')
    game.put(1, 'battlefieldCards', 'Grizzly Bears', 'bear-2')
    game.state.step = 'upkeep'
    const activated = game.activate(augur, { targetCardIds: ['bear-1', 'bear-2'] })
    expect(activated.ok, activated.error).toBe(true)
    game.resolve()
    expect(game.seats[1].handCards.map((card: any) => card.id).sort()).toEqual(['bear-1', 'bear-2'])
  })

  it('activates no more than twice each turn (Vampire Bats)', () => {
    const game = table()
    const bats = game.put(0, 'battlefieldCards', 'Vampire Bats', 'bats')
    for (let index = 0; index < 2; index += 1) {
      const activated = game.activate(bats)
      expect(activated.ok, activated.error).toBe(true)
      game.resolve()
    }
    expect(game.activate(bats).ok).toBe(false)
    game.state.turnNumber += 1
    expect(game.activate(bats).ok).toBe(true)
  })

  it('counts activations each turn, and validates its shape', () => {
    const card: any = { id: 'card' }
    const state: any = { turnNumber: 3, step: 'precombatMain' }
    const restriction = { perTurn: 2 }
    expect(activationRestrictionFailure([], state, 1, card, 0, restriction)).toBeNull()
    recordRestrictedActivation(card, 0, state, restriction)
    recordRestrictedActivation(card, 0, state, restriction)
    expect(activationRestrictionFailure([], state, 1, card, 0, restriction)).toMatch(/2 times/)
    // Another ability of the card, and the next turn, count anew.
    expect(activationRestrictionFailure([], state, 1, card, 1, restriction)).toBeNull()
    state.turnNumber = 4
    expect(activationRestrictionFailure([], state, 1, card, 0, restriction)).toBeNull()
    expect(activationRestrictionError({ steps: ['upkeep', 'upkeep'] })).not.toBeNull()
    expect(activationRestrictionError({ steps: ['nope'] })).not.toBeNull()
    expect(activationRestrictionError({ perTurn: 0 })).not.toBeNull()
    expect(activationRestrictionError({})).not.toBeNull()
    expect(activationRestrictionError({ condition: { fact: 'yourTurn' }, steps: ['upkeep'], firstCombat: true, perTurn: 3 })).toBeNull()
  })
})
