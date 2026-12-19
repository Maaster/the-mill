import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { activateLandAbility, createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// ZC11: cards with static and triggered native definitions.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Mass Hysteria', 'Sakura-Tribe Elder', 'Grizzly Bears', 'Forest', 'Island'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: [copy('Forest', `forest-${id}`, id), copy('Island', `island-${id}`, id)],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  return { seats, state, copy }
}

describe('cards whose only blocker was an AI hint', () => {
  it('gives every creature haste (Mass Hysteria)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Mass Hysteria', 'hysteria'))
    const theirs = game.copy('Grizzly Bears', 'their-bears', 2)
    game.seats[1].battlefieldCards.push(theirs)
    refreshBattlefieldRuleEffects(game.seats, game.state)
    const derived: any = deriveCardCharacteristics(theirs, game.state.continuousEffects, game.seats, game.state)
    expect(derived.keywords).toContain('Haste')
  })

  it('sacrifices itself to search for a basic land (Sakura-Tribe Elder)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Sakura-Tribe Elder', 'elder'))
    const activation: any = activateLandAbility(game.seats, game.state, 1, 'elder', 0)
    expect(activation.ok, activation.error).toBe(true)
    expect(game.seats[0].graveyardCards.map((card: any) => card.id)).toEqual(['elder'])
    expect(resolveTopOfStack(game.seats, game.state).ok).toBe(true)
    expect(game.seats[0].pendingLandcycling?.candidateCardIds).toEqual(expect.arrayContaining(['forest-1', 'island-1']))
  })
})
