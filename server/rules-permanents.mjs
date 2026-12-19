// Shared permanent helpers facade: battlefield placement, copy tokens, equipment attachment, and entry counters.

export {
  getEquipmentAttachmentProfile,
  clearAttachedEquipmentModifiers,
  applyAttachmentProfile,
  attachEquipmentToTarget,
  returnAurasFromPermanentForRules,
  auraHasNothingToEnchant,
  canAuraEnchantCreature,
  returnAugmentCardToHand,
} from './rules-permanents/attachments-and-mutations.mjs'

export {
  findAvailableBattlefieldPosition,
  bloodthirstCounterAmount,
  applyEntryBloodthirst,
  getDragonstormEntryCounterCount,
  resolveGatherSpecimensSeat,
  applyAsEntersCoinOrDice,
  moveResolvedCreatureToBattlefield,
} from './rules-permanents/etb-counters-and-choices.mjs'

export {
  withoutObjectState,
  createCopyToken,
  createTokenAttachedToSource,
  copyPermanentTokenForRules,
  copyCreatureTokenForRules,
  createArtifactTokenCopyForRules,
  createGraveyardCreatureCopyTokenForRules,
  createEquipmentSourceCopyTokenForRules,
  becomeCopyUntilEndOfTurnForRules,
  createCardCopyTokenForRules,
  createKeywordCopyToken,
} from './rules-permanents/tokens-and-clones.mjs'

export {
  putSourceFromHandOntoBattlefieldForRules,
  returnArtifactFromGraveyardForRules,
  returnGraveyardCardTappedForRules,
  putFaceDownCardOntoBattlefield,
  matchesHandPermanentFilter,
  putPermanentCardOntoBattlefield,
} from './rules-permanents/zone-exit-and-lki.mjs'
