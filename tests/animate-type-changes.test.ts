import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { advanceTurnWithCombat } from '../server/combat-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { expireEndOfTurnEffects } from '../server/rules-state.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// TA2: type changes that don't make the target a creature: "target land
// becomes a Swamp (an Island) until end of turn" (305.7), "becomes an artifact
// in addition to its other types" (205.1b), and "target creature (loses all
// abilities and) becomes a blue Frog with base power and toughness 1/1"
// (its creature types are replaced: 205.1a).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Slimy Kavu', 'Streambed Aquitects', 'Memnarch', 'Myr Landshaper', 'Argent Mutation',
    'Turn to Frog', 'Omnibian', 'Karplusan Forest', 'Forest', 'Island', 'Grizzly Bears', 'Wind Drake'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: [1, 2, 3].map((index) => copy('Island', `library-${id}-${index}`, id)),
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 3, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [], attackers: [], blockers: [] }
  const put = (seatId: number, name: string, id: string) => {
    const permanent = copy(name, id, seatId)
    seats[seatId - 1].battlefieldCards.push(permanent)
    return permanent
  }
  const resolve = () => {
    for (let guard = 0; state.stack.length > 0; guard += 1) {
      expect(guard).toBeLessThan(8)
      const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
    }
  }
  const activate = (sourceId: string, index: number, targetId: string) => {
    const activated: any = activateLandAbility(seats, state, 1, sourceId, index, targetId)
    expect(activated.ok, activated.error).toBe(true)
    resolve()
  }
  const cast = (name: string, id: string, targets: any) => {
    const spell = copy(name, id)
    seats[0].handCards.push(spell)
    const response: any = castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), targets, getBattlefieldTriggeredAbilities)
    expect(response.ok, response.error).toBe(true)
    resolve()
  }
  const characteristics = (card: any) => deriveCardCharacteristics(card, state.continuousEffects, seats, state)
  // The cleanup step (514.2), then the next turn.
  const nextTurn = () => {
    expireEndOfTurnEffects(state, seats)
    const next: any = advanceTurnWithCombat(seats, state)
    for (const key of Object.keys(state)) delete state[key]
    Object.assign(state, next)
  }
  return { seats, state, put, activate, cast, characteristics, nextTurn }
}

describe('a land becoming a basic land type', () => {
  it('makes the target land a Swamp until end of turn (Slimy Kavu)', () => {
    const game = table()
    game.put(1, 'Slimy Kavu', 'kavu')
    const karplusan = game.put(2, 'Karplusan Forest', 'karplusan')
    game.activate('kavu', 0, 'karplusan')
    // 305.7: only Swamp, without its printed mana abilities.
    expect(game.characteristics(karplusan).typeLine).toBe('Land — Swamp')
    expect(game.characteristics(karplusan).rulesTextAbilitiesRemoved).toBe(true)
    game.nextTurn()
    expect(game.characteristics(karplusan).typeLine).toBe('Land')
    expect(game.characteristics(karplusan).rulesTextAbilitiesRemoved).not.toBe(true)
  })

  it('makes a Forest an Island (Streambed Aquitects)', () => {
    const game = table()
    game.put(1, 'Streambed Aquitects', 'aquitects')
    const forest = game.put(2, 'Forest', 'forest')
    game.activate('aquitects', 1, 'forest')
    expect(game.characteristics(forest).typeLine).toBe('Basic Land — Island')
    // Not a creature target.
    const bears = game.put(2, 'Grizzly Bears', 'bears')
    game.seats[0].battlefieldCards[0].rotation = 0
    expect((activateLandAbility(game.seats, game.state, 1, 'aquitects', 1, 'bears') as any).ok).toBe(false)
    expect(game.characteristics(bears).typeLine).toBe('Creature — Bear')
  })
})

describe('becoming an artifact in addition to its other types', () => {
  it('lasts indefinitely (Memnarch)', () => {
    const game = table()
    game.put(1, 'Memnarch', 'memnarch')
    const bears = game.put(2, 'Grizzly Bears', 'bears')
    game.activate('memnarch', 0, 'bears')
    expect(game.characteristics(bears).typeLine).toBe('Creature Artifact — Bear')
    game.nextTurn()
    expect(game.characteristics(bears).typeLine).toBe('Creature Artifact — Bear')
  })

  it('lasts until end of turn on a land (Myr Landshaper)', () => {
    const game = table()
    game.put(1, 'Myr Landshaper', 'myr')
    const forest = game.put(1, 'Forest', 'forest')
    game.activate('myr', 0, 'forest')
    expect(game.characteristics(forest).typeLine).toBe('Basic Land Artifact — Forest')
    game.nextTurn()
    expect(game.characteristics(forest).typeLine).toBe('Basic Land — Forest')
  })

  it('also draws a card (Argent Mutation)', () => {
    const game = table()
    const forest = game.put(2, 'Forest', 'forest')
    game.cast('Argent Mutation', 'mutation', { targetCardId: 'forest' })
    expect(game.characteristics(forest).typeLine).toMatch(/\bArtifact\b/)
    expect(game.seats[0].handCards.map((card: any) => card.id)).toHaveLength(1)
  })
})

describe('a creature becoming another creature type', () => {
  it('loses all abilities and becomes a blue 1/1 Frog until end of turn (Turn to Frog)', () => {
    const game = table()
    const drake = game.put(2, 'Wind Drake', 'drake')
    game.cast('Turn to Frog', 'frog', { targetCardId: 'drake' })
    const frog = game.characteristics(drake)
    expect(frog).toMatchObject({ typeLine: 'Creature — Frog', colors: ['U'], power: 1, toughness: 1 })
    expect(frog.keywords).toEqual([])
    game.nextTurn()
    expect(game.characteristics(drake)).toMatchObject({ typeLine: 'Creature — Drake', power: 2, toughness: 2 })
    expect(game.characteristics(drake).keywords).toContain('Flying')
  })

  it('keeps its abilities and colors as a 3/3 Frog (Omnibian)', () => {
    const game = table()
    game.put(1, 'Omnibian', 'omnibian')
    const drake = game.put(2, 'Wind Drake', 'drake')
    game.activate('omnibian', 0, 'drake')
    const frog = game.characteristics(drake)
    expect(frog).toMatchObject({ typeLine: 'Creature — Frog', colors: ['U'], power: 3, toughness: 3 })
    expect(frog.keywords).toContain('Flying')
  })
})
