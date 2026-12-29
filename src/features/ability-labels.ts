// Label and equip-cost inspection helpers for activated and keyword abilities.
// Extracted from ability-activation-controller.ts.

import type {
  BattlefieldCard,
  EquipKeywordCostOption,
  KeywordAbilityCostOption,
  KeywordManaCosts,
} from '../models.ts'
import { formatNeededManaCost, manaCostText } from '../../shared/mana-cost.ts'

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

const WORD_NUMBERS: Record<string, string> = {
  two: '2', three: '3', four: '4', five: '5', six: '6',
}

function conciseCostPartLabel(label: string): string {
  return label
    .replace(/\b(two|three|four|five|six)\b/gi, (m) => WORD_NUMBERS[m.toLowerCase()] ?? m)
    .replace(/\b(untapped|tapped)\s+/gi, '')
    .replace(/\s+and\/or\s+/gi, '/')
    .replace(/\s+you control\b/gi, '')
    .replace(/\s+from your hand\b/gi, '')
    .replace(/\s+from your graveyard\b/gi, ' from GY')
    .trim()
}

export function formatActivatedAbilityCostPrefix(ability: LandActivatedAbility): string {
  const raw = ability as LandActivatedAbility & {
    loyaltyCost?: number
    loyaltyCostX?: boolean
    manaCost?: KeywordManaCosts
    hybridManaSymbols?: string[][]
    phyrexianHybridMana?: boolean
    tapCost?: boolean
    untapSource?: boolean
    sacrificeSource?: boolean
    exileSource?: boolean
    returnSourceToHand?: boolean
    lifeCost?: number
  }
  if (raw.loyaltyCostX === true) return '[−X]'
  if (typeof raw.loyaltyCost === 'number' && Number.isSafeInteger(raw.loyaltyCost)) {
    const sign = raw.loyaltyCost > 0 ? `+${raw.loyaltyCost}` : raw.loyaltyCost < 0 ? `−${Math.abs(raw.loyaltyCost)}` : '0'
    return `[${sign}]`
  }

  const parts: string[] = []
  const mana = raw.manaCost
  const hasPositiveMana = Object.values(mana ?? {}).some((v) => typeof v === 'number' && v > 0)
  const xPrefix = ability.manaCostX ? '{X}'.repeat(ability.manaCostXMultiplier ?? 1) : ''
  const hybridMap: Record<string, string> = { white: 'W', blue: 'U', black: 'B', red: 'R', green: 'G', life: 'P' }
  const hybridSuffix = Array.isArray(raw.hybridManaSymbols)
    ? raw.hybridManaSymbols.map((sym) => `{${sym.map((c) => hybridMap[c] ?? c.toUpperCase()).join('/')}}`).join('')
    : ''
  if (xPrefix || hasPositiveMana || hybridSuffix) {
    const baseMana = hasPositiveMana && mana ? formatNeededManaCost(mana) : ''
    parts.push(`${xPrefix}${baseMana}${hybridSuffix}`)
  }

  if (raw.tapCost === true) parts.push('{T}')
  if (raw.untapSource === true) parts.push('{Q}')
  if (typeof raw.lifeCost === 'number' && raw.lifeCost > 0) parts.push(`Pay ${raw.lifeCost} life`)
  if (ability.energyCostX === true) parts.push('Pay X {E}')
  else if (typeof ability.energyCost === 'number' && ability.energyCost > 0) {
    parts.push(`Pay ${ability.energyCost} {E}`)
  }
  if (ability.removeCounterCost) {
    const { amount, counterType } = ability.removeCounterCost
    const amt = amount === 'x' ? 'X' : amount
    parts.push(counterType === 'any'
      ? `Remove ${amt === 1 ? 'a counter' : `${amt} counters`}`
      : `Remove ${amt === 1 ? 'a' : amt} ${counterType} counter${amt === 1 ? '' : 's'}`)
  }
  if (ability.discardCostCount && ability.discardCostCount > 0) {
    parts.push(ability.discardCostCount === 1 ? 'Discard a card' : `Discard ${ability.discardCostCount} cards`)
  }
  if (ability.additionalPermanentCost) {
    const apc = ability.additionalPermanentCost
    const verb = apc.action === 'returnToHand' ? 'Return' : apc.action === 'removeCounters' ? 'Remove counters from'
      : `${apc.action.charAt(0).toUpperCase()}${apc.action.slice(1)}`
    const cnt = apc.count === 'allUntapped' ? 'all' : apc.count === 'x' ? 'X' : apc.count
    const noun = apc.subtype ?? apc.filter
    parts.push(`${verb} ${cnt === 1 ? 'a' : cnt} ${noun}${cnt === 1 || cnt === 'all' ? '' : 's'}`)
  }
  for (const part of ability.costPartDescriptions ?? []) {
    if (part.kind === 'mana') continue
    parts.push(conciseCostPartLabel(part.label))
  }
  if (ability.sacrificeLandCost) parts.push('Sacrifice a land')
  if (ability.sacrificeDesertCost) parts.push('Sacrifice a Desert')
  if (ability.sacrificeCreaturePowerDraw) parts.push('Sacrifice a creature')
  if (ability.graveyardCostCount && ability.graveyardCostCount > 0) {
    parts.push(`Exile ${ability.graveyardCostCount} from GY`)
  } else if (ability.graveyardCostTotalManaValue) {
    parts.push(`Collect evidence ${ability.graveyardCostTotalManaValue}`)
  }
  if (raw.sacrificeSource === true) parts.push('Sacrifice')
  if (raw.exileSource === true) parts.push('Exile')
  if (ability.discardSource === true) parts.push('Discard')
  if (raw.returnSourceToHand === true) parts.push('Return to hand')

  if (parts.length === 0 && mana !== undefined) {
    parts.push('{0}')
  }
  return parts.join(', ')
}

export function conciseAbilityEffectText(rawText: string, cardName?: string): string {
  let text = rawText.trim()
  const meldMatch = /\bmeld them into\s+([^.]+)\.?$/i.exec(text)
  if (meldMatch) {
    return `Meld into ${meldMatch[1].trim()}`
  }
  if (cardName && cardName.trim().length > 0) {
    const escaped = cardName.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    text = text.replace(new RegExp(`^${escaped}\\s+deals\\b`, 'i'), 'Deal')
    text = text.replace(new RegExp(`\\bput\\s+${escaped}\\s+on\\s+top\\s+of\\s+its\\s+owner's\\s+library`, 'gi'), 'put on top of library')
  }
  text = text
    .replace(/^\[?[+−-]?(?:\d+|X)\]?\s+/i, '')
    .replace(/^This (?:artifact|creature|enchantment|land|permanent|planeswalker|Vehicle|Equipment)\s+deals\b/i, 'Deal')
    .replace(/\bput this (?:artifact|creature|enchantment|land|permanent) on top of its owner's library\b/gi, 'put on top of library')
    .replace(/\bput this (?:artifact|creature|enchantment|land|permanent) on the bottom of its owner's library\b/gi, 'put on bottom of library')
    .replace(/\buntil end of turn\.?$/i, (match) => (text.length > 44 ? '' : match))
    .replace(/\.$/, '')
    .trim()
  if (text.length > 74) {
    text = `${text.slice(0, 71).trimEnd()}…`
  }
  return text || 'Activate ability'
}

// Formats an activated ability for the card context menu & multi-ability chooser
// as "{Cost}: Concise effect" (e.g. "{1}: Reorder top 3 of library", "{T}: Draw a card, put on top of library").
export function getActivatedAbilityContextMenuLabel(ability: LandActivatedAbility, cardName?: string): string {
  const base = getLandActivatedAbilityBaseLabel(ability).trim()
  // If an authored or synthetic label already carries a "{Cost}: ..." or "+N: ..." prefix, avoid doubling it.
  const preformattedMatch = /^((?:\{[^}]+\}|\[[+−-]?(?:\d+|X)\]|[+−-](?:\d+|X))(?:,\s*[^:]+)?):\s*(.+)$/.exec(base)
  if (preformattedMatch) {
    return `${preformattedMatch[1]}: ${conciseAbilityEffectText(preformattedMatch[2], cardName)}`
  }
  const cost = formatActivatedAbilityCostPrefix(ability)
  const effect = conciseAbilityEffectText(base, cardName)
  return cost ? `${cost}: ${effect}` : effect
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
