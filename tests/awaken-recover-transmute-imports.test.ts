import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { activateKeywordAbility, castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolvePendingKeywordChoice, resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { resolveLandcycling } from '../server/table/library-actions.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { loadCommanderCardMap, loadCommanderCardProfiles } from './support/game-fixtures'

// LD2: imported instants and sorceries with Awaken (Coastal Discovery), Recover
// (Grim Harvest) and Transmute (Dimir Machinations, which now reveals the card it finds).
let cards: Map<string, any>
// The Transmute ability is read from the catalog's keyword cost, which the profile loader supplies.
let machinationsProfile: any

beforeAll(async () => {
  ;[machinationsProfile] = await loadCommanderCardProfiles(['Dimir Machinations'])
  cards = await loadCommanderCardMap(['Coastal Discovery', 'Grim Harvest', 'Dimir Machinations', 'Island', 'Grizzly Bears',
    'Duress', 'Hill Giant', 'Centaur Courser'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const resolve = () => {
    while (state.stack.length) {
      const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
    }
  }
  return { seats, state, copy, resolve }
}

describe('Awaken, Recover and Transmute on imported spells (LD2)', () => {
  it('casts Coastal Discovery for its awaken cost: two cards, and a land becomes a 0/0 Elemental with four counters', () => {
    const game = table()
    const island = game.copy('Island', 'island')
    game.seats[0].battlefieldCards.push(island)
    game.seats[0].mainDeck.push(game.copy('Grizzly Bears', 'top-1'), game.copy('Hill Giant', 'top-2'))
    game.seats[0].manaCounters = { white: 0, blue: 1, black: 0, red: 0, green: 0, colorless: 5 }
    const spell = game.copy('Coastal Discovery', 'discovery')
    game.seats[0].handCards.push(spell)
    const definition: any = getCardSpellDefinition(spell)
    expect(definition).toMatchObject({ awakenCost: { generic: 5, blue: 1 }, awakenAmount: 4 })
    const cast: any = castSpell(game.seats, game.state, 1, spell.id, definition, { targetCardId: island.id },
      getBattlefieldTriggeredAbilities, { awaken: true })
    expect(cast.ok, cast.error).toBe(true)
    expect(game.seats[0].manaCounters).toMatchObject({ blue: 0, colorless: 0 })
    game.resolve()
    expect(game.seats[0].handCards.map((card: any) => card.id).sort()).toEqual(['top-1', 'top-2'])
    expect(deriveCardCharacteristics(island, game.state.continuousEffects, game.seats, game.state))
      .toMatchObject({ power: 4, toughness: 4 })
    expect(island).toMatchObject({ plusOneCounters: 4 })
    expect(island.keywords).toContain('Haste')
  })

  it('returns Grim Harvest to hand when its controller pays recover as a creature dies', () => {
    const game = table()
    const harvest = game.copy('Grim Harvest', 'harvest')
    const bears = game.copy('Grizzly Bears', 'bears')
    game.seats[0].graveyardCards.push(harvest, bears)
    game.seats[0].manaCounters = { white: 0, blue: 0, black: 1, red: 0, green: 0, colorless: 2 }
    const events = [{ type: 'creature-died', cardId: 'bears', seatId: 1, ownerSeatId: 1, typeLine: 'Creature — Bear' }]
    queueTriggeredAbilities(game.seats, game.state, events, getBattlefieldTriggeredAbilities(game.seats, events, game.state))
    expect(game.state.stack).toHaveLength(1)
    expect(resolveTopOfStack(game.seats, game.state, getBattlefieldTriggeredAbilities)).toMatchObject({ ok: true, pendingKeywordChoice: true })
    expect(resolvePendingKeywordChoice(game.seats, game.state, 1, { value: 'pay' }).ok).toBe(true)
    game.resolve()
    expect(game.seats[0].handCards.map((card: any) => card.id)).toEqual(['harvest'])
    expect(game.seats[0].manaCounters).toMatchObject({ black: 0, colorless: 0 })
  })

  it('transmutes Dimir Machinations and reveals the card it finds', () => {
    const game = table()
    const machinations = { ...structuredClone(machinationsProfile), id: 'machinations', ownerSeatId: 1 }
    game.seats[0].handCards.push(machinations)
    // Dimir Machinations has mana value 3; Centaur Courser too, Duress and Hill Giant don't.
    game.seats[0].mainDeck.push(game.copy('Duress', 'duress'), game.copy('Hill Giant', 'giant'), game.copy('Centaur Courser', 'courser'))
    game.seats[0].manaCounters = { white: 0, blue: 0, black: 2, red: 0, green: 0, colorless: 1 }
    const activated: any = activateKeywordAbility(game.seats, game.state, 1, machinations.id, 'transmute')
    expect(activated.ok, activated.error).toBe(true)
    expect(game.seats[0].graveyardCards.map((card: any) => card.id)).toEqual(['machinations'])
    expect(resolveTopOfStack(game.seats, game.state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(game.seats[0].pendingLandcycling).toMatchObject({ searchValue: '3', reveal: true })
    const found: any = resolveLandcycling(game.seats[0], 'courser')
    expect(found).toMatchObject({ found: true, revealedCardName: 'Centaur Courser' })
    expect(found.events).toContainEqual(expect.objectContaining({ type: 'card-revealed' }))
    expect(game.seats[0].handCards.map((card: any) => card.id)).toEqual(['courser'])
  })
})
