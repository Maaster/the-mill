import { registerBendWatcherCheck } from './engine/domains/mana-rules.mjs'
import { matchesObject } from './engine/filters.mjs'
import {
  registerActivationLockLookup,
  registerCardHasRuleLookup,
  registerCardRuleStaticsLookup,
  registerCharacteristicDefinitions,
  registerLandRulesDefinitionLookup,
} from './rules-characteristics.mjs'
import { cardHasRule, getCardLandRulesDefinition, getCardRuleStaticsRaw, storedSurfaces } from './card-rules/surfaces.mjs'
import { getPlayerStatics } from './card-rules/statics.mjs'

export { MAX_SPEED } from './rules-state.mjs'

export {
  withoutDuplicateActivatedAbilities,
  getCardRuleDefinition,
  getCardRuleDefinitionRaw,
  getCardTriggers,
  getCopiedTriggers,
  cardHasRule,
  isPermanentActiveFaceUp,
  getCardRuleStatics,
  withoutDuplicateAbilities,
  keywordEntryAmount,
  getCardKeywordAbilityCount,
  getSpecializeFaceIndex,
  getCardHexproofFromQualities,
  getCaseRule,
  getCardLandRulesDefinitions,
  getCardLandRulesDefinition,
  getCardSpellDefinition,
  getCardEquipAbility,
  getCardSpell,
  getCardAdventureSpellDefinition,
} from './card-rules/surfaces.mjs'

export {
  oncePerTurnKey,
  isOriginallyPrintedInArabianNights,
  isOriginallyPrintedInAntiquities,
  isHistoricCard,
  hasCrystalSkullHistoricPermission,
  hasMysticForgeLibraryPermission,
  hasBolasCitadelLibraryPermission,
  hasLunarWhaleTopOfLibraryPermission,
  arePartnerCommanders,
  hasCardGameLossReplacement,
  hasCardLifeTotalLossPrevention,
  getCardDamagePreventionDefinition,
  isSupportedKeywordOnlyPermanent,
  isSupportedKeywordOnlyAbility,
  controllerAttackedThisTurn,
} from './card-rules/keywords.mjs'

export {
  grantedAbilitiesOf,
  isLibrarySearchProhibited,
  getPlayerStatics,
  hasNoMaximumHandSize,
  getMaximumHandSize,
  isSacrificeProhibitedByPlayerStatics,
  getBattlefieldContinuousEffects,
  doesOrbOfDreamsApply,
  entersTappedByStatic,
  getBattlefieldReplacementEffects,
  isBattlefieldEntryProhibitedFromZone,
  getMillReplacementBonus,
  doesBattlefieldProhibitLifePaymentForCosts,
  refreshBattlefieldRuleEffects,
} from './card-rules/statics.mjs'

export { CIPHER_ENCODE_PROGRAM } from './card-rules/trigger-programs.mjs'

export {
  getCardActivatedAbilityDefinition,
  getCardActivatedAbilities,
} from './card-rules/activated.mjs'

export {
  getCardSpellSummary,
  getCardKeywordAbilitySummary,
} from './card-rules/summaries.mjs'

export { applyPermanentsEnterTapped } from './card-rules/entry.mjs'

export { getBattlefieldTriggeredAbilities } from './card-rules/triggers.mjs'

registerCharacteristicDefinitions((card) => storedSurfaces(card).rule)
registerCardHasRuleLookup((card, rule, seats, turnState) => cardHasRule(card, rule, seats, turnState))
registerCardRuleStaticsLookup(getCardRuleStaticsRaw)
registerLandRulesDefinitionLookup(getCardLandRulesDefinition)
registerBendWatcherCheck((seats) => Array.isArray(seats) && seats.some((seat) =>
  (seat.battlefieldCards ?? []).some((card) =>
    (storedSurfaces(card).rule?.triggeredAbilities ?? []).some((t) => t?.eventType === 'player-bent'))))
// S3F: "activated abilities of sources with the chosen name can't be activated" (a player static `cantActivate`).
registerActivationLockLookup((seats, turnState, actorSeatId, sourceCard, isManaAbility = false, isLoyaltyAbility = false) => getPlayerStatics(seats, turnState, actorSeatId).cantActivateFilters
  .find(({ filter, controllerSeatId, sourceCardId, exceptMana, exceptLoyalty }) => !(exceptMana && isManaAbility) && !(exceptLoyalty && isLoyaltyAbility) && matchesObject({ seats, turnState, bindings: {}, subject: null,
    stackObject: { controllerSeatId, sourceCardId } }, sourceCard, seats.find((seat) => seat.id === actorSeatId), filter)))
