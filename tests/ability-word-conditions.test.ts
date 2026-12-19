import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// RV2: threshold, delirium and fateful hour (Toxic Stench, Violent Urge,
// Thraben Doomsayer, Cephalid Inkmage), and a target player's revealed hand
// read by the next step (Inquisition).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Toxic Stench', 'Violent Urge', 'Thraben Doomsayer', 'Cephalid Inkmage', 'Inquisition',
    'Grizzly Bears', 'Island', 'Lightning Bolt', 'Divination', 'Sol Ring', 'Swords to Plowshares'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const cast = (name: string, targets: Record<string, unknown> = {}) => {
    const spell = copy(name, `${name}-card`)
    seats[0].handCards.push(spell)
    const cast = castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), targets, getBattlefieldTriggeredAbilities, {}) as any
    expect(cast.ok, cast.error).toBe(true)
  }
  const resolveAll = () => {
    for (let guard = 0; guard < 20 && (state.stack.length || state.pendingKeywordChoice); guard += 1) {
      const choice = state.pendingKeywordChoice
      if (choice) {
        const answered = resolvePendingKeywordChoice(seats, state, choice.chooserSeatId,
          { value: String(choice.decision?.options?.[0]?.value ?? '') })
        expect(answered.ok, answered.error).toBe(true)
        continue
      }
      const resolved = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
    }
  }
  const graveyard = (...names: string[]) => names.forEach((name, index) => seats[0].graveyardCards.push(copy(name, `gy-${index}`)))
  const characteristics = (card: any) => {
    refreshBattlefieldRuleEffects(seats, state)
    return deriveCardCharacteristics(card, state.continuousEffects, seats, state)
  }
  return { seats, state, copy, cast, resolveAll, graveyard, characteristics }
}

describe('threshold (RV2)', () => {
  it('gives -1/-1 below threshold and destroys instead at threshold (Toxic Stench)', () => {
    const below = table()
    const bear = below.copy('Grizzly Bears', 'bear', 2)
    below.seats[1].battlefieldCards.push(bear)
    below.graveyard(...Array(6).fill('Island'))
    below.cast('Toxic Stench', { targetCardId: 'bear' })
    below.resolveAll()
    expect(below.characteristics(bear)).toMatchObject({ power: 1, toughness: 1 })

    const at = table()
    at.seats[1].battlefieldCards.push(at.copy('Grizzly Bears', 'bear', 2))
    at.graveyard(...Array(7).fill('Island'))
    at.cast('Toxic Stench', { targetCardId: 'bear' })
    at.resolveAll()
    expect(at.seats[1].battlefieldCards).toHaveLength(0)
    expect(at.seats[1].graveyardCards.map((card: any) => card.id)).toEqual(['bear'])
  })

  it("can't be blocked only with seven or more cards in your graveyard (Cephalid Inkmage)", () => {
    const game = table()
    const inkmage = game.copy('Cephalid Inkmage', 'inkmage')
    game.seats[0].battlefieldCards.push(inkmage)
    game.graveyard(...Array(6).fill('Island'))
    expect(game.characteristics(inkmage).keywords).not.toContain("Can't be blocked")
    game.seats[0].graveyardCards.push(game.copy('Island', 'gy-7'))
    expect(game.characteristics(inkmage).keywords).toContain("Can't be blocked")
  })
})

describe('delirium (RV2)', () => {
  it('adds double strike only with four card types in your graveyard (Violent Urge)', () => {
    const three = table()
    const bear = three.copy('Grizzly Bears', 'bear')
    three.seats[0].battlefieldCards.push(bear)
    three.graveyard('Island', 'Lightning Bolt', 'Divination')
    three.cast('Violent Urge', { targetCardId: 'bear' })
    three.resolveAll()
    expect(three.characteristics(bear).power).toBe(3)
    expect(three.characteristics(bear).keywords).toContain('First Strike')
    expect(three.characteristics(bear).keywords).not.toContain('Double Strike')

    const four = table()
    const other = four.copy('Grizzly Bears', 'bear')
    four.seats[0].battlefieldCards.push(other)
    four.graveyard('Island', 'Lightning Bolt', 'Divination', 'Sol Ring')
    four.cast('Violent Urge', { targetCardId: 'bear' })
    four.resolveAll()
    expect(four.characteristics(other).keywords).toContain('Double Strike')
  })
})

describe('fateful hour (RV2)', () => {
  it('gives other creatures you control +2/+2 at 5 or less life (Thraben Doomsayer)', () => {
    const game = table()
    const bear = game.copy('Grizzly Bears', 'bear')
    const doomsayer = game.copy('Thraben Doomsayer', 'doomsayer')
    game.seats[0].battlefieldCards.push(bear, doomsayer)
    game.seats[0].lifeTotal = 6
    expect(game.characteristics(bear)).toMatchObject({ power: 2, toughness: 2 })
    game.seats[0].lifeTotal = 5
    expect(game.characteristics(bear)).toMatchObject({ power: 4, toughness: 4 })
    expect(game.characteristics(doomsayer)).toMatchObject({ power: 2, toughness: 2 })
  })
})

describe('a revealed hand read by the next step (RV2)', () => {
  it('deals damage equal to the white cards in the target player\'s hand (Inquisition)', () => {
    const game = table()
    game.seats[1].handCards.push(game.copy('Swords to Plowshares', 'stp-1', 2), game.copy('Swords to Plowshares', 'stp-2', 2),
      game.copy('Island', 'their-island', 2))
    game.cast('Inquisition', { targetSeatId: 2 })
    game.resolveAll()
    expect(game.seats[1].lifeTotal).toBe(18)
    expect(game.seats[1].handCards).toHaveLength(3)
  })
})
