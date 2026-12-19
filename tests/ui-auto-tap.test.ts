import { describe, expect, it } from 'vitest'
import {
  isSimpleDownsideFreeManaOption,
  planAutoTap,
  type AutoTapSource,
} from '../shared/auto-tap.ts'
import type { ManaColor } from '../src/models.ts'

function makeSource(
  cardId: string,
  name: string,
  bundles: ManaColor[][],
  opts: { isBasicLand?: boolean; isLand?: boolean } = {},
): AutoTapSource {
  const options = bundles.map((colors, idx) => ({
    manaOptionIndex: idx,
    colors,
    label: colors.map((c) => c[0].toUpperCase()).join(''),
  }))
  const signature = options
    .map((o) => [...o.colors].sort().join('+'))
    .sort()
    .join('|')
  return {
    cardId,
    name,
    imageUrl: '',
    isBasicLand: opts.isBasicLand ?? false,
    isLand: opts.isLand ?? true,
    options,
    signature,
  }
}

describe('auto-tap planner', () => {
  it('auto-taps unambiguously when only identical basic lands are available', () => {
    const sources = [
      makeSource('f1', 'Forest', [['green']], { isBasicLand: true }),
      makeSource('f2', 'Forest', [['green']], { isBasicLand: true }),
      makeSource('f3', 'Forest', [['green']], { isBasicLand: true }),
    ]
    const plan = planAutoTap({}, sources, { green: 1 })
    expect(plan.status).toBe('unambiguous')
    if (plan.status === 'unambiguous') {
      expect(plan.selections).toHaveLength(1)
      expect(plan.selections[0].colors).toEqual(['green'])
    }
  })

  it('auto-taps unambiguously when exact colored + generic lands are forced', () => {
    const sources = [
      makeSource('s1', 'Swamp', [['black']], { isBasicLand: true }),
      makeSource('ot1', 'Overgrown Tomb', [['black'], ['green']]),
    ]
    const plan = planAutoTap({}, sources, { black: 1, green: 1 })
    expect(plan.status).toBe('unambiguous')
    if (plan.status === 'unambiguous') {
      const byId = new Map(plan.selections.map((s) => [s.cardId, s.colors]))
      expect(byId.get('s1')).toEqual(['black'])
      expect(byId.get('ot1')).toEqual(['green'])
    }
  })

  it('accounts for mana already floating in the pool', () => {
    const sources = [
      makeSource('m1', 'Mountain', [['red']], { isBasicLand: true }),
      makeSource('m2', 'Mountain', [['red']], { isBasicLand: true }),
    ]
    const plan = planAutoTap({ green: 1 }, sources, { green: 1, generic: 1 })
    expect(plan.status).toBe('unambiguous')
    if (plan.status === 'unambiguous') {
      expect(plan.selections).toHaveLength(1)
      expect(plan.selections[0].colors).toEqual(['red'])
    }
  })

  it('flags ambiguity when distinct land combinations can pay the cost and prefers basics in suggestion', () => {
    const sources = [
      makeSource('f1', 'Forest', [['green']], { isBasicLand: true }),
      makeSource('i1', 'Island', [['blue']], { isBasicLand: true }),
      makeSource('s1', 'Swamp', [['black']], { isBasicLand: true }),
    ]
    const plan = planAutoTap({}, sources, { green: 1, generic: 1 })
    expect(plan.status).toBe('ambiguous')
    if (plan.status === 'ambiguous') {
      expect(plan.suggested).toHaveLength(2)
      expect(plan.suggested.some((s) => s.cardId === 'f1')).toBe(true)
    }

    // Forest vs Overgrown Tomb for {G} is ambiguous, suggesting basic Forest first.
    const dualSources = [
      makeSource('ot1', 'Overgrown Tomb', [['black'], ['green']]),
      makeSource('f1', 'Forest', [['green']], { isBasicLand: true }),
    ]
    const dualPlan = planAutoTap({}, dualSources, { green: 1 })
    expect(dualPlan.status).toBe('ambiguous')
    if (dualPlan.status === 'ambiguous') {
      expect(dualPlan.suggested).toHaveLength(1)
      expect(dualPlan.suggested[0].cardId).toBe('f1')
    }
  })

  it('returns insufficient when total available mana cannot pay the cost', () => {
    const sources = [makeSource('f1', 'Forest', [['green']], { isBasicLand: true })]
    expect(planAutoTap({}, sources, { green: 1, generic: 2 })).toEqual({ status: 'insufficient' })
  })

  it('excludes downside/costly mana abilities from automatic tapping', () => {
    expect(isSimpleDownsideFreeManaOption({ colors: ['green'] })).toBe(true)
    expect(isSimpleDownsideFreeManaOption({ colors: ['colorless', 'colorless'] })).toBe(true)
    expect(isSimpleDownsideFreeManaOption({ colors: ['black'], lifeCost: 1 })).toBe(false)
    expect(isSimpleDownsideFreeManaOption({ colors: ['red'], damage: 1 })).toBe(false)
    expect(isSimpleDownsideFreeManaOption({ colors: ['green'], sacrificeCreatureForMana: true })).toBe(false)
    expect(isSimpleDownsideFreeManaOption({ colors: ['blue'], manaCost: { generic: 1 } })).toBe(false)
  })
})
