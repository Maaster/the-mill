import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { deriveCardCharacteristics, hasCreatureSubtype } from '../server/rules-characteristics.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { getLandManaOptionsForGame } from '../server/rules-mana.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// SX1: statics that set base power and toughness (layer 7b), change types
// (layer 4) and colors (layer 5), and remove abilities (layer 6), from the
// native definitions: Humility, Frogify, Darksteel Mutation, Lignify, Deep Freeze,
// Living Lands, Godhead of Awe, Circle of the Moon Druid, Blanket of Night.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Humility', 'Frogify', 'Darksteel Mutation', 'Lignify', 'Deep Freeze', 'Living Lands',
    'Godhead of Awe', 'Circle of the Moon Druid', 'Blanket of Night', 'Serra Angel', 'Changeling Outcast', 'Grizzly Bears',
    'Forest', 'Mountain'])
})

function table() {
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 3, step: 'main1', activeSeatId: 1,
    prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const put = (name: string, id: string, seatId = 1, extra: any = {}) => {
    const permanent = { ...structuredClone(cards.get(name)), id, ownerSeatId: seatId, rotation: 0, damageMarked: 0,
      x: 0, y: 0, enteredTurnNumber: 0, ...extra }
    seats[seatId - 1].battlefieldCards.push(permanent)
    return permanent
  }
  const derive = (permanent: any) => {
    refreshBattlefieldRuleEffects(seats, state)
    return deriveCardCharacteristics(permanent, state.continuousEffects, seats, state) as any
  }
  return { seats, state, put, derive }
}

describe('characteristic-setting statics', () => {
  it('makes all creatures 1/1 without abilities (Humility)', () => {
    const game = table()
    game.put('Humility', 'humility')
    const angel = game.put('Serra Angel', 'angel', 2)
    const derived = game.derive(angel)
    expect([derived.power, derived.toughness]).toEqual([1, 1])
    expect(derived.keywords).toEqual([])
    expect(derived.abilitiesRemoved).toBe(true)
  })

  it('turns the enchanted creature into a blue 1/1 Frog creature with no abilities (Frogify)', () => {
    const game = table()
    const angel = game.put('Serra Angel', 'angel', 2)
    game.put('Frogify', 'frogify', 1, { attachedToCardId: 'angel' })
    const derived = game.derive(angel)
    expect(derived.typeLine).toBe('Creature — Frog')
    expect(derived.colors).toEqual(['U'])
    expect([derived.power, derived.toughness]).toEqual([1, 1])
    expect(derived.keywords).toEqual([])
  })

  it('makes it a 0/1 Insect artifact creature with indestructible only (Darksteel Mutation)', () => {
    const game = table()
    const angel = game.put('Serra Angel', 'angel', 2)
    game.put('Darksteel Mutation', 'mutation', 1, { attachedToCardId: 'angel' })
    const derived = game.derive(angel)
    expect(derived.typeLine).toBe('Artifact Creature — Insect')
    expect([derived.power, derived.toughness]).toEqual([0, 1])
    expect(derived.keywords).toEqual(['Indestructible'])
    expect(derived.colors).toEqual(['W'])
  })

  it('makes it a 0/4 Treefolk that loses its other creature types, changeling included (Lignify)', () => {
    const game = table()
    const bears = game.put('Grizzly Bears', 'bears', 2)
    game.put('Lignify', 'lignify', 1, { attachedToCardId: 'bears' })
    const derived = game.derive(bears)
    expect(derived.typeLine).toBe('Creature — Treefolk')
    expect([derived.power, derived.toughness]).toEqual([0, 4])

    const outcast = game.put('Changeling Outcast', 'outcast', 2)
    game.put('Lignify', 'lignify-2', 1, { attachedToCardId: 'outcast' })
    const changeling = game.derive(outcast)
    expect(hasCreatureSubtype(outcast, 'Treefolk', changeling)).toBe(true)
    expect(hasCreatureSubtype(outcast, 'Elf', changeling)).toBe(false)
    // Without Lignify, the changeling is every creature type.
    const plain = game.put('Changeling Outcast', 'outcast-2', 2)
    expect(hasCreatureSubtype(plain, 'Elf', game.derive(plain))).toBe(true)
  })

  it('gives a 0/4 base, defender only, and adds blue and Wall (Deep Freeze)', () => {
    const game = table()
    const angel = game.put('Serra Angel', 'angel', 2)
    game.put('Deep Freeze', 'freeze', 1, { attachedToCardId: 'angel' })
    const derived = game.derive(angel)
    expect([derived.power, derived.toughness]).toEqual([0, 4])
    expect(derived.keywords).toEqual(['Defender'])
    expect([...derived.colors].sort()).toEqual(['U', 'W'])
    expect(derived.typeLine).toBe('Creature — Angel Wall')
  })

  it('makes Forests 1/1 creatures that are still lands, and nothing else (Living Lands)', () => {
    const game = table()
    game.put('Living Lands', 'living-lands')
    const forest = game.put('Forest', 'forest', 2)
    const mountain = game.put('Mountain', 'mountain', 2)
    const derived = game.derive(forest)
    expect(derived.typeLine).toMatch(/\bLand\b/)
    expect(derived.typeLine).toMatch(/\bCreature\b/)
    expect(derived.typeLine).toMatch(/\bForest\b/)
    expect([derived.power, derived.toughness]).toEqual([1, 1])
    expect(game.derive(mountain).typeLine).not.toMatch(/\bCreature\b/)
  })

  it('sets other creatures to 1/1, not itself (Godhead of Awe)', () => {
    const game = table()
    const godhead = game.put('Godhead of Awe', 'godhead')
    const angel = game.put('Serra Angel', 'angel', 2)
    const angelDerived = game.derive(angel)
    expect([angelDerived.power, angelDerived.toughness]).toEqual([1, 1])
    expect(angelDerived.keywords).toContain('Flying')
    const own = game.derive(godhead)
    expect([own.power, own.toughness]).toEqual([4, 4])
  })

  it('is a 4/2 Bear only during its controller\'s turn (Circle of the Moon Druid)', () => {
    const game = table()
    const druid = game.put('Circle of the Moon Druid', 'druid')
    const yours = game.derive(druid)
    expect(yours.typeLine).toBe('Creature — Bear')
    expect([yours.power, yours.toughness]).toEqual([4, 2])
    game.state.activeSeatId = 2
    const theirs = game.derive(druid)
    expect(theirs.typeLine).toBe('Creature — Human Elf Druid')
    expect([theirs.power, theirs.toughness]).toEqual([2, 4])
  })

  it('makes each land a Swamp in addition to its other land types (Blanket of Night)', () => {
    const game = table()
    game.put('Blanket of Night', 'blanket')
    const mountain = game.put('Mountain', 'mountain', 2)
    expect(game.derive(mountain).typeLine).toMatch(/\bMountain\b.*\bSwamp\b/)
    expect(getLandManaOptionsForGame(mountain, game.seats, game.state)).toEqual(expect.arrayContaining(['red', 'black']))
  })
})
