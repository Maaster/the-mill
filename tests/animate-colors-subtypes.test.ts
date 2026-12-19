import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// ET2: animated lands that become a colored creature ("a 2/2 blue Elemental
// creature with flying", "a 4/4 black and green Elemental Horror creature"),
// "target Forest", and "loses all abilities and has base power and toughness
// 0/1 until end of turn".
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Quirion Druid', 'Woodwraith Corrupter', 'Balduvian Frostwaker', 'Elvish Branchbender',
    'Humble', 'Forest', 'Plains', 'Snow-Covered Island', 'Serra Angel', 'Llanowar Elves'])
})

function table() {
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 3, step: 'main1',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const put = (seatId: number, name: string, id: string) => {
    const permanent = { ...structuredClone(cards.get(name)), id, ownerSeatId: seatId, rotation: 0, damageMarked: 0, x: 0, y: 0,
      enteredTurnNumber: 0 }
    seats[seatId - 1].battlefieldCards.push(permanent)
    return permanent
  }
  const resolveAll = () => {
    for (let guard = 0; state.stack.length > 0; guard += 1) {
      expect(guard).toBeLessThan(10)
      const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
    }
  }
  const activate = (cardId: string, targetCardId: string) => {
    const activated: any = activateLandAbility(seats, state, 1, cardId, 0, targetCardId)
    if (activated.ok) resolveAll()
    return activated
  }
  const derived = (card: any) => deriveCardCharacteristics(card, state.continuousEffects, seats, state) as any
  return { seats, state, put, activate, resolveAll, derived }
}

describe('animated lands with colors and creature types', () => {
  it('makes a land a 2/2 green creature that is still a land, for good (Quirion Druid)', () => {
    const game = table()
    game.put(1, 'Quirion Druid', 'druid')
    const plains = game.put(1, 'Plains', 'plains')
    expect(game.activate('druid', 'plains').ok).toBe(true)
    const land = game.derived(plains)
    expect([land.power, land.toughness]).toEqual([2, 2])
    expect(land.colors).toEqual(['G'])
    expect(land.typeLine).toMatch(/Land/)
    expect(land.typeLine).toMatch(/Creature/)
    // It lasts past the end of the turn.
    game.state.turnNumber = 4
    expect(game.derived(plains).colors).toEqual(['G'])
  })

  it('targets only a Forest, which becomes a 4/4 black and green Elemental Horror (Woodwraith Corrupter)', () => {
    const game = table()
    game.put(1, 'Woodwraith Corrupter', 'corrupter')
    game.put(1, 'Plains', 'plains')
    const forest = game.put(1, 'Forest', 'forest')
    expect(game.activate('corrupter', 'plains').ok).toBe(false)
    expect(game.activate('corrupter', 'forest').ok).toBe(true)
    const land = game.derived(forest)
    expect([land.power, land.toughness]).toEqual([4, 4])
    expect([...land.colors].sort()).toEqual(['B', 'G'])
    expect(land.typeLine).toMatch(/Forest/)
    expect(land.typeLine).toMatch(/Elemental/)
    expect(land.typeLine).toMatch(/Horror/)
  })

  it('makes a snow land a 2/2 blue Elemental with flying (Balduvian Frostwaker)', () => {
    const game = table()
    game.put(1, 'Balduvian Frostwaker', 'frostwaker')
    game.put(1, 'Plains', 'plains')
    const island = game.put(1, 'Snow-Covered Island', 'island')
    expect(game.activate('frostwaker', 'plains').ok).toBe(false)
    expect(game.activate('frostwaker', 'island').ok).toBe(true)
    const land = game.derived(island)
    expect([land.power, land.toughness, land.colors]).toEqual([2, 2, ['U']])
    expect(land.keywords).toContain('Flying')
    expect(land.typeLine).toMatch(/Elemental/)
  })

  it('makes a Forest an X/X Treefolk, X the number of Elves you control (Elvish Branchbender)', () => {
    const game = table()
    game.put(1, 'Elvish Branchbender', 'branchbender')
    game.put(1, 'Llanowar Elves', 'elves')
    const forest = game.put(1, 'Forest', 'forest')
    expect(game.activate('branchbender', 'forest').ok).toBe(true)
    const land = game.derived(forest)
    expect([land.power, land.toughness]).toEqual([2, 2])
    expect(land.typeLine).toMatch(/Treefolk/)
  })
})

describe('loses all abilities and has base power and toughness 0/1', () => {
  it('removes flying and sets 0/1 until end of turn (Humble)', () => {
    const game = table()
    const angel = game.put(2, 'Serra Angel', 'angel')
    const spell = { ...structuredClone(cards.get('Humble')), id: 'humble', ownerSeatId: 1, rotation: 0 }
    game.seats[0].handCards.push(spell)
    const cast: any = castSpell(game.seats, game.state, 1, spell.id, getCardSpellDefinition(spell), { targetCardId: 'angel' },
      getBattlefieldTriggeredAbilities)
    expect(cast.ok, cast.error).toBe(true)
    game.resolveAll()
    const humbled = game.derived(angel)
    expect([humbled.power, humbled.toughness]).toEqual([0, 1])
    expect(humbled.keywords ?? []).not.toContain('Flying')
    expect(humbled.keywords ?? []).not.toContain('Vigilance')
  })
})
