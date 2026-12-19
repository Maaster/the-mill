import { beforeAll, describe, expect, it } from 'vitest'
import { loadCatalogCards, normalizeCard } from '../scripts/load-catalog-cards.mjs'
import * as rules from '../server/card-rules.mjs'

const cardsByName = new Map<string, Record<string, any>>()

beforeAll(async () => {
  const cards = await loadCatalogCards({
    names: [
      'Khalni Garden',
      'Gingerbread Cabin',
      'Growing Rites of Itlimoc // Itlimoc, Cradle of the Sun',
      'Havengul Laboratory // Havengul Mystery',
    ],
  })
  for (const card of cards) {
    if (!cardsByName.has(card.name)) cardsByName.set(card.name, card)
  }
})

describe('catalog card loader: linked tokens and face definitions', () => {
  it('loads linked Plant and Food tokens and exercises both land-face definitions', () => {
    const garden = cardsByName.get('Khalni Garden')
    const cabin = cardsByName.get('Gingerbread Cabin')
    const growingRites = cardsByName.get('Growing Rites of Itlimoc // Itlimoc, Cradle of the Sun')
    const havengul = cardsByName.get('Havengul Laboratory // Havengul Mystery')

    expect(garden?.tokens).toEqual(expect.arrayContaining([
      expect.objectContaining({ name: 'Plant', type_line: expect.stringContaining('Creature') }),
    ]))
    expect(cabin?.tokens).toEqual(expect.arrayContaining([
      expect.objectContaining({ name: 'Food', type_line: expect.stringContaining('Artifact') }),
    ]))
    expect(rules.getCardLandRulesDefinition(garden)).not.toBeNull()
    expect(rules.getCardLandRulesDefinition(cabin)).not.toBeNull()
    expect(rules.getCardLandRulesDefinitions(growingRites)[1]).not.toBeNull()
    expect(rules.getCardLandRulesDefinitions(havengul).map(Boolean)).toEqual([true, true])
  })

  it('fails visibly when a linked local token row is unavailable', () => {
    expect(() => normalizeCard({
      id: 'printing-id',
      name: 'Token-producing card',
      all_parts: JSON.stringify([{ id: 'missing-token-id', name: 'Plant', component: 'token' }]),
    })).toThrow(/Missing local token "Plant" referenced by "Token-producing card"/)
  })
})
