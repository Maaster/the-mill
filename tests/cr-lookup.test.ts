import { describe, expect, it } from 'vitest'
import { loadCompRules, lookupGlossary, lookupRule, searchRules } from '../scripts/cr-lookup.mjs'

describe('Local MTG Comprehensive Rules lookup (#83)', () => {
  it('loads the local Comprehensive Rules with thousands of indexed rules and glossary entries', () => {
    const cr = loadCompRules()
    expect(cr.effectiveLine).toMatch(/effective as of/i)
    expect(cr.rules.length).toBeGreaterThan(3000)
    expect(cr.glossary.length).toBeGreaterThan(300)
  })

  it('looks up exact subrules and parent rule families', () => {
    const exact = lookupRule('603.3c')
    expect(exact).toHaveLength(1)
    expect(exact[0].id).toBe('603.3c')
    expect(exact[0].text).toMatch(/modal/i)

    const family = lookupRule('103.6')
    expect(family.length).toBeGreaterThan(2)
    expect(family[0].id).toBe('103.6')
    expect(family.some((r) => r.id === '103.6a')).toBe(true)
  })

  it('searches rules by phrase and looks up glossary definitions', () => {
    const hits = searchRules('outside the game', { limit: 25 })
    expect(hits.length).toBeGreaterThan(0)
    expect(hits.some((r) => r.id.startsWith('400.11'))).toBe(true)

    const gloss = lookupGlossary('Replacement Effect')
    expect(gloss.length).toBeGreaterThan(0)
    expect(gloss[0].term.toLowerCase()).toBe('replacement effect')
  })
})
