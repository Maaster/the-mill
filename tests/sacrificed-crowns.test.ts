import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// ZC29: "Sacrifice Crown of Fury: Enchanted creature and other creatures that
// share a creature type with it get +1/+0 and gain first strike until end of
// turn": the sacrificed Aura's last known creature (608.2h) and the creatures
// sharing a creature type with it, on any side.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Crown of Fury', 'Crown of Vigor', 'Grizzly Bears', 'Hill Giant'])
})

function table(crown: string) {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  seats[0].battlefieldCards.push(copy('Grizzly Bears', 'enchanted'), copy('Hill Giant', 'giant'),
    { ...copy(crown, 'crown'), attachedToCardId: 'enchanted' })
  seats[1].battlefieldCards.push(copy('Grizzly Bears', 'their-bears', 2))
  const stats = (id: string) => {
    const card = seats.flatMap((seat) => seat.battlefieldCards).find((entry: any) => entry.id === id)
    const characteristics = deriveCardCharacteristics(card, state.continuousEffects ?? [], seats, state)
    return { power: characteristics.power, toughness: characteristics.toughness,
      firstStrike: characteristics.keywords.some((keyword: string) => keyword.toLowerCase() === 'first strike') }
  }
  const sacrifice = () => {
    const activated: any = activateLandAbility(seats, state, 1, 'crown', 0)
    expect(activated.ok, activated.error).toBe(true)
    const resolved: any = resolveTopOfStack(seats, state)
    expect(resolved.ok, resolved.error).toBe(true)
  }
  return { seats, state, stats, sacrifice }
}

describe('sacrificing a Crown', () => {
  it('gives the enchanted creature and every creature sharing a type with it +1/+0 and first strike (Crown of Fury)', () => {
    const game = table('Crown of Fury')
    game.sacrifice()
    expect(game.seats[0].graveyardCards.map((card: any) => card.id)).toEqual(['crown'])
    expect(game.stats('enchanted')).toEqual({ power: 3, toughness: 2, firstStrike: true })
    expect(game.stats('their-bears')).toEqual({ power: 3, toughness: 2, firstStrike: true })
    expect(game.stats('giant')).toEqual({ power: 3, toughness: 3, firstStrike: false })
  })

  it('gives them +1/+1 once each (Crown of Vigor)', () => {
    const game = table('Crown of Vigor')
    game.sacrifice()
    expect(game.stats('enchanted')).toMatchObject({ power: 3, toughness: 3 })
    expect(game.stats('their-bears')).toMatchObject({ power: 3, toughness: 3 })
    expect(game.stats('giant')).toMatchObject({ power: 3, toughness: 3 })
  })
})
