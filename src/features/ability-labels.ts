// Label and equip-cost inspection helpers for activated and keyword abilities.
// Extracted from ability-activation-controller.ts.

import type {
  BattlefieldCard,
  EquipKeywordCostOption,
  KeywordAbilityCostOption,
  KeywordManaCosts,
} from '../models.ts'
import { manaCostText } from '../../shared/mana-cost.ts'

export type LandActivatedAbility = NonNullable<BattlefieldCard['landActivatedAbilities']>[number]

export function isStructuredEquipCost(option: KeywordAbilityCostOption): option is EquipKeywordCostOption {
  return 'manaCost' in option
    || 'energyCost' in option
    || 'targetKind' in option
    || 'targetRestriction' in option
    || 'targetSubtype' in option
    || 'targetToughnessAtLeast' in option
    || 'sorcerySpeed' in option
    || 'abilityLabel' in option
    || 'discardCardAsCost' in option
    || 'sacrificeCreatureAsCost' in option
    || 'sacrificeNonlandPermanentAsCost' in option
    || 'removeCounterCost' in option
    || 'lifeCost' in option
    || 'oncePerTurn' in option
    || 'genericCostReductionPerTargetColor' in option
    || 'genericCostReductionForColorlessTarget' in option
}

export function getKeywordAbilityManaCost(option: KeywordAbilityCostOption): KeywordManaCosts | undefined {
  return isStructuredEquipCost(option) ? option.manaCost : option
}

export function isDiscardKeywordCost(option: KeywordAbilityCostOption): boolean {
  return isStructuredEquipCost(option) && option.discardCardAsCost === true
}

export function isSacrificeCreatureEquipCost(option: KeywordAbilityCostOption): boolean {
  return isStructuredEquipCost(option) && option.sacrificeCreatureAsCost === true
}

export function isSacrificeNonlandPermanentEquipCost(option: KeywordAbilityCostOption): boolean {
  return isStructuredEquipCost(option) && option.sacrificeNonlandPermanentAsCost === true
}

export function getKeywordCostTargetRestriction(
  option: KeywordAbilityCostOption | undefined,
): 'legendaryCreature' | 'commander' | undefined {
  return option && isStructuredEquipCost(option) ? option.targetRestriction : undefined
}

export function getKeywordCostTargetKind(
  option: KeywordAbilityCostOption | undefined,
): 'creature' | 'planeswalker' | undefined {
  return option && isStructuredEquipCost(option) ? option.targetKind : undefined
}

export function getKeywordCostTargetSubtype(option: KeywordAbilityCostOption | undefined): string | undefined {
  return option && isStructuredEquipCost(option) ? option.targetSubtype : undefined
}

export function getKeywordCostTargetToughness(option: KeywordAbilityCostOption | undefined): number | undefined {
  return option && isStructuredEquipCost(option) ? option.targetToughnessAtLeast : undefined
}

export function getKeywordCostAbilityLabel(option: KeywordAbilityCostOption | undefined): string | undefined {
  return option && isStructuredEquipCost(option) ? option.abilityLabel : undefined
}

export function getEquipCostLabel(option: KeywordAbilityCostOption): string {
  if (isDiscardKeywordCost(option)) return 'Discard a card'
  if (isSacrificeCreatureEquipCost(option)) return 'Sacrifice a creature'
  if (isSacrificeNonlandPermanentEquipCost(option)) return 'Sacrifice another nonland permanent'
  const labels: string[] = []
  const manaCost = getKeywordAbilityManaCost(option)
  if (Object.values(manaCost ?? {}).some((amount) => typeof amount === 'number' && Number.isSafeInteger(amount) && amount > 0)) {
    labels.push(manaCostText(manaCost))
  }
  if (isStructuredEquipCost(option) && typeof option.energyCost === 'number'
    && Number.isSafeInteger(option.energyCost) && option.energyCost > 0) {
    labels.push(`Pay ${option.energyCost} energy`)
  }
  if (isStructuredEquipCost(option) && typeof option.lifeCost === 'number'
    && Number.isSafeInteger(option.lifeCost) && option.lifeCost > 0) {
    labels.push(`Pay ${option.lifeCost} life`)
  }
  if (isStructuredEquipCost(option) && option.removeCounterCost) {
    const { amount, counterType } = option.removeCounterCost
    labels.push(counterType === 'any'
      ? `Remove ${amount === 1 ? 'a counter' : `${amount} counters`}`
      : `Remove ${amount === 1 ? 'a' : amount} ${counterType} counter${amount === 1 ? '' : 's'}`)
  }
  return labels.join(' and ') || manaCostText(manaCost)
}

// EN2: an energy cost is named after the ability ("Add a +1/+1 counter (pay 2 energy)").
export function getLandActivatedAbilityLabel(ability: LandActivatedAbility): string {
  const base = getLandActivatedAbilityBaseLabel(ability)
  const raw = ability as { loyaltyCost?: number; loyaltyCostX?: boolean }
  let prefix = ''
  if (raw.loyaltyCostX === true && !/^\[?−X\]?/i.test(base)) {
    prefix = '[−X] '
  } else if (typeof raw.loyaltyCost === 'number' && Number.isSafeInteger(raw.loyaltyCost) && !/^\[?[+−-]?\d+\]?\s/.test(base)) {
    const sign = raw.loyaltyCost > 0 ? `+${raw.loyaltyCost}` : raw.loyaltyCost < 0 ? `−${Math.abs(raw.loyaltyCost)}` : '0'
    prefix = `[${sign}] `
  }
  const label = `${prefix}${base}`
  return typeof ability.energyCost === 'number' && Number.isSafeInteger(ability.energyCost) && ability.energyCost > 0
    && !/\benergy\b/i.test(label)
    ? `${label} (pay ${ability.energyCost} energy)`
    : label
}

export function getLandActivatedAbilityBaseLabel(ability: LandActivatedAbility): string {
  return typeof ability.label === 'string' && ability.label.trim().length > 0
    ? ability.label
    : 'Activate ability'
}

// "Remove X ki counters from this creature": X is chosen as the ability is activated, up to the counters there are.
export function removesXCounters(ability: Pick<LandActivatedAbility, 'removeCounterCost'> | undefined): boolean {
  return ability?.removeCounterCost?.amount === 'x' && ability?.removeCounterCost?.counterType !== 'any'
}

// The ability's effect in its card's words, for the choice between several abilities.
export function describedEffect(ability: { instructions?: unknown }): string | undefined {
  const labels = (Array.isArray(ability.instructions) ? ability.instructions as { label?: unknown }[] : [])
    .map((instruction) => instruction?.label).filter((label): label is string => typeof label === 'string' && label !== '')
  return labels.length > 0 ? labels[0] : undefined
}
