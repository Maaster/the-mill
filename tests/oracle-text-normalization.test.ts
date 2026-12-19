import { describe, expect, it } from 'vitest'
import {
  getOracleProfileHash,
  normalizeOracleText,
} from '../server/card-rules/oracle-text-normalization.mjs'
import { getStoredCardSurfaces, shardOf } from '../server/card-scripts/generated/index.mjs'
import { getCounterAmount, getCounterProperty } from '../server/rules-state/rules-counters.mjs'

describe('Oracle text normalization', () => {
  it('normalizes whitespace, Unicode composition, and quote typography without changing wording', () => {
    expect(normalizeOracleText('  “Cafe\u0301’s”\r\n ability.  ')).toBe('"Café\'s" ability.')
    expect(normalizeOracleText('This card is different.')).not.toBe(normalizeOracleText('This card is the same.'))
  })

  it('caches getOracleProfileHash without serving stale hashes on mutation', () => {
    const single: any = { oracle_text: 'Draw a card.' }
    const h1 = getOracleProfileHash(single)
    expect(getOracleProfileHash({ oracle_text: 'Draw  a  card.' })).toBe(h1)
    single.oracle_text = 'Draw two cards.'
    expect(getOracleProfileHash(single)).not.toBe(h1)

    const multi: any = {
      oracle_text: '',
      card_faces: [
        { name: 'Front', oracle_text: 'Flying' },
        { name: 'Back', oracle_text: 'Trample' },
      ],
    }
    const m1 = getOracleProfileHash(multi)
    expect(getOracleProfileHash(multi)).toBe(m1)
    multi.card_faces[1].oracle_text = 'Haste'
    expect(getOracleProfileHash(multi)).not.toBe(m1)
  })

  it('maps ASCII, accented, and symbol names to the expected shard and invalidates stored surface cache on mutation', () => {
    expect(shardOf('Sol Ring')).toBe('s')
    expect(shardOf('sol ring')).toBe('s')
    expect(shardOf('+2 Mace')).toBe('other')
    expect(shardOf('Éowyn, Shieldmaiden')).toBe('e')
    expect(shardOf('Æther Vial')).toBe('other')
    expect(shardOf('')).toBe('other')

    const card: any = { name: 'Ancestral Recall', oracle_text: 'Target player draws three cards.' }
    expect(getStoredCardSurfaces(card)?.spell?.speed).toBe('instant')
    card.name = 'Lightning Bolt'
    card.oracle_text = 'Lightning Bolt deals 3 damage to any target.'
    expect(getStoredCardSurfaces(card)?.spell?.speed).toBe('instant')
    card.oracle_text = 'Completely unknown custom oracle text for cache invalidation test.'
    expect(getStoredCardSurfaces(card)).toBeNull()
  })

  it('memoizes getCounterProperty and resolves nested/direct counter amounts consistently', () => {
    expect(getCounterProperty('+1/+1')).toBe('plusOneCounters')
    expect(getCounterProperty('  Flying  ')).toBe('flyingCounters')
    expect(getCounterProperty('first strike')).toBe('firstStrikeCounters')
    expect(getCounterProperty('123invalid')).toBeNull()
    expect(getCounterAmount({ counters: { Loyalty: 4 } }, 'loyalty')).toBe(4)
    expect(getCounterAmount({ type_line: 'Legendary Planeswalker — Jace', numberCounter: 3 }, 'loyalty')).toBe(3)
    expect(getCounterAmount({ counters: { loyalty: 3 } }, 'matrix')).toBe(0)
  })
})
