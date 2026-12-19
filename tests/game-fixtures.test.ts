import { describe, expect, it } from 'vitest'
import {
  createSeatFixture,
  loadCommanderCardMap,
  loadCommanderCardProfiles,
} from './support/game-fixtures.ts'

describe('shared game-test fixtures', () => {
  it('returns fresh card and seat data for mutable scenarios', async () => {
    const firstCards = await loadCommanderCardMap(['Opt'])
    const firstFaces = firstCards.get('Opt')?.card_faces
    if (!Array.isArray(firstFaces)) throw new Error('Expected the local card to have face data.')
    firstFaces.push({ name: 'mutated face' })
    const secondCards = await loadCommanderCardMap(['Opt'])

    expect(secondCards.get('Opt')?.card_faces).not.toContainEqual({ name: 'mutated face' })

    const firstSeat = createSeatFixture()
    if (!Array.isArray(firstSeat.battlefieldCards)) {
      throw new Error('Expected a fresh battlefield array.')
    }
    firstSeat.battlefieldCards.push({ id: 'temporary' })
    expect(createSeatFixture().battlefieldCards).toEqual([])
  })

  it('preserves all Commander-legal profiles and reports missing local cards', async () => {
    const profiles = await loadCommanderCardProfiles(['Hall of Tagsin'], ['Hall of Tagsin'])

    expect(profiles.length).toBeGreaterThan(1)
    expect(profiles.every((card) => card.name === 'Hall of Tagsin')).toBe(true)
    expect(profiles.every((card) => Array.isArray(card.tokens))).toBe(true)
    await expect(loadCommanderCardMap(['Missing local fixture card']))
      .rejects.toThrow('Missing Commander-legal local card data')
  })
})
