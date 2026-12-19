export { MAX_SPEED } from './rules-state/turn-tracking.mjs'

export {
  preventionPrograms,
  registerEngineEffectSchemas,
  validContinuousEffect,
  validReplacementEffect,
} from './rules-state/effect-schemas.mjs'

export {
  matchesDamageConditions,
  matchesLeavingCard,
  matchesEnteringCard,
  matchesLeftGraveyardCards,
  matchesDiscardedCard,
  matchesDiscardedHistoryEntry,
  matchesManaSource,
  matchesPutIntoGraveyardCards,
  matchesSpellCard,
  attachedCardIdsOf,
} from './rules-state/event-matchers.mjs'

export {
  wouldAbandonedSarcophagusExileCard,
  getRuntimeArray,
  advanceSeatSpeedOnFirstSpellCast,
  markSeatDamagedThisTurn,
  recordSourceDamageThisTurn,
  markEnergyPaidOrLostThisTurn,
  startSeatEngines,
  advanceSeatSpeedOnOpponentLifeLoss,
  markSeatLostLifeThisTurn,
  adjustPermanentCounterForRules,
  markCardDiscardedThisTurn,
  markSeatDealtCombatDamageThisTurn,
  turnIllusionaryMaskFaceUp,
  markMiracleDraw,
  createRulesRuntimeState,
  expireEndOfTurnEffects,
} from './rules-state/turn-tracking.mjs'

export {
  changeLifeTotalForRules,
  dyingCreatureReplacement,
  dyingCreatureReplacementInfo,
  applyReplacementEffects,
} from './rules-state/replacements.mjs'

export {
  applyRulesDamageToTarget,
  performDrawEvent,
} from './rules-state/damage-and-draw.mjs'

export {
  clearCardAttachments,
  findUmbraArmorAura,
  destroyUmbraArmorAura,
  countBattlefieldExit,
  markPendingEntryPrograms,
  awaitsEntryCopyChoice,
  recordEntryCopyChoice,
  holdCharacteristics,
  heldCharacteristics,
  recordLastKnownInformation,
  recordLastKnownSpell,
  returnCardsLinkedToLeavingSource,
  lookBackEventFields,
  untapPermanentForRules,
  restoreControlLinkedPermanents,
  endControlLinkedOnSourceControlChange,
  consumeRegenerationShield,
} from './rules-state/lki-and-attachments.mjs'

export {
  applyShelteredValleyEntryReplacement,
  exilePermanentForRules,
  canSacrificePermanentForRules,
  sacrificePermanentForRules,
  destroyPermanentForRules,
  putPermanentIntoGraveyardForRules,
} from './rules-state/battlefield-leaves.mjs'

export { performStateBasedActions } from './rules-state/sba.mjs'
