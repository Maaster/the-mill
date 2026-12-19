import { beforeAll, describe, expect, it } from 'vitest'
import { getCardSpellDefinition, getCardSpellSummary } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility } from '../server/rules-stack.mjs'
import { matchesCostFilter, matchesTargetRequirements } from '../src/features/spell-cast-choices.ts'
import { loadCommanderCardMap } from './support/game-fixtures'

// Target filters (ZG1): a declared target's `where`, an engine object filter
// checked by rules-targeting, on the battlefield and in a graveyard.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Despark', 'Celestial Purge', 'Argivian Find', 'Tel-Jilad Stylus', 'Groundskeeper',
    'Salvaging Station', 'Grizzly Bears', 'Sol Ring', 'Serra Angel', 'Lightning Bolt', 'Forest', 'Ornithopter',
    'Darksteel Colossus', 'Pacifism', 'Hypnotic Specter', 'Ramosian Revivalist', 'Ramosian Lieutenant', 'Plains'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) =>
    ({ ...structuredClone(cards.get(name)), id, ownerSeatId, rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }
  const put = (seatIndex: number, zone: string, name: string, id: string, ownerSeatId = seatIndex + 1) => {
    const card = copy(name, id, ownerSeatId)
    seats[seatIndex][zone].push(card)
    return card
  }
  const cast = (card: any, targets: Record<string, unknown>) =>
    castSpell(seats, state, 1, card.id, getCardSpellDefinition(card), targets, [], {})
  const activate = (cardId: string, targetCardId: string) => activateLandAbility(seats, state, 1, cardId, 0, targetCardId)
  const resolve = () => {
    const resolved = resolveTopOfStack(seats, state)
    expect(resolved.ok, resolved.error).toBe(true)
  }
  const ids = (zone: any[]) => zone.map((card: any) => card.id)
  return { seats, state, put, cast, activate, resolve, ids }
}

describe('battlefield target filters', () => {
  it('exiles only a permanent with mana value 4 or greater (Despark)', () => {
    const game = table()
    game.put(1, 'battlefieldCards', 'Grizzly Bears', 'bear')
    game.put(1, 'battlefieldCards', 'Serra Angel', 'angel')
    const despark = game.put(0, 'handCards', 'Despark', 'despark')
    game.seats[0].manaCounters.white = 1
    game.seats[0].manaCounters.black = 1
    expect(game.cast(despark, { targetCardId: 'bear' }).ok).toBe(false)
    const cast = game.cast(despark, { targetCardId: 'angel' })
    expect(cast.ok, cast.error).toBe(true)
    game.resolve()
    expect(game.ids(game.seats[1].exileCards)).toEqual(['angel'])
    expect(getCardSpellSummary(despark)?.targetWhere).toEqual({ manaValueAtLeast: 4 })
  })

  it('exiles a black or red permanent, not a green or white one (Celestial Purge)', () => {
    const game = table()
    game.put(1, 'battlefieldCards', 'Grizzly Bears', 'bear')
    game.put(1, 'battlefieldCards', 'Pacifism', 'pacifism')
    const purge = game.put(0, 'handCards', 'Celestial Purge', 'purge')
    game.seats[0].manaCounters.white = 1
    game.seats[0].manaCounters.colorless = 1
    expect(game.cast(purge, { targetCardId: 'bear' }).ok).toBe(false)
    expect(game.cast(purge, { targetCardId: 'pacifism' }).ok).toBe(false)
    game.put(1, 'battlefieldCards', 'Hypnotic Specter', 'specter')
    const cast = game.cast(purge, { targetCardId: 'specter' })
    expect(cast.ok, cast.error).toBe(true)
    game.resolve()
    expect(game.ids(game.seats[1].exileCards)).toEqual(['specter'])
  })

  it('puts a permanent you own, not one you only control, on the bottom of your library (Tel-Jilad Stylus)', () => {
    const game = table()
    game.put(0, 'battlefieldCards', 'Tel-Jilad Stylus', 'stylus')
    game.put(0, 'battlefieldCards', 'Grizzly Bears', 'borrowed', 2)
    game.put(0, 'battlefieldCards', 'Ornithopter', 'thopter')
    expect(game.activate('stylus', 'borrowed').ok).toBe(false)
    const activated = game.activate('stylus', 'thopter')
    expect(activated.ok, activated.error).toBe(true)
    game.resolve()
    expect(game.ids(game.seats[0].mainDeck)).toEqual(['thopter'])
  })
})

describe('graveyard target filters', () => {
  it('returns an artifact or enchantment card from your graveyard, not a creature card (Argivian Find)', () => {
    const game = table()
    game.put(0, 'graveyardCards', 'Grizzly Bears', 'gy-bear')
    game.put(0, 'graveyardCards', 'Sol Ring', 'gy-ring')
    game.put(1, 'graveyardCards', 'Sol Ring', 'their-ring')
    const find = game.put(0, 'handCards', 'Argivian Find', 'find')
    game.seats[0].manaCounters.white = 1
    expect(game.cast(find, { targetCardId: 'gy-bear' }).ok).toBe(false)
    expect(game.cast(find, { targetCardId: 'their-ring' }).ok).toBe(false)
    const cast = game.cast(find, { targetCardId: 'gy-ring' })
    expect(cast.ok, cast.error).toBe(true)
    game.resolve()
    expect(game.ids(game.seats[0].handCards)).toEqual(['gy-ring'])
  })

  it('returns a basic land card from your graveyard (Groundskeeper)', () => {
    const game = table()
    game.put(0, 'battlefieldCards', 'Groundskeeper', 'keeper')
    game.put(0, 'graveyardCards', 'Forest', 'gy-forest')
    game.put(0, 'graveyardCards', 'Sol Ring', 'gy-ring')
    game.seats[0].manaCounters.green = 1
    game.seats[0].manaCounters.colorless = 1
    expect(game.activate('keeper', 'gy-ring').ok).toBe(false)
    const activated = game.activate('keeper', 'gy-forest')
    expect(activated.ok, activated.error).toBe(true)
    game.resolve()
    expect(game.ids(game.seats[0].handCards)).toEqual(['gy-forest'])
  })

  it('returns a Rebel permanent card with mana value 5 or less to the battlefield (Ramosian Revivalist)', () => {
    const game = table()
    game.put(0, 'battlefieldCards', 'Ramosian Revivalist', 'revivalist')
    game.put(0, 'graveyardCards', 'Grizzly Bears', 'gy-bear')
    game.put(0, 'graveyardCards', 'Ramosian Lieutenant', 'gy-rebel')
    game.seats[0].manaCounters.colorless = 6
    expect(game.activate('revivalist', 'gy-bear').ok).toBe(false)
    const activated = game.activate('revivalist', 'gy-rebel')
    expect(activated.ok, activated.error).toBe(true)
    game.resolve()
    expect(game.ids(game.seats[0].battlefieldCards)).toContain('gy-rebel')
  })
})

describe('target filters in the client', () => {
  const bear = { id: 'bear', type_line: 'Creature — Bear', colors: ['G'], cmc: 2, ownerSeatId: 2 }
  const ring = { id: 'ring', type_line: 'Artifact', colors: [], cmc: 1, ownerSeatId: 1 }

  it('reads the filter keys the converter writes', () => {
    expect(matchesCostFilter(ring, { types: ['Artifact'], not: { types: ['Creature'] }, manaValueAtMost: 1 })).toBe(true)
    expect(matchesCostFilter(bear, { manaValueAtLeast: 4 })).toBe(false)
    expect(matchesCostFilter(bear, { anyOf: [{ hasColor: 'B' }, { hasColor: 'R' }] })).toBe(false)
    expect(matchesCostFilter(ring, { colorless: true })).toBe(true)
    expect(matchesCostFilter(bear, { types: ['Creature'], lacksSubtype: 'Bear' })).toBe(false)
    expect(matchesCostFilter(bear, { owner: 'you' }, { casterSeatId: 1 })).toBe(false)
    expect(matchesCostFilter(ring, { another: true }, { sourceId: 'ring' })).toBe(false)
    expect(matchesTargetRequirements(ring, 1, 1, { requireController: true, where: { manaValueIs: 1 } })).toBe(true)
    expect(matchesTargetRequirements(bear, 1, 1, { where: { manaValueIs: 1 } })).toBe(false)
  })
})
