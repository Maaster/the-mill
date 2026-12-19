import { describe, expect, it } from 'vitest'
import '../server/rules-engine.mjs'
import { loadCatalogCards, loadOtherCardNames } from '../scripts/load-catalog-cards.mjs'
import { definitionCards, openCatalogCopy, specTokenDefinitionInput, tokenSpecs }
  from '../server/card-scripts/generated/surfaces.mjs'
import { loadBaseLayer, mergeCardSurfaces } from '../server/card-scripts/generated/merge.mjs'
import { allStoredCardSurfaces, allStoredTokenSurfaces, getStoredCardDefinition, getStoredCardSurfaces }
  from '../server/card-scripts/generated/index.mjs'
import { surfacesFromDefinition, toUnifiedDefinition } from '../server/engine/card-definition.mjs'
import { getOracleProfileHash } from '../server/card-rules/oracle-text-normalization.mjs'

// JSON with sorted keys: the same value whatever order its fields were built in.
const canonical = (value: unknown) => JSON.stringify(value, (_key, entry) =>
  entry && typeof entry === 'object' && !Array.isArray(entry)
    ? Object.fromEntries(Object.entries(entry).sort(([a], [b]) => (a < b ? -1 : 1))) : entry)

// The path of the first value JSON can't store unchanged, or null.
function nonJsonPath(value: unknown, path = '$'): string | null {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return null
  if (typeof value === 'number') return Number.isFinite(value) ? null : path
  if (Array.isArray(value)) {
    for (const [index, entry] of value.entries()) {
      const found = entry === undefined ? `${path}[${index}]` : nonJsonPath(entry, `${path}[${index}]`)
      if (found) return found
    }
    return null
  }
  if (typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype) {
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      if (entry === undefined) continue
      const found = nonJsonPath(entry, `${path}.${key}`)
      if (found) return found
    }
    return null
  }
  return path
}

// Every card's stored definition is its base + oracle-compiler + authored
// merge for every tracked catalog card. When a layer changes, regenerate with
// `npm run cards:generate`.
describe('stored card definitions', () => {
  it('cover a banned card a deck can hold', () => {
    expect(getStoredCardSurfaces({ name: 'Ancestral Recall', oracle_text: 'Target player draws three cards.' })?.spell)
      .toMatchObject({ speed: 'instant' })
  })

  it('equal the base + oracle-compiler + authored merge for every catalog card', async () => {
    // A temporary copy: opening the catalog migrates it and writes it back.
    const catalog = await openCatalogCopy('data/cards.sqlite')
    let cards
    try {
      const rows = await loadCatalogCards()
      cards = definitionCards(catalog, rows, await loadOtherCardNames())
    } finally {
      catalog.close?.()
    }
    const base = loadBaseLayer()
    const keys = new Set<string>()
    const mismatched: string[] = []
    for (const card of cards) {
      const key = `${card.name}\0${getOracleProfileHash(card)}`
      if (keys.has(key)) continue
      keys.add(key)
      const merged = mergeCardSurfaces(card, base.entries.get(key))
      const stored = getStoredCardDefinition(card)
      const unified = toUnifiedDefinition(merged)
      // The stored form is JSON: a merged definition holds only JSON values.
      const unsafe = nonJsonPath(merged)
      if (unsafe) {
        mismatched.push(`${card.name} (not JSON at ${unsafe})`)
      } else {
        const unifiedJson = JSON.stringify(unified)
        if (unifiedJson !== JSON.stringify(stored)) {
          mismatched.push(card.name)
        } else {
          const roundTrip = toUnifiedDefinition(surfacesFromDefinition(unified))
          if (JSON.stringify(roundTrip) !== unifiedJson && canonical(roundTrip) !== canonical(unified)) {
            mismatched.push(`${card.name} (does not convert back)`)
          }
        }
      }
    }
    expect(mismatched.slice(0, 20), `${mismatched.length} cards differ; run npm run cards:generate`).toEqual([])
    // No stored entry for a name or profile the catalog no longer has.
    const stale = [...allStoredCardSurfaces().keys()].filter((key) => !keys.has(key))
    expect(stale.slice(0, 20), `${stale.length} stale entries; run npm run cards:generate`).toEqual([])

    // The stored tokens are the frozen and the authored ones. A token a stored
    // definition builds with text of its own needs a stored definition, unless
    // the text says nothing beyond its keywords, types or creation fields.
    const storedTokens = allStoredTokenSurfaces()
    expect(canonical([...storedTokens].map(([key, surfaces]: any) => [key, toUnifiedDefinition(surfaces)])))
      .toBe(canonical([...base.tokens].map(([key, surfaces]: any) => [key, toUnifiedDefinition(surfaces)])))
    const uncovered = tokenSpecs([...allStoredCardSurfaces().values()]).map(specTokenDefinitionInput)
      .filter((token: any) => token.oracle_text && !storedTokens.has(`${token.name}\0${getOracleProfileHash(token)}`))
      .map((token: any) => token.name)
    expect([...new Set(uncovered)].sort()).toEqual(['Dragon Spirit', 'Faerie Spy', 'Necron Warrior', 'Phyrexian Mite', 'Pilot'])
  }, 180_000)

  it('list no ability twice on one card (two producers matching the same text, #335)', () => {
    // Abilities that differ only in a last-known-information lookup, in false flags
    // or in zero mana (`tapCost: false`, `black: 0`) count as the same (#336).
    const same = (entry: unknown) => JSON.stringify(entry, (key, value) => {
      if (value === false || (key !== '' && value === 0 && /^(white|blue|black|red|green|colorless|generic)$/.test(key))) return undefined
      return value
    }).replaceAll('"battlefieldOrSnapshot"', '"battlefield"').replaceAll('"manaCost":{},', '')
    const duplicated: string[] = []
    for (const [key, surfaces] of allStoredCardSurfaces()) {
      const lists: Record<string, unknown> = {
        triggered: surfaces.rule?.triggeredAbilities,
        continuous: surfaces.rule?.continuousEffects,
        activated: surfaces.activated?.activatedAbilities,
      }
      for (const [kind, list] of Object.entries(lists)) {
        if (!Array.isArray(list)) continue
        const texts = list.map(same)
        if (new Set(texts).size !== texts.length) duplicated.push(`${key.split('\0')[0]} (${kind})`)
      }
    }
    expect(duplicated).toEqual([])
  })
})
