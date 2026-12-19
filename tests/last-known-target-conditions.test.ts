import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// TC1: "Destroy target land. If that land was nonbasic, ..." — a follow-up
// reads the target as it last existed on the battlefield (608.2h), or as it
// is when it is still there.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Molten Rain', 'Thermokarst', 'Extinguish the Light', 'Rite of the Serpent',
    'Sold Out', 'Filigree Fracture', 'Brackish Blunder', 'Wings of the Cosmos', 'Forest', 'Snow-Covered Forest',
    'Command Tower', 'Hill Giant', 'Grizzly Bears', 'Darksteel Myr', 'Sol Ring', 'Jace\'s Erasure', 'Darksteel Relic'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 2) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: [1, 2, 3].map((index) => copy('Forest', `library-${id}-${index}`, id)),
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const permanent = (name: string, id: string) => {
    const card = copy(name, id)
    seats[1].battlefieldCards.push(card)
    return card
  }
  const cast = (name: string, targetCardId: string) => {
    const spell = copy(name, `spell-${name}`, 1)
    seats[0].handCards.push(spell)
    const definition = getCardSpellDefinition(spell)
    expect(definition, name).toBeTruthy()
    const response: any = castSpell(seats, state, 1, spell.id, definition, { targetCardId }, getBattlefieldTriggeredAbilities)
    expect(response.ok, response.error).toBe(true)
    const resolved: any = resolveTopOfStack(seats, state)
    expect(resolved.ok, resolved.error).toBe(true)
    expect(state.pendingKeywordChoice).toBeFalsy()
  }
  const zone = (seat: number, field: string) => seats[seat - 1][field].map((card: any) => card.id)
  return { seats, state, permanent, cast, zone }
}

describe('conditions on a target the same spell moved (TC1)', () => {
  it('deals 2 damage to the controller of a destroyed nonbasic land, not a basic one (Molten Rain)', () => {
    const nonbasic = table()
    nonbasic.permanent('Command Tower', 'tower')
    nonbasic.cast('Molten Rain', 'tower')
    expect(nonbasic.zone(2, 'graveyardCards')).toEqual(['tower'])
    expect(nonbasic.seats.map((seat: any) => seat.lifeTotal)).toEqual([20, 18])
    const basic = table()
    basic.permanent('Forest', 'forest')
    basic.cast('Molten Rain', 'forest')
    expect(basic.zone(2, 'graveyardCards')).toEqual(['forest'])
    expect(basic.seats.map((seat: any) => seat.lifeTotal)).toEqual([20, 20])
  })

  it('gains 1 life only for a snow land (Thermokarst)', () => {
    const snow = table()
    snow.permanent('Snow-Covered Forest', 'snow')
    snow.cast('Thermokarst', 'snow')
    expect(snow.seats[0].lifeTotal).toBe(21)
    const plain = table()
    plain.permanent('Forest', 'forest')
    plain.cast('Thermokarst', 'forest')
    expect(plain.seats[0].lifeTotal).toBe(20)
  })

  it('reads the mana value of the destroyed creature (Extinguish the Light)', () => {
    const small = table()
    small.permanent('Grizzly Bears', 'bears')
    small.cast('Extinguish the Light', 'bears')
    expect(small.zone(2, 'graveyardCards')).toEqual(['bears'])
    expect(small.seats[0].lifeTotal).toBe(23)
    const large = table()
    large.permanent('Hill Giant', 'giant')
    large.cast('Extinguish the Light', 'giant')
    expect(large.zone(2, 'graveyardCards')).toEqual(['giant'])
    expect(large.seats[0].lifeTotal).toBe(20)
  })

  it('reads counters and damage the creature had when it left (Rite of the Serpent, Sold Out)', () => {
    const countered = table()
    countered.permanent('Grizzly Bears', 'bears').plusOneCounters = 1
    countered.cast('Rite of the Serpent', 'bears')
    expect(countered.zone(2, 'graveyardCards')).toEqual(['bears'])
    expect(countered.seats[0].battlefieldCards.map((card: any) => card.name)).toEqual(['Snake'])
    const plain = table()
    plain.permanent('Grizzly Bears', 'bears')
    plain.cast('Rite of the Serpent', 'bears')
    expect(plain.seats[0].battlefieldCards).toEqual([])

    const damaged = table()
    const giant = damaged.permanent('Hill Giant', 'giant')
    giant.damageMarked = 1
    giant.damagedTurnNumber = damaged.state.turnNumber
    damaged.cast('Sold Out', 'giant')
    expect(damaged.zone(2, 'exileCards')).toEqual(['giant'])
    expect(damaged.seats[0].battlefieldCards.map((card: any) => card.name)).toEqual(['Clue'])
    const undamaged = table()
    undamaged.permanent('Hill Giant', 'giant')
    undamaged.cast('Sold Out', 'giant')
    expect(undamaged.seats[0].battlefieldCards).toEqual([])
  })

  it('reads the colors of the destroyed permanent (Filigree Fracture)', () => {
    const blue = table()
    blue.permanent("Jace's Erasure", 'erasure')
    blue.cast('Filigree Fracture', 'erasure')
    expect(blue.zone(2, 'graveyardCards')).toEqual(['erasure'])
    expect(blue.seats[0].handCards).toHaveLength(1)
    const colorless = table()
    colorless.permanent('Sol Ring', 'ring')
    colorless.cast('Filigree Fracture', 'ring')
    expect(colorless.zone(2, 'graveyardCards')).toEqual(['ring'])
    expect(colorless.seats[0].handCards).toHaveLength(0)
  })

  it('reads a permanent that stayed on the battlefield as it is (indestructible, Extinguish the Light)', () => {
    const game = table()
    game.permanent('Darksteel Myr', 'myr')
    game.cast('Extinguish the Light', 'myr')
    expect(game.zone(2, 'battlefieldCards')).toEqual(['myr'])
    expect(game.seats[0].lifeTotal).toBe(23)
  })

  it('reads whether the returned creature was tapped (Brackish Blunder)', () => {
    const tapped = table()
    tapped.permanent('Grizzly Bears', 'bears').rotation = 90
    tapped.cast('Brackish Blunder', 'bears')
    expect(tapped.zone(2, 'handCards')).toEqual(['bears'])
    expect(tapped.seats[0].battlefieldCards.map((card: any) => card.name)).toEqual(['Map'])
    const untapped = table()
    untapped.permanent('Grizzly Bears', 'bears')
    untapped.cast('Brackish Blunder', 'bears')
    expect(untapped.zone(2, 'handCards')).toEqual(['bears'])
    expect(untapped.seats[0].battlefieldCards).toEqual([])
  })

  it('untaps the target it pumped (Wings of the Cosmos)', () => {
    const game = table()
    const bears = game.permanent('Grizzly Bears', 'bears')
    bears.rotation = 90
    game.cast('Wings of the Cosmos', 'bears')
    expect(bears.rotation).toBe(0)
  })
})
