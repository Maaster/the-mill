// Spell cost modifiers facade: alternative/additional costs, increases/taxes, and reductions/affinity.
export {
  wardCostUnknown,
  targetCostPaid,
  prepareAdditionalCostParts,
  parseAlternativeAndAdditionalCostChoices,
} from './alternative-and-additional-costs.mjs'
export {
  calculateSpellCostModifiers,
} from './cost-increases-and-taxes.mjs'
export {
  AFFINITY_NONCREATURE_SUBTYPES,
  applySpellCostReductions,
  countsForAffinity,
  isSupportedAffinity,
} from './cost-reductions.mjs'
