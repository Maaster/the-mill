import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { resolveLandcycling } from '../server/table/library-actions.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// ET5: "destroy all Equipment attached to that creature", "each other creature
// you control gets +1/+1", and searches for "a basic land card or Gate card"
// and "a basic Forest card" (Land.Forest+Basic).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Turn to Slag', 'Phalanx Tactics', 'Open the Gates', 'Field Trip', 'Bonesplitter',
    'Short Sword', 'Hill Giant', 'Grizzly Bears', 'Llanowar Elves', 'Forest', 'Snow-Covered Forest', 'Gruul Guildgate',
    'Command Tower', 'Plains'])
})

function table() {
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 3, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const card = (name: string, id: string, ownerSeatId = 1, extra: Record<string, unknown> = {}) => ({
    ...structuredClone(cards.get(name)), id, ownerSeatId, rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0, ...extra })
  const put = (seatId: number, name: string, id: string, extra: Record<string, unknown> = {}) => {
    const permanent = card(name, id, seatId, extra)
    seats[seatId - 1].battlefieldCards.push(permanent)
    return permanent
  }
  const cast = (name: string, targets: Record<string, unknown> = {}) => {
    const spell = card(name, `spell-${name}`)
    seats[0].handCards.push(spell)
    const result: any = castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), targets, getBattlefieldTriggeredAbilities)
    expect(result.ok, result.error).toBe(true)
    const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
    expect(resolved.ok, resolved.error).toBe(true)
  }
  const ids = (list: any[]) => list.map((entry: any) => entry.id).sort()
  const stats = (permanent: any) => {
    const derived: any = deriveCardCharacteristics(permanent, state.continuousEffects, seats, state)
    return [derived.power, derived.toughness]
  }
  return { seats, state, card, put, cast, ids, stats }
}

describe('Equipment attached to the target', () => {
  it('destroys the Equipment attached to the target, not the other creature\'s (Turn to Slag)', () => {
    const game = table()
    game.put(2, 'Hill Giant', 'giant')
    game.put(2, 'Grizzly Bears', 'bears')
    game.put(2, 'Bonesplitter', 'splitter', { attachedToCardId: 'giant' })
    game.put(2, 'Short Sword', 'sword', { attachedToCardId: 'bears' })
    game.cast('Turn to Slag', { targetCardId: 'giant' })
    expect(game.ids(game.seats[1].graveyardCards)).toContain('splitter')
    expect(game.ids(game.seats[1].battlefieldCards)).toContain('sword')
    expect(game.seats[1].battlefieldCards.find((entry: any) => entry.id === 'giant')?.damageMarked ?? 5).toBe(5)
  })
})

describe('the other creatures you control', () => {
  it('gives the target +2/+1 and each other creature you control +1/+1, not an opponent\'s (Phalanx Tactics)', () => {
    const game = table()
    const giant = game.put(1, 'Hill Giant', 'giant')
    const bears = game.put(1, 'Grizzly Bears', 'bears')
    const elves = game.put(1, 'Llanowar Elves', 'elves')
    const theirs = game.put(2, 'Grizzly Bears', 'their-bears')
    game.cast('Phalanx Tactics', { targetCardId: 'giant' })
    expect(game.stats(giant)).toEqual([5, 4])
    expect(game.stats(bears)).toEqual([3, 3])
    expect(game.stats(elves)).toEqual([2, 2])
    expect(game.stats(theirs)).toEqual([2, 2])
  })
})

describe('basic land or Gate searches', () => {
  it('offers basic lands and Gates, not other lands or cards (Open the Gates)', () => {
    const game = table()
    game.seats[0].mainDeck.push(game.card('Forest', 'forest'), game.card('Gruul Guildgate', 'gate'),
      game.card('Command Tower', 'tower'), game.card('Grizzly Bears', 'bears'))
    game.cast('Open the Gates')
    const pending = game.seats[0].pendingLandcycling
    expect([...pending.candidateCardIds].sort()).toEqual(['forest', 'gate'])
    expect(resolveLandcycling(game.seats[0], 'gate', Math.random, false, game.state, game.seats).ok).toBe(true)
    expect(game.ids(game.seats[0].handCards)).toEqual(['gate'])
  })

  it('finds a basic Forest, not a basic Plains, onto the battlefield tapped (Field Trip)', () => {
    const game = table()
    game.seats[0].mainDeck.push(game.card('Forest', 'forest'), game.card('Snow-Covered Forest', 'snow-forest'),
      game.card('Plains', 'plains'))
    game.cast('Field Trip')
    const pending = game.seats[0].pendingLandcycling
    expect([...pending.candidateCardIds].sort()).toEqual(['forest', 'snow-forest'])
    expect(resolveLandcycling(game.seats[0], 'forest', Math.random, false, game.state, game.seats).ok).toBe(true)
    const forest = game.seats[0].battlefieldCards.find((entry: any) => entry.id === 'forest')
    expect(forest?.rotation).toBe(90)
  })
})
