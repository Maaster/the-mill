import { describe, expect, it } from 'vitest'
import {
  collectAutoTapSources,
  getLandManaAbilityChoices,
  planAutoTap,
  type AutoTapCardLike,
} from '../shared/auto-tap.ts'

const island: AutoTapCardLike = {
  id: 'isl-1',
  name: 'Island',
  type_line: 'Basic Land — Island',
  landManaOptions: ['blue'],
  basicLandManaColor: 'blue',
  rotation: 0,
}

const swamp: AutoTapCardLike = {
  id: 'swp-1',
  name: 'Swamp',
  type_line: 'Basic Land — Swamp',
  landManaOptions: ['black'],
  basicLandManaColor: 'black',
  rotation: 0,
}

const forest: AutoTapCardLike = {
  id: 'for-1',
  name: 'Forest',
  type_line: 'Basic Land — Forest',
  landManaOptions: ['green'],
  basicLandManaColor: 'green',
  rotation: 0,
}

const azoriusSignet: AutoTapCardLike = {
  id: 'sig-1',
  name: 'Azorius Signet',
  type_line: 'Artifact',
  rotation: 0,
  landActivatedAbilities: [
    {
      manaAbility: true,
      tapCost: true,
      manaCost: { generic: 1 },
      instructions: [
        { mana: { color: 'white', amount: 1 } },
        { mana: { color: 'blue', amount: 1 } },
      ],
    },
  ],
}

const solRing: AutoTapCardLike = {
  id: 'sol-1',
  name: 'Sol Ring',
  type_line: 'Artifact',
  rotation: 0,
  landActivatedAbilities: [
    {
      manaAbility: true,
      tapCost: true,
      manaCost: { generic: 0 },
      instructions: [{ mana: { color: 'colorless', amount: 2 } }],
    },
  ],
}

const treasure: AutoTapCardLike = {
  id: 'trs-1',
  name: 'Treasure',
  type_line: 'Token Artifact — Treasure',
  rotation: 0,
  landActivatedAbilities: [
    {
      manaAbility: true,
      tapCost: true,
      sacrificeSource: true,
      manaCost: { generic: 0 },
      manaChoice: 'color',
    },
  ],
}

const llanowarElves: AutoTapCardLike = {
  id: 'elf-1',
  name: 'Llanowar Elves',
  type_line: 'Creature — Elf Druid',
  enteredTurnNumber: 1,
  rotation: 0,
  landActivatedAbilities: [
    {
      manaAbility: true,
      tapCost: true,
      manaCost: { generic: 0 },
      instructions: [{ mana: { color: 'green', amount: 1 } }],
    },
  ],
}

describe('auto-tap non-land mana sources (Signets, Treasures, rocks, dorks)', () => {
  it('taps a land before activating Azorius Signet to pay {W}{U} + generic', () => {
    const sources = collectAutoTapSources(
      { battlefieldCards: [azoriusSignet, swamp, island] },
      getLandManaAbilityChoices,
      () => true,
      { includeActivatedManaAbilities: true, turnNumber: 5 },
    )
    const plan = planAutoTap({}, sources, { white: 1, blue: 1, generic: 1 })
    expect(plan.status).toBe('unambiguous')
    if (plan.status !== 'unambiguous') return
    // Signet must come AFTER non-filter sources so its {1} activation cost is in the pool first.
    const signetIndex = plan.selections.findIndex((s) => s.cardId === 'sig-1')
    expect(signetIndex).toBeGreaterThan(0)
    expect(plan.selections[signetIndex].kind).toBe('ability')
    expect(plan.selections.map((s) => s.cardId)).toContain('sig-1')
  })

  it('does not treat Azorius Signet alone as able to pay {W}{U}', () => {
    const sources = collectAutoTapSources(
      { battlefieldCards: [azoriusSignet] },
      getLandManaAbilityChoices,
      () => true,
      { includeActivatedManaAbilities: true, turnNumber: 5 },
    )
    const plan = planAutoTap({}, sources, { white: 1, blue: 1 })
    expect(plan.status).toBe('insufficient')
  })

  it('uses Treasure tokens when needed and prefers basic lands when available', () => {
    const onlyTreasure = collectAutoTapSources(
      { battlefieldCards: [treasure] },
      getLandManaAbilityChoices,
      () => true,
      { includeActivatedManaAbilities: true, turnNumber: 5 },
    )
    const tPlan = planAutoTap({}, onlyTreasure, { white: 1 })
    expect(tPlan.status).toBe('unambiguous')
    if (tPlan.status === 'unambiguous') {
      expect(tPlan.selections[0].cardId).toBe('trs-1')
      expect(tPlan.selections[0].chosenManaColor).toBe('white')
      expect(tPlan.selections[0].sacrificesSource).toBe(true)
    }

    const withForest = collectAutoTapSources(
      { battlefieldCards: [treasure, forest] },
      getLandManaAbilityChoices,
      () => true,
      { includeActivatedManaAbilities: true, turnNumber: 5 },
    )
    const fPlan = planAutoTap({}, withForest, { green: 1 })
    expect(fPlan.status === 'unambiguous' || fPlan.status === 'ambiguous').toBe(true)
    const chosen = fPlan.status === 'unambiguous' ? fPlan.selections : fPlan.status === 'ambiguous' ? fPlan.suggested : []
    expect(chosen[0].cardId).toBe('for-1')
  })

  it('uses mana dorks when not summoning sick and skips them when summoning sick', () => {
    const ready = collectAutoTapSources(
      { battlefieldCards: [llanowarElves] },
      getLandManaAbilityChoices,
      () => true,
      { includeActivatedManaAbilities: true, turnNumber: 2 },
    )
    expect(planAutoTap({}, ready, { green: 1 }).status).toBe('unambiguous')

    const sick = collectAutoTapSources(
      { battlefieldCards: [llanowarElves] },
      getLandManaAbilityChoices,
      () => true,
      { includeActivatedManaAbilities: true, turnNumber: 1 },
    )
    expect(planAutoTap({}, sick, { green: 1 }).status).toBe('insufficient')
  })

  it('uses Sol Ring for generic mana', () => {
    const sources = collectAutoTapSources(
      { battlefieldCards: [solRing] },
      getLandManaAbilityChoices,
      () => true,
      { includeActivatedManaAbilities: true, turnNumber: 5 },
    )
    const plan = planAutoTap({}, sources, { generic: 2 })
    expect(plan.status).toBe('unambiguous')
    if (plan.status === 'unambiguous') {
      expect(plan.selections[0]).toMatchObject({ cardId: 'sol-1', kind: 'ability', colors: ['colorless', 'colorless'] })
    }
  })
})
