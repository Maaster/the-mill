import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { getLandManaOptionsForGame } from '../server/rules-mana.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// PM4: "Nonbasic lands are Mountains" (Blood Moon), "Enchanted land is an
// Island" (Spreading Seas), "All Mountains are Plains" (Conversion): the land
// has only that basic land type, loses its rules-text abilities and has the
// new type's mana ability (305.7).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Blood Moon', 'Spreading Seas', 'Conversion', 'Karplusan Forest', 'Mountain', 'Forest'])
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
  const mana = (permanent: any) => {
    refreshBattlefieldRuleEffects(seats, state)
    return getLandManaOptionsForGame(permanent, seats, state)
  }
  return { put, derive, mana }
}

describe('land-type-setting statics (PM4)', () => {
  it('makes nonbasic lands Mountains and leaves basic lands alone (Blood Moon)', () => {
    const game = table()
    game.put('Blood Moon', 'moon')
    const karplusan = game.put('Karplusan Forest', 'karplusan', 2)
    const forest = game.put('Forest', 'forest', 2)
    expect(game.derive(karplusan).typeLine).toBe('Land — Mountain')
    expect(game.mana(karplusan)).toEqual(['red'])
    expect(game.derive(forest).typeLine).toBe('Basic Land — Forest')
    expect(game.mana(forest)).toEqual(['green'])
  })

  it('makes the enchanted land an Island (Spreading Seas)', () => {
    const game = table()
    const mountain = game.put('Mountain', 'mountain', 2)
    game.put('Spreading Seas', 'seas', 1, { attachedToCardId: 'mountain' })
    expect(game.derive(mountain).typeLine).toBe('Basic Land — Island')
    expect(game.mana(mountain)).toEqual(['blue'])
  })

  it('makes each Mountain a Plains (Conversion)', () => {
    const game = table()
    game.put('Conversion', 'conversion')
    const mountain = game.put('Mountain', 'mountain', 2)
    const forest = game.put('Forest', 'forest', 2)
    expect(game.derive(mountain).typeLine).toBe('Basic Land — Plains')
    expect(game.mana(mountain)).toEqual(['white'])
    expect(game.derive(forest).typeLine).toBe('Basic Land — Forest')
  })
})
