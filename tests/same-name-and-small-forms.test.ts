import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// TZ4: "target <kind> and all other <kinds> with the same name as that <kind>"
// (Maelstrom Pulse, Echoing Decay, Echoing Truth): the target's name, read as
// the spell resolves (sameNameAsCard), across all players' permanents.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Maelstrom Pulse', 'Echoing Decay', 'Echoing Truth', 'Grizzly Bears', 'Hill Giant',
    'Sol Ring'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 20, blue: 20, black: 20, red: 20, green: 20, colorless: 20 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  // You control a Grizzly Bears and a Hill Giant; the opponent a Grizzly Bears and a Sol Ring.
  seats[0].battlefieldCards.push(copy('Grizzly Bears', 'bears-1'), copy('Hill Giant', 'giant'))
  seats[1].battlefieldCards.push(copy('Grizzly Bears', 'bears-2', 2), copy('Sol Ring', 'ring', 2))
  const cast = (name: string, id: string, targets: any) => {
    const spell = copy(name, id)
    seats[0].handCards.push(spell)
    const response: any = castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), targets, getBattlefieldTriggeredAbilities)
    expect(response.ok, response.error).toBe(true)
    const resolved: any = resolveTopOfStack(seats, state)
    expect(resolved.ok, resolved.error).toBe(true)
  }
  const ids = (seat: any, zone = 'battlefieldCards') => seat[zone].map((card: any) => card.id).sort()
  const toughness = (seat: any, id: string) => {
    refreshBattlefieldRuleEffects(seats, state)
    const card = seat.battlefieldCards.find((item: any) => item.id === id)
    return deriveCardCharacteristics(card, state.continuousEffects ?? [], seats, state).toughness
  }
  return { seats, state, cast, ids, toughness }
}

describe('the target and all other permanents with the same name', () => {
  it('destroys every Grizzly Bears, and nothing else (Maelstrom Pulse)', () => {
    const game = table()
    game.cast('Maelstrom Pulse', 'pulse', { targetCardId: 'bears-2' })
    expect(game.ids(game.seats[0])).toEqual(['giant'])
    expect(game.ids(game.seats[1])).toEqual(['ring'])
    expect(game.ids(game.seats[0], 'graveyardCards')).toEqual(['bears-1', 'pulse'])
    expect(game.ids(game.seats[1], 'graveyardCards')).toEqual(['bears-2'])
  })

  it('gives the target and the other creatures with its name -2/-2 once each (Echoing Decay)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push({ ...structuredClone(cards.get('Hill Giant')), id: 'giant-2', ownerSeatId: 1,
      rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
    game.cast('Echoing Decay', 'decay', { targetCardId: 'giant' })
    expect(game.toughness(game.seats[0], 'giant')).toBe(1)
    expect(game.toughness(game.seats[0], 'giant-2')).toBe(1)
    expect(game.toughness(game.seats[0], 'bears-1')).toBe(2)
  })

  it('returns every permanent with the target\'s name to its owner\'s hand (Echoing Truth)', () => {
    const game = table()
    game.cast('Echoing Truth', 'truth', { targetCardId: 'bears-1' })
    expect(game.ids(game.seats[0], 'handCards')).toEqual(['bears-1'])
    expect(game.ids(game.seats[1], 'handCards')).toEqual(['bears-2'])
    expect(game.ids(game.seats[1])).toEqual(['ring'])
  })
})
