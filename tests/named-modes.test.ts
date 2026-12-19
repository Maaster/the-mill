import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// ZC28: modal spells whose modes carry flavor-word names ("• Attack — ...",
// 700.2h) are promoted; the names label the modes only.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Battle Menu', 'Your Temple Is Under Attack', 'Grizzly Bears'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const cast = (name: string, modeIndex: number, targets: any = {}) => {
    const spell = copy(name, `spell-${modeIndex}`)
    seats[0].handCards.push(spell)
    const response: any = castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), targets, getBattlefieldTriggeredAbilities,
      { modeIndexes: [modeIndex] })
    expect(response.ok, response.error).toBe(true)
    const resolved: any = resolveTopOfStack(seats, state)
    expect(resolved.ok, resolved.error).toBe(true)
  }
  return { seats, state, copy, cast }
}

describe('modes with flavor-word names', () => {
  it('creates a 2/2 Knight in its Attack mode and gains 4 life in its Item mode (Battle Menu)', () => {
    const game = table()
    game.cast('Battle Menu', 0)
    expect(game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Knight')).toHaveLength(1)
    game.cast('Battle Menu', 3)
    expect(game.seats[0].lifeTotal).toBe(24)
  })

  it('gives your creatures indestructible in its Pray for Protection mode (Your Temple Is Under Attack)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Grizzly Bears', 'bears'))
    game.cast('Your Temple Is Under Attack', 0)
    const bears = deriveCardCharacteristics(game.seats[0].battlefieldCards[0], game.state.continuousEffects, game.seats, game.state)
    expect(bears.keywords.map((keyword: string) => keyword.toLowerCase())).toContain('indestructible')
  })
})
