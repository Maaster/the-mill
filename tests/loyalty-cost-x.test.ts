import { beforeAll, describe, expect, it } from 'vitest'
import { loadCommanderCardMap } from './support/game-fixtures'
import { familyTable } from './support/family-table'

// LX1A: the "−X" loyalty cost (`loyaltyX`), tried on Chandra, Flamecaller (−X: X damage to each creature).
let cards: Map<string, any>
beforeAll(async () => { cards = await loadCommanderCardMap(['Chandra, Flamecaller', 'Grizzly Bears', 'Hill Giant', 'Island', 'Mountain']) })
const setup = (loyalty = 4) => {
  const game = familyTable(cards)
  const chandra = game.put(1, 'Chandra, Flamecaller', 'chandra')
  chandra.numberCounter = loyalty
  return { game, chandra }
}

describe('−X loyalty cost', () => {
  it('removes X loyalty counters and the effect sees X', () => {
    const { game, chandra } = setup(4)
    game.put(1, 'Grizzly Bears', 'bear')
    game.put(2, 'Hill Giant', 'giant')
    game.act('chandra', { index: 2, xValue: 2 })
    expect(chandra.numberCounter).toBe(2)
    expect(game.zone(1, 'graveyardCards')).toContain('bear')
    expect(game.zone(2, 'battlefieldCards')).toContain('giant') // 2 damage to a 3/3
  })
  it('X may be 0 and may be the whole loyalty (Chandra goes to the graveyard)', () => {
    const zero = setup(4)
    zero.game.put(1, 'Grizzly Bears', 'bear')
    zero.game.act('chandra', { index: 2, xValue: 0 })
    expect(zero.chandra.numberCounter).toBe(4)
    expect(zero.game.zone(1, 'battlefieldCards')).toContain('bear')
    const all = setup(3)
    all.game.put(2, 'Hill Giant', 'giant')
    all.game.act('chandra', { index: 2, xValue: 3 })
    expect(all.game.zone(2, 'graveyardCards')).toContain('giant')
    expect(all.game.zone(1, 'graveyardCards')).toContain('chandra')
  })
  it('refuses an X above the loyalty and a missing X, and changes nothing', () => {
    const { game, chandra } = setup(4)
    const above = game.activate('chandra', { index: 2, xValue: 5 })
    expect(above.ok).toBe(false)
    const missing = game.activate('chandra', { index: 2 })
    expect(missing.ok).toBe(false)
    expect(chandra.numberCounter).toBe(4)
    expect(game.state.stack).toHaveLength(0)
  })
  it('is still one loyalty ability each turn', () => {
    const { game, chandra } = setup(5)
    game.act('chandra', { index: 2, xValue: 1 })
    expect(chandra.numberCounter).toBe(4)
    const again = game.activate('chandra', { index: 2, xValue: 1 })
    expect(again.ok).toBe(false)
    expect(game.activate('chandra', { index: 1 }).ok).toBe(false)
    expect(chandra.numberCounter).toBe(4)
  })
})
