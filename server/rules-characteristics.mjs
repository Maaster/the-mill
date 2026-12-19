export {
  CHARACTERISTIC_LAYERS,
  IDOL_OF_FALSE_GODS_CARD_ID,
  canIgnoreOpponentHexproofForTargeting,
  effectLayer,
  effectSourceEntry,
  evaluateSourceCondition,
  evaluateSourceQuantity,
  findBattlefieldCard,
  findEffectSource,
  getBasicLandManaColor,
  getCardIntensity,
  getCardNameInOtherZones,
  getCreatureSubtypes,
  getCreatureTypes,
  getLandRulesDefinition,
  getSeatCommanders,
  hasCreatureSubtype,
  hasDayboundOrNightbound,
  hasEveryCreatureType,
  isAbilityRemoval,
  isCreature,
  isSeatCommanderCard,
  isTransformingDoubleFacedCard,
  maximumBlockCount,
  registerActivationLockLookup,
  registerCardHasRuleLookup,
  registerCardRuleStaticsLookup,
  registerCharacteristicDefinitions,
  registerEngineStatics,
  restoreAwakenedLandCharacteristics,
  sharesCreatureType,
} from './rules-characteristics/shared.mjs'

export {
  hasKeyword,
  isProtectedFromCard,
  isTargetableCardFrom,
  isValidKeywordCosts,
  isValidKeywordValues,
} from './rules-characteristics/layer-abilities.mjs'

export {
  abilityLoss,
  countLandsWithSubtype,
  deriveCardCharacteristics,
  getActiveDerivationCache,
  withDerivationCache,
  getKeywordValue,
  getPartyMemberCount,
  hasLostAllAbilities,
} from './rules-characteristics/derive.mjs'

export {
  getLandManaAbilityOptions,
  getLandManaOptions,
  getStaticAbilityActivationRestriction,
  isNonManaAbilityProhibitedByChosenLandName,
} from './rules-characteristics/land-mana.mjs'
