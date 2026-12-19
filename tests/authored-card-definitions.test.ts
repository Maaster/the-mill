import { emptyFrozenSurfaces, mergeCardSurfaces } from '../server/card-scripts/generated/merge.mjs'
import { describe, expect, it } from 'vitest'
import {
  AUTHORED_CARD_DEFINITIONS,
  getAuthoredCardDefinition,
} from '../server/card-scripts/authored/index.mjs'
import { getCardActivatedAbilityDefinition, getCardRuleDefinition } from '../server/card-rules.mjs'
import { isValidRuleInstruction } from '../server/rules-instructions.mjs'
import { validReplacementAbility } from '../server/engine/index.mjs'
import { toReplacementEffects } from '../server/engine/abilities.mjs'
import { loadCatalogCardMap } from './support/game-fixtures'

// RW1/RW2: an authored "you may [move or tap this]. If you do, ..." whose first step can do nothing (the card has left) must check
// that it happened: the step has a `bind`, or the rest is guarded some other way. Returns the card names that don't.
const SELF_STEPS = new Set(['exileGraveyardCard', 'sacrifice', 'moveGraveyardCard', 'exilePermanent', 'tap', 'move'])

function unguardedIfYouDo(definitions: any[]): string[] {
  const found = new Set<string>()
  const steps = (list: any[], name: string, inMay: boolean) => {
    list.forEach((step, index) => {
      if (!step || typeof step !== 'object') return
      const self = step.source === true || step.objects?.source === true
      if (inMay && self && SELF_STEPS.has(step.op) && index < list.length - 1 && step.bind === undefined) found.add(name)
      for (const [key, value] of Object.entries(step)) {
        if (Array.isArray(value)) steps(value, name, inMay || step.do === 'may' && key === 'then')
      }
    })
  }
  const programs = (value: any, name: string) => {
    if (!value || typeof value !== 'object') return
    if (Array.isArray(value.program)) steps(value.program, name, false)
    for (const entry of Object.values(value)) programs(entry, name)
  }
  for (const definition of definitions) {
    if (/\bif you do\b/i.test(definition.oracleText ?? '')) programs(definition, definition.name)
  }
  return [...found].sort()
}

const names = AUTHORED_CARD_DEFINITIONS.map((definition) => definition.name)

describe('authored card definitions', () => {
  it('has one definition per name, with valid instructions', () => {
    expect(new Set(names).size).toBe(names.length)
    for (const definition of AUTHORED_CARD_DEFINITIONS) {
      for (const ability of definition.replacementAbilities ?? []) {
        expect(validReplacementAbility(ability), `${definition.name}: ${JSON.stringify(ability)}`).toBe(true)
      }
      for (const ability of [...(definition.activatedAbilities ?? []), ...(definition.triggeredAbilities ?? [])]) {
        for (const instruction of ability.instructions) {
          expect(isValidRuleInstruction(instruction), `${definition.name}: ${JSON.stringify(instruction)}`).toBe(true)
        }
      }
    }
  })

  it('reads an upkeep from the event that fits it, and filters players by known words (22,000 review)', () => {
    for (const definition of AUTHORED_CARD_DEFINITIONS as any[]) {
      for (const ability of definition.triggeredAbilities ?? []) {
        // `upkeep-begins` is sent once per permanent of the active player that has an upkeep ability:
        // "your upkeep" is the source's own event; any other upkeep is `turn-upkeep-begins`.
        if (ability.eventType === 'upkeep-begins') {
          expect(ability.filterCardId !== undefined || ability.filterEventController === 'controller', definition.name).toBe(true)
        }
        if (ability.filterEventController !== undefined) {
          expect(['controller', 'opponent', 'notController'], definition.name).toContain(ability.filterEventController)
        }
      }
    }
  })

  it('checks that the first part of "you may ... If you do, ..." happened (23,000 review)', () => {
    expect(unguardedIfYouDo(AUTHORED_CARD_DEFINITIONS as any[])).toEqual([])
  })

  it('matches the catalog Oracle text of each card and supplies its abilities', async () => {
    const cards = await loadCatalogCardMap(names)
    for (const definition of AUTHORED_CARD_DEFINITIONS) {
      const card = cards.get(definition.name)!
      expect(getAuthoredCardDefinition(card), definition.name).not.toBeNull()
      if (definition.activatedAbilities) {
        expect(getCardActivatedAbilityDefinition(card)?.activatedAbilities, definition.name)
          .toEqual(definition.activatedAbilities)
      }
      if (definition.triggeredAbilities) {
        expect(getCardRuleDefinition(card)?.triggeredAbilities, definition.name).toEqual(definition.triggeredAbilities)
      }
      if (definition.replacementAbilities) {
        expect(getCardRuleDefinition(card)?.replacementEffects, definition.name).toEqual(
          toReplacementEffects(definition.replacementAbilities))
      }
    }
  }, 30_000)

  it('does not apply to a card with the same name but different Oracle text', () => {
    const [definition] = AUTHORED_CARD_DEFINITIONS
    expect(getAuthoredCardDefinition({ name: definition.name, oracle_text: 'Different text.' })).toBeNull()
  })

  it('reach the stored definition through the merge, over what is frozen', () => {
    const definition = AUTHORED_CARD_DEFINITIONS.find((entry: any) => entry.activatedAbilities)!
    const card = { name: definition.name, oracle_text: definition.oracleText, type_line: 'Artifact', card_faces: [] }
    const stale = { ...emptyFrozenSurfaces(card), activated: { activatedAbilities: [{ kind: 'stale' }] } }
    const merged = mergeCardSurfaces(card, stale)!
    expect(merged.activated.activatedAbilities).toHaveLength(definition.activatedAbilities.length)
    expect(merged.activated.activatedAbilities.some((ability: any) => ability.kind === 'stale')).toBe(false)
    expect(merged.rule.activatedAbilities).toHaveLength(definition.activatedAbilities.length)
  })
})
