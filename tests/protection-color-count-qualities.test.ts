import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { deriveCardCharacteristics, isProtectedFromCard } from '../server/rules-characteristics.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// ZC26: protection from multicolored, from monocolored (105.2b-c), from Arcane
// and from Kavu (702.16): imported cards promoted once the engine reads the quality.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Spectrum Sentinel', 'Guardian of the Guildpact', 'Kitsune Riftwalker', 'Shoreline Raider',
    'Terminate', 'Lightning Bolt', 'Glacial Ray', 'Flametongue Kavu', 'Grizzly Bears'])
})

function table(creature: string) {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 2, prioritySeatId: 2, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  seats[0].battlefieldCards.push(copy(creature, 'protected'))
  const canTarget = (spellName: string, id: string) => {
    const spell = copy(spellName, id, 2)
    seats[1].handCards.push(spell)
    const response: any = castSpell(seats, state, 2, id, getCardSpellDefinition(spell), { targetCardId: 'protected' },
      getBattlefieldTriggeredAbilities)
    state.stack = []
    return response.ok === true
  }
  return { seats, state, copy, canTarget }
}

describe('protection from a color count, a spell subtype and a creature type', () => {
  it('can\'t be targeted by a multicolored spell, but by a monocolored one (Spectrum Sentinel)', () => {
    const game = table('Spectrum Sentinel')
    expect(game.canTarget('Terminate', 'terminate')).toBe(false)
    expect(game.canTarget('Lightning Bolt', 'bolt')).toBe(true)
  })

  it('can\'t be targeted by a monocolored spell, but by a multicolored one (Guardian of the Guildpact)', () => {
    const game = table('Guardian of the Guildpact')
    expect(game.canTarget('Lightning Bolt', 'bolt')).toBe(false)
    expect(game.canTarget('Terminate', 'terminate')).toBe(true)
  })

  it('has protection from Arcane spells, not from other instants (Kitsune Riftwalker)', () => {
    const game = table('Kitsune Riftwalker')
    const characteristics = deriveCardCharacteristics(game.seats[0].battlefieldCards[0], [], game.seats, game.state)
    const ray = game.copy('Glacial Ray', 'ray', 2)
    const bolt = game.copy('Lightning Bolt', 'bolt', 2)
    expect(isProtectedFromCard(characteristics, ray, deriveCardCharacteristics(ray, [], game.seats, game.state))).toBe(true)
    expect(isProtectedFromCard(characteristics, bolt, deriveCardCharacteristics(bolt, [], game.seats, game.state))).toBe(false)
  })

  it('has protection from Kavu sources only (Shoreline Raider)', () => {
    const game = table('Shoreline Raider')
    const raider = game.seats[0].battlefieldCards[0]
    const characteristics = deriveCardCharacteristics(raider, [], game.seats, game.state)
    const kavu = game.copy('Flametongue Kavu', 'kavu', 2)
    const bears = game.copy('Grizzly Bears', 'bears', 2)
    expect(isProtectedFromCard(characteristics, kavu, deriveCardCharacteristics(kavu, [], game.seats, game.state))).toBe(true)
    expect(isProtectedFromCard(characteristics, bears, deriveCardCharacteristics(bears, [], game.seats, game.state))).toBe(false)
  })
})
