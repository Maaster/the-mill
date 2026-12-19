import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities } from '../server/card-rules.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { activateKeywordAbility } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardProfiles } from './support/game-fixtures'

// KT7: imported Embalm (702.128a) and Eternalize (702.129a) creatures, read
// from the catalog keyword and its cost.
let cards: Map<string, any>

beforeAll(async () => {
  // The profiles carry the catalog's keyword costs, as the app's catalog does.
  const profiles = await loadCommanderCardProfiles(['Sacred Cat', 'Anointer Priest', 'Proven Combatant'])
  cards = new Map(profiles.map((profile: any) => [profile.name, profile]))
})

function table() {
  const copy = (name: string, id: string) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId: 1,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const activate = (id: string, ability: string) =>
    activateKeywordAbility(seats, state, 1, id, ability, undefined, [], [], undefined, getBattlefieldTriggeredAbilities) as any
  const resolve = () => expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
  return { seats, state, copy, activate, resolve }
}

describe('imported Embalm and Eternalize', () => {
  it('embalms Sacred Cat for {W} at sorcery speed: a white Zombie Cat token with lifelink and no mana cost', () => {
    const game = table()
    game.seats[0].graveyardCards.push(game.copy('Sacred Cat', 'cat'))
    game.seats[0].manaCounters.white = 1
    // Not without priority in a main phase with an empty stack (only as a sorcery).
    game.state.step = 'upkeep'
    expect(game.activate('cat', 'embalm').ok).toBe(false)
    game.state.step = 'precombatMain'
    const activation = game.activate('cat', 'embalm')
    expect(activation.ok, activation.error).toBe(true)
    expect(game.seats[0].manaCounters.white).toBe(0)
    expect(game.seats[0].exileCards.map((card: any) => card.id)).toEqual(['cat'])
    game.resolve()
    const token = game.seats[0].battlefieldCards[0]
    expect(token).toMatchObject({ isToken: true, name: 'Sacred Cat', mana_cost: '', colors: ['W'] })
    const characteristics = deriveCardCharacteristics(token, game.state.continuousEffects, game.seats)
    expect(characteristics.typeLine).toMatch(/Cat Zombie|Zombie Cat/)
    expect(characteristics.keywords).toContain('Lifelink')
  })

  it("embalms Anointer Priest: the token's own ability sees it enter and you gain 1 life", () => {
    const game = table()
    game.seats[0].graveyardCards.push(game.copy('Anointer Priest', 'priest'))
    game.seats[0].manaCounters = { white: 1, blue: 0, black: 0, red: 0, green: 0, colorless: 2 }
    // {3}{W}: not with {2}{W}.
    expect(game.activate('priest', 'embalm').ok).toBe(false)
    game.seats[0].manaCounters.colorless = 3
    const activation = game.activate('priest', 'embalm')
    expect(activation.ok, activation.error).toBe(true)
    game.resolve()
    expect(game.state.stack).toHaveLength(1)
    game.resolve()
    expect(game.seats[0].lifeTotal).toBe(21)
  })

  it('eternalizes Proven Combatant for {4}{U}{U}: a 4/4 black Zombie token', () => {
    const game = table()
    game.seats[0].graveyardCards.push(game.copy('Proven Combatant', 'combatant'))
    game.seats[0].manaCounters = { white: 0, blue: 2, black: 0, red: 0, green: 0, colorless: 4 }
    const activation = game.activate('combatant', 'eternalize')
    expect(activation.ok, activation.error).toBe(true)
    game.resolve()
    const token = game.seats[0].battlefieldCards[0]
    expect(token).toMatchObject({ isToken: true, name: 'Proven Combatant', mana_cost: '', colors: ['B'] })
    const characteristics = deriveCardCharacteristics(token, game.state.continuousEffects, game.seats)
    expect([characteristics.power, characteristics.toughness]).toEqual([4, 4])
    expect(characteristics.typeLine).toMatch(/\bZombie\b/)
  })
})
