import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { resolveLandcycling } from '../server/table/library-actions.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// ZC14: a library search followed by a step on the card it found: "Search your
// library for a basic land card, put it onto the battlefield, then shuffle.
// Until end of turn, that land becomes a 4/3 Insect creature with reach and
// haste" (Rampaging Growth) and "... a Dinosaur creature card ... It gains
// indestructible until your next turn" (Savage Order).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Rampaging Growth', 'Savage Order', 'Forest', 'Island', 'Grizzly Bears', 'Carnage Tyrant',
    'Colossal Dreadmaw', 'Ghalta, Primal Hunger'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const cast = (name: string, id: string, choices: any = {}) => {
    const spell = copy(name, id)
    seats[0].handCards.push(spell)
    const response: any = castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), {}, getBattlefieldTriggeredAbilities, choices)
    expect(response.ok, response.error).toBe(true)
  }
  const resolve = () => {
    const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
    expect(resolved.ok, resolved.error).toBe(true)
  }
  const find = (cardId: string) => {
    expect(resolveLandcycling(seats[0], cardId, Math.random, false, state, seats).ok).toBe(true)
  }
  const traits = (cardId: string) => {
    refreshBattlefieldRuleEffects(seats, state)
    const card = seats[0].battlefieldCards.find((item: any) => item.id === cardId)
    return deriveCardCharacteristics(card, state.continuousEffects ?? [], seats, state)
  }
  return { seats, state, copy, cast, resolve, find, traits }
}

describe('steps on the card a library search found', () => {
  it('animates the basic land it found until end of turn (Rampaging Growth)', () => {
    const game = table()
    game.seats[0].mainDeck.push(game.copy('Forest', 'forest'), game.copy('Grizzly Bears', 'bears'))
    game.cast('Rampaging Growth', 'growth')
    game.resolve()
    expect(game.seats[0].pendingLandcycling?.candidateCardIds).toContain('forest')
    game.find('forest')
    game.resolve()
    const forest = game.traits('forest')
    expect(forest.power).toBe(4)
    expect(forest.toughness).toBe(3)
    expect(forest.typeLine).toMatch(/\bCreature\b/)
    expect(forest.typeLine).toMatch(/\bLand\b/)
    expect(forest.keywords).toEqual(expect.arrayContaining(['Reach', 'Haste']))
  })

  it('gives the Dinosaur it found indestructible, and nothing else (Savage Order)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Carnage Tyrant', 'tyrant'), game.copy('Grizzly Bears', 'my-bears'))
    game.seats[0].mainDeck.push(game.copy('Colossal Dreadmaw', 'dreadmaw'), game.copy('Ghalta, Primal Hunger', 'ghalta'))
    game.cast('Savage Order', 'order', { costs: { payments: [{ cardIds: ['tyrant'] }] } })
    game.resolve()
    game.find('ghalta')
    game.resolve()
    expect(game.seats[0].battlefieldCards.map((card: any) => card.id)).toContain('ghalta')
    expect(game.traits('ghalta').keywords).toContain('Indestructible')
    expect(game.traits('my-bears').keywords ?? []).not.toContain('Indestructible')
  })
})
